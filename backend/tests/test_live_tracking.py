import asyncio
from datetime import timedelta

from sqlalchemy import select

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app
from app.models.tables import Event, InventoryItem, LiveTracking, ensure_utc, utc_now
from app.services.live_tracking import connect_phone, release_phone, send_phone_ping
from app.models.schemas import PhoneTelemetryRequest



@pytest.mark.asyncio
async def test_operator_shipment_phone_gps_delivery_and_reset(tmp_path):
    app = create_app(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'live_tracking.db'}",
        start_background_tasks=False,
    )
    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        app.state.simulator.set_transport(transport)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            created = await client.post(
                "/api/shipments",
                json={
                    "customer": "RVCE Live Demo Customer",
                    "hub_id": "HUB-ECITY",
                    "sku_id": "SKU-COPY-20",
                    "quantity": 25,
                    "destination_lat": 12.9237,
                    "destination_lng": 77.4987,
                    "destination": "RVCE, Bengaluru",
                    "supplier_id": "SUP-03",
                    "promised_in_minutes": 120,
                },
            )
            assert created.status_code == 201, created.text
            shipment = created.json()
            shipment_id = shipment["id"]
            assert shipment_id == "SHP-301"
            assert shipment["telemetry_source"] == "simulated"
            assert shipment["hub_id"] == "HUB-ECITY"
            original_due = shipment["due_at"]

            connected = await client.post(
                f"/api/live/{shipment_id}/connect",
                json={"lat": 12.8170, "lng": 77.6904, "accuracy": 12.5, "device_label": "Demo Phone"},
            )
            assert connected.status_code == 200, connected.text
            live = connected.json()["shipment"]
            assert live["telemetry_source"] == "phone"
            assert live["device_label"] == "Demo Phone"
            assert live["gps_accuracy_m"] == 12.5
            assert live["due_at"] == original_due  # Connecting must not rewrite the promise.
            assert live["last_lat"] == 12.8170

            # Phone telemetry must own the shipment, not the synthetic simulator.
            before = (await client.get(f"/api/shipments/{shipment_id}")).json()
            before_count = len(before["events"])
            await app.state.simulator.step_once(client)
            after = (await client.get(f"/api/shipments/{shipment_id}")).json()
            assert len(after["events"]) == before_count

            ping = await client.post(
                f"/api/live/{shipment_id}/ping",
                json={"lat": 12.9000, "lng": 77.5500, "accuracy": 8, "device_label": "Demo Phone"},
            )
            assert ping.status_code == 200, ping.text
            assert ping.json()["shipment"]["last_lat"] == 12.9
            assert ping.json()["remaining_km"] > 0

            assert (await client.post(f"/api/chaos/delay/{shipment_id}")).status_code == 409
            assert (await client.post(f"/api/chaos/silence/{shipment_id}")).status_code == 409

            async with app.state.session_factory() as session:
                before_item = await session.get(InventoryItem, "HUB-ECITY:SKU-COPY-20")
                assert before_item is not None
                stock_before_delivery = before_item.on_hand

            delivered = await client.post(
                f"/api/live/{shipment_id}/deliver",
                json={"lat": 12.9237, "lng": 77.4987, "device_label": "Demo Phone"},
            )
            assert delivered.status_code == 200, delivered.text
            assert delivered.json()["shipment"]["status"] == "delivered"

            async with app.state.session_factory() as session:
                item = await session.get(InventoryItem, "HUB-ECITY:SKU-COPY-20")
                assert item is not None
                assert item.on_hand == round(stock_before_delivery + 25.0, 1)
                event_types = (
                    await session.execute(select(Event.type).where(Event.shipment_id == shipment_id))
                ).scalars().all()
                assert "driver_connected" in event_types
                assert "gps_ping" in event_types
                assert "delivered" in event_types

            # A repeated delivery is idempotent; stock must not increase again.
            repeated = await client.post(
                f"/api/live/{shipment_id}/deliver",
                json={"lat": 12.9237, "lng": 77.4987},
            )
            assert repeated.status_code == 200
            assert repeated.json()["ingest_status"] == "ignored_delivered"
            async with app.state.session_factory() as session:
                item = await session.get(InventoryItem, "HUB-ECITY:SKU-COPY-20")
                assert item is not None
                assert item.on_hand == round(stock_before_delivery + 25.0, 1)

            reset = await client.post("/api/chaos/reset")
            assert reset.status_code == 200
            dashboard = (await client.get("/api/shipments")).json()
            assert len(dashboard["shipments"]) == 15
            assert not any(s["id"] == shipment_id for s in dashboard["shipments"])
            assert all(s["telemetry_source"] == "simulated" for s in dashboard["shipments"])


@pytest.mark.asyncio
async def test_phone_disconnect_and_gps_survive_a_busy_fleet_tick(tmp_path):
    app = create_app(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'live_busy_fleet.db'}",
        start_background_tasks=False,
    )
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            connected = await client.post(
                "/api/live/SHP-101/connect",
                json={"lat": 12.8452, "lng": 77.6602, "device_label": "Judge Phone"},
            )
            assert connected.status_code == 200, connected.text
            await app.state.simulator.lock.acquire()
            try:
                moved = await asyncio.wait_for(client.post(
                    "/api/live/SHP-101/ping",
                    json={"lat": 12.8500, "lng": 77.6650, "accuracy": 8},
                ), timeout=2)
                assert moved.status_code == 200, moved.text
                assert moved.json()["shipment"]["last_lat"] == 12.85
                released = await asyncio.wait_for(client.post("/api/live/SHP-101/release"), timeout=2)
                assert released.status_code == 200, released.text
                assert released.json()["telemetry_source"] == "simulated"
            finally:
                app.state.simulator.lock.release()


@pytest.mark.asyncio
async def test_phone_updates_do_not_load_full_fleet_dashboards(tmp_path, monkeypatch):
    app = create_app(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'live_targeted_summary.db'}",
        start_background_tasks=False,
    )
    async def fleet_dashboard_must_not_run(_session):
        raise AssertionError("A phone update must not rebuild the entire fleet dashboard")

    monkeypatch.setattr("app.services.live_tracking.list_shipments_dashboard", fleet_dashboard_must_not_run, raising=False)
    async with app.router.lifespan_context(app):
        async with app.state.session_factory() as session:
            await connect_phone(
                session, "SHP-101",
                PhoneTelemetryRequest(lat=12.8452, lng=77.6602, device_label="Judge Phone"),
                app.state.settings,
                ws_manager=app.state.ws_manager,
            )
            moved = await send_phone_ping(
                session, "SHP-101",
                PhoneTelemetryRequest(lat=12.85, lng=77.665, accuracy=8),
                app.state.settings,
                ws_manager=app.state.ws_manager,
            )
            assert moved.shipment.last_lat == 12.85
            released = await release_phone(session, "SHP-101", app.state.settings, app.state.ws_manager)
            assert released.telemetry_source == "simulated"


@pytest.mark.asyncio
async def test_live_phone_eta_and_release(tmp_path):
    app = create_app(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'live_release.db'}",
        start_background_tasks=False,
    )
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            connect = await client.post(
                "/api/live/SHP-101/connect",
                json={"lat": 12.8452, "lng": 77.6602, "device_label": "Judge Phone"},
            )
            assert connect.status_code == 200
            assert connect.json()["shipment"]["status"] == "on_time"

            # 40km remaining exceeds the seeded 95-minute promise at 20km/h.
            ping = await client.post(
                "/api/live/SHP-101/ping",
                json={"lat": 13.2000, "lng": 77.6602, "device_label": "Judge Phone"},
            )
            assert ping.status_code == 200
            assert ping.json()["shipment"]["status"] == "at_risk"
            assert ping.json()["remaining_km"] > 30

            detail = (await client.get("/api/shipments/SHP-101")).json()
            gps = next(e for e in detail["events"] if e["type"] == "gps_ping")
            assert gps["payload"]["eta_method"] == "straight_line_fallback"
            assert gps["payload"]["source"] == "phone"

            released = await client.post("/api/live/SHP-101/release")
            assert released.status_code == 200
            assert released.json()["telemetry_source"] == "simulated"
            assert (await client.post("/api/live/SHP-101/ping", json={"lat": 12.9, "lng": 77.6})).status_code == 409


@pytest.mark.asyncio
async def test_stationary_phone_adds_real_delay_and_movement_resets_it(tmp_path):
    app = create_app(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'live_stationary.db'}",
        start_background_tasks=False,
    )
    async with app.router.lifespan_context(app):
        async with app.state.session_factory() as session:
            await connect_phone(
                session, "SHP-101",
                PhoneTelemetryRequest(lat=12.9, lng=77.6, device_label="Stop Test"),
                app.state.settings,
            )
            live = await session.get(LiveTracking, "SHP-101")
            assert live is not None
            live.last_movement_at = utc_now() - timedelta(seconds=60)
            live.last_ping_at = utc_now() - timedelta(seconds=5)
            await session.commit()

        async with app.state.session_factory() as session:
            result = await send_phone_ping(
                session, "SHP-101",
                PhoneTelemetryRequest(lat=12.90005, lng=77.60005, accuracy=8),
                app.state.settings,
            )
            gps = (
                await session.execute(select(Event).where(Event.shipment_id == "SHP-101", Event.type == "gps_ping"))
            ).scalars().all()[-1]
            assert gps.payload["stopped_seconds"] >= 60
            assert result.shipment.eta is not None

        async with app.state.session_factory() as session:
            moved = await send_phone_ping(
                session, "SHP-101",
                PhoneTelemetryRequest(lat=12.901, lng=77.6, accuracy=8),
                app.state.settings,
            )
            assert moved.ingest_status == "accepted"
            live = await session.get(LiveTracking, "SHP-101")
            assert live is not None
            assert ensure_utc(live.last_movement_at) is not None
            assert (utc_now() - ensure_utc(live.last_movement_at)).total_seconds() < 5


@pytest.mark.asyncio
async def test_shipment_creation_validation(tmp_path):
    app = create_app(
        database_url=f"sqlite+aiosqlite:///{tmp_path / 'live_validation.db'}",
        start_background_tasks=False,
    )
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.post(
                "/api/shipments",
                json={
                    "customer": "Invalid Lane",
                    "hub_id": "HUB-ECITY",
                    "sku_id": "SKU-NOT-HERE",
                    "quantity": 1,
                    "destination_lat": 12.9,
                    "destination_lng": 77.6,
                },
            )
            assert response.status_code == 422
            assert (await client.post("/api/live/SHP-404/connect", json={"lat": 12.9, "lng": 77.6})).status_code == 404
            assert (await client.post("/api/live/SHP-101/ping", json={"lat": 12.9, "lng": 77.6})).status_code == 409
