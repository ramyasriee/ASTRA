from datetime import datetime, timedelta, timezone
import uuid

import httpx
import pytest

from app.config import Settings
from app.main import create_app
from app.models.tables import AgentRun, Event, ShipmentRoutePlan
from app.services.routing import OsrmRouter, PlannedRoute, project_route_progress
from sqlalchemy import select


@pytest.mark.asyncio
async def test_osrm_geometry_duration_cache_and_rate_limit():
    settings = Settings(routing_provider="osrm", routing_min_interval_seconds=0)
    calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        assert request.url.params["overview"] == "full"
        assert request.url.params["geometries"] == "geojson"
        return httpx.Response(200, json={
            "code": "Ok",
            "routes": [{
                "distance": 2211.0,
                "duration": 300.0,
                "geometry": {"type": "LineString", "coordinates": [[77.6, 12.9], [77.61, 12.91], [77.62, 12.92]]},
            }],
        })

    router = OsrmRouter(settings, transport=httpx.MockTransport(handler))
    first = await router.plan((12.9, 77.6), (12.92, 77.62))
    second = await router.plan((12.9, 77.6), (12.92, 77.62))
    assert calls == 1
    assert first == second
    assert first.provider == "osrm_road_estimate"
    assert first.points == [(12.9, 77.6), (12.91, 77.61), (12.92, 77.62)]
    assert first.distance_km == pytest.approx(2.211)
    assert first.duration_seconds == 300


@pytest.mark.asyncio
async def test_invalid_osrm_base_url_falls_back_without_blocking():
    settings = Settings(
        routing_provider="osrm",
        osrm_base_url="http://127.0.0.1:1",
        routing_timeout_seconds=0.05,
        routing_min_interval_seconds=0,
    )
    result = await OsrmRouter(settings).plan((12.9, 77.6), (12.92, 77.62))
    assert result.provider == "straight_line_fallback"
    assert result.points == [(12.9, 77.6), (12.92, 77.62)]
    assert result.distance_km > 0


def test_route_projection_uses_remaining_road_distance():
    progress = project_route_progress(
        (12.91, 77.61),
        [(12.9, 77.6), (12.91, 77.61), (12.92, 77.62)],
        3.132,
    )
    assert progress.progress_pct == pytest.approx(50, abs=1)
    assert progress.remaining_km == pytest.approx(1.566, abs=0.02)
    assert progress.off_route_m < 1


@pytest.mark.asyncio
async def test_road_route_flow_and_off_route_label(tmp_path, monkeypatch):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'road_route.db'}", start_background_tasks=False)
    planned = PlannedRoute(
        points=[(12.817, 77.6904), (12.85, 77.63), (12.9, 77.55), (12.9237, 77.4987)],
        distance_km=30.0,
        duration_seconds=3600,
        provider="osrm_road_estimate",
    )

    class FakeRouter:
        async def plan(self, origin, destination):
            return planned

    monkeypatch.setattr("app.services.routing.OsrmRouter", lambda settings: FakeRouter())
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            connected = await client.post(
                "/api/live/SHP-101/connect",
                json={"lat": 12.817, "lng": 77.6904, "accuracy": 8, "device_label": "Road Test"},
            )
            assert connected.status_code == 200, connected.text
            summary = connected.json()["shipment"]
            assert summary["route"] == [list(point) for point in planned.points]
            assert summary["route_provider"] == "osrm_road_estimate"
            assert summary["route_distance_km"] == 30
            assert summary["route_duration_seconds"] == 3600
            assert summary["destination_lat"] == planned.points[-1][0]
            assert summary["destination_lng"] == planned.points[-1][1]

            on_route = await client.post(
                "/api/live/SHP-101/ping",
                json={"lat": 12.85, "lng": 77.63, "accuracy": 8, "device_label": "Road Test"},
            )
            assert on_route.json()["remaining_km"] == pytest.approx(22.5, abs=0.1)
            async with app.state.session_factory() as session:
                plan = await session.get(ShipmentRoutePlan, "SHP-101")
                assert plan is not None and plan.provider == "osrm_road_estimate"
                events = (await session.execute(select(Event).where(Event.shipment_id == "SHP-101"))).scalars().all()
                on_route_event = events[-1]
                assert on_route_event.payload["eta_method"] == "osrm_road_estimate"
                assert on_route_event.payload["live_traffic"] is False

            off_route = await client.post(
                "/api/live/SHP-101/ping",
                json={"lat": 13.1, "lng": 77.63, "accuracy": 8, "device_label": "Road Test"},
            )
            assert off_route.status_code == 200
            detail = await client.get("/api/shipments/SHP-101")
            off_route_event = next(
                event for event in detail.json()["events"]
                if event["type"] == "gps_ping" and event["payload"].get("eta_method") == "straight_line_off_route"
            )
            assert off_route_event["payload"]["is_off_route"] is True


@pytest.mark.asyncio
async def test_creation_stores_road_metadata_and_reset_restores_fleet(tmp_path, monkeypatch):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'road_create.db'}", start_background_tasks=False)
    planned = PlannedRoute(points=[(12.8, 77.6), (12.9, 77.5)], distance_km=20, duration_seconds=2400, provider="osrm_road_estimate")

    class FakeRouter:
        async def plan(self, origin, destination):
            return planned

    monkeypatch.setattr("app.services.routing.OsrmRouter", lambda settings: FakeRouter())
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.post("/api/shipments", json={
                "customer": "Road Creation Test", "hub_id": "HUB-ECITY", "sku_id": "SKU-COPY-20",
                "quantity": 5, "destination_lat": 12.9237, "destination_lng": 77.4987,
                "destination": "RVCE", "supplier_id": "SUP-03", "promised_in_minutes": 120,
            })
            assert response.status_code == 201, response.text
            assert response.json()["route_provider"] == "osrm_road_estimate"
            assert response.json()["route"] == [[12.8, 77.6], [12.9, 77.5]]
            await client.post("/api/chaos/reset")
            reset_shipments = (await client.get("/api/shipments")).json()["shipments"]
            assert len(reset_shipments) == 15
            assert all(s["route_provider"] == "osrm_road_estimate" for s in reset_shipments)
            assert all(len(s["route"]) == 2 for s in reset_shipments)


@pytest.mark.asyncio
async def test_seed_backfill_and_restock_use_road_routes_without_moving_phones(tmp_path, monkeypatch):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'fleet_roads.db'}", start_background_tasks=False)

    class FakeRouter:
        async def plan(self, origin, destination):
            return PlannedRoute(
                points=[origin, ((origin[0] + destination[0]) / 2 + 0.02, (origin[1] + destination[1]) / 2), destination],
                distance_km=40.0,
                duration_seconds=3600,
                provider="osrm_road_estimate",
            )

    monkeypatch.setattr("app.services.routing.OsrmRouter", lambda settings: FakeRouter())
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        app.state.simulator.set_transport(transport)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            dashboard = (await client.get("/api/shipments")).json()
            assert len(dashboard["shipments"]) == 15
            for shipment in dashboard["shipments"]:
                assert shipment["route_provider"] == "osrm_road_estimate"
                assert len(shipment["route"]) == 3
                assert shipment["route"][0] == [shipment["last_lat"], shipment["last_lng"]]
                assert shipment["route_distance_km"] == 40
                assert shipment["route_duration_seconds"] == 3600

            phone_position = [13.02, 77.52]
            connected = await client.post("/api/live/SHP-101/connect", json={
                "lat": phone_position[0], "lng": phone_position[1], "accuracy": 8,
                "device_label": "Fleet protection test",
            })
            assert connected.status_code == 200
            # A second startup may backfill simulated shipments but not an owned phone.
            from app.services.routing import upgrade_simulated_routes
            async with app.state.session_factory() as session:
                await upgrade_simulated_routes(session, app.state.settings)
            protected = next(
                s for s in (await client.get("/api/shipments")).json()["shipments"] if s["id"] == "SHP-101"
            )
            assert [protected["last_lat"], protected["last_lng"]] == phone_position
            assert protected["telemetry_source"] == "phone"
            assert protected["route"][0] == phone_position

            await client.post("/api/live/SHP-101/release")
            await client.post("/api/chaos/reset")
            reset_shipments = (await client.get("/api/shipments")).json()["shipments"]
            assert len(reset_shipments) == 15
            assert all(s["route_provider"] == "osrm_road_estimate" for s in reset_shipments)
            assert all(len(s["route"]) == 3 for s in reset_shipments)

            await client.post("/api/chaos/delay/SHP-101")
            inventory = (await client.get("/api/inventory")).json()
            recommendation = next(r for r in inventory["recommendations"] if r["status"] == "pending")
            approved = await client.post(f"/api/restocks/{recommendation['id']}/approve")
            assert approved.status_code == 200, approved.text
            restock = next(
                s for s in (await client.get("/api/shipments")).json()["shipments"]
                if s["id"] == approved.json()["shipment_id"]
            )
            assert restock["route_provider"] == "osrm_road_estimate"
            assert len(restock["route"]) == 3
            assert restock["route_distance_km"] == 40
            assert restock["route_duration_seconds"] == 3600


async def test_postgres_pool_stays_within_supabase_free_session_budget():
    from app.db import make_engine
    engine = make_engine("postgresql+asyncpg://user:pass@db.example.supabase.co:5432/postgres")
    try:
        assert engine.pool.size() == 8
        assert engine.pool._max_overflow == 0
        assert engine.pool._timeout == 30
    finally:
        await engine.dispose()


@pytest.mark.asyncio
async def test_batch_silence_trigger_respects_postgres_identifier_limit(tmp_path):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'batch_silence.db'}", start_background_tasks=False)
    async with app.router.lifespan_context(app):
        async with app.state.session_factory() as session:
            from app.services.ingestion import check_silent_shipments
            marked = await check_silent_shipments(
                session, threshold_seconds=15, settings=app.state.settings,
                now=datetime.now(timezone.utc) + timedelta(seconds=20),
            )
            assert len(marked) == 15
            run = (await session.execute(select(AgentRun).order_by(AgentRun.created_at.desc()))).scalars().first()
            assert run is not None and run.trigger == "silence_detected:15_shipments"
            assert len(run.trigger) <= AgentRun.__table__.c.trigger.type.length
            assert len(run.trigger) <= 64


@pytest.mark.asyncio
async def test_normal_startup_backfill_preserves_existing_shipment_and_api_availability(tmp_path, monkeypatch):
    monkeypatch.setenv("ROUTING_PROVIDER", "straight")
    database = tmp_path / "fleet_restart.db"
    first = create_app(database_url=f"sqlite+aiosqlite:///{database}", start_background_tasks=False)
    async with first.router.lifespan_context(first):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=first), base_url="http://test") as client:
            before = (await client.get("/api/shipments")).json()["shipments"][0]
            assert before["route_provider"] == "straight_line_fallback"

    monkeypatch.setenv("ROUTING_PROVIDER", "osrm")
    second = create_app(
        database_url=f"sqlite+aiosqlite:///{database}",
        start_background_tasks=False,
        port=8017,
    )
    class FakeRouter:
        async def plan(self, origin, destination):
            return PlannedRoute(
                points=[origin, (origin[0] + 0.03, origin[1] - 0.02), destination],
                distance_km=30.0,
                duration_seconds=2400,
                provider="osrm_road_estimate",
            )

    monkeypatch.setattr("app.services.routing.OsrmRouter", lambda settings: FakeRouter())
    async with second.router.lifespan_context(second):
        from app.main import _route_backfill_task
        # Production explicitly disables its test-only immediate pass; the task is
        # the path used on Render when upgrading an existing Supabase fleet.
        await _route_backfill_task(second)
        health_client = httpx.AsyncClient(transport=httpx.ASGITransport(app=second), base_url="http://test")
        health = await health_client.get("/health")
        await health_client.aclose()
        assert health.status_code == 200
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=second), base_url="http://test") as client:
            upgraded = (await client.get("/api/shipments")).json()["shipments"][0]
            assert upgraded["route_provider"] == "osrm_road_estimate"
            assert len(upgraded["route"]) == 3
            assert upgraded["last_lat"] == before["last_lat"]
            assert upgraded["last_lng"] == before["last_lng"]
            assert upgraded["eta"] == before["eta"]
            assert upgraded["due_at"] == before["due_at"]


@pytest.mark.asyncio
async def test_fleet_backfill_preserves_status_delivery_and_explicit_fallback(tmp_path, monkeypatch):
    monkeypatch.setenv("ROUTING_PROVIDER", "straight")
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'fleet_fallback.db'}", start_background_tasks=False)
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        app.state.simulator.set_transport(transport)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            before = {s["id"]: s for s in (await client.get("/api/shipments")).json()["shipments"]}
            assert all(s["route_provider"] == "straight_line_fallback" for s in before.values())
            assert all(len(s["route"]) == 2 for s in before.values())

            await client.post("/api/chaos/silence/SHP-101")
            async with app.state.session_factory() as session:
                from app.services.ingestion import check_silent_shipments
                await check_silent_shipments(
                    session, threshold_seconds=15, settings=app.state.settings,
                    now=datetime.now(timezone.utc) + timedelta(seconds=20),
                )
            await app.state.simulator.step_once(client)
            still_silent = next(s for s in (await client.get("/api/shipments")).json()["shipments"] if s["id"] == "SHP-101")
            assert still_silent["status"] == "silent"
            await client.post("/api/chaos/resume/SHP-101")

            # Model a real idle timeout separately from deliberate Chaos silence.
            async with app.state.session_factory() as session:
                from app.models.tables import Shipment
                idle = await session.get(Shipment, "SHP-101")
                assert idle is not None
                idle.last_event_at = datetime.now(timezone.utc) - timedelta(minutes=2)
                await session.commit()
            async with app.state.session_factory() as session:
                from app.services.ingestion import check_silent_shipments
                assert await check_silent_shipments(
                    session, threshold_seconds=15, settings=app.state.settings,
                    now=datetime.now(timezone.utc) + timedelta(seconds=5),
                ) == ["SHP-101"]
            await client.post("/api/chaos/delay/SHP-102")
            before_upgrade = {s["id"]: s for s in (await client.get("/api/shipments")).json()["shipments"]}
            from app.services.routing import upgrade_simulated_routes
            async with app.state.session_factory() as session:
                await upgrade_simulated_routes(session, app.state.settings)
            after = {s["id"]: s for s in (await client.get("/api/shipments")).json()["shipments"]}
            assert after["SHP-101"]["status"] == "silent"
            assert after["SHP-102"]["status"] == "at_risk"
            for sid in before_upgrade:
                assert after[sid]["eta"] == before_upgrade[sid]["eta"]
                assert after[sid]["due_at"] == before_upgrade[sid]["due_at"]

            await app.state.simulator.step_once(client)
            resumed = next(s for s in (await client.get("/api/shipments")).json()["shipments"] if s["id"] == "SHP-101")
            assert resumed["status"] == "on_time"
            assert resumed["route_provider"] == "straight_line_fallback"

            delivered_at = datetime.now(timezone.utc) + timedelta(seconds=30)
            await client.post("/api/events", json={
                "event_id": str(uuid.uuid4()), "shipment_id": "SHP-103", "type": "delivered",
                "payload": {"lat": 12.9756, "lng": 77.6066, "eta": delivered_at.isoformat()},
                "occurred_at": delivered_at.isoformat(),
            })
            async with app.state.session_factory() as session:
                await upgrade_simulated_routes(session, app.state.settings)
                from app.models.tables import Shipment
                delivered = await session.get(Shipment, "SHP-103")
                assert delivered is not None and delivered.route == after["SHP-103"]["route"]

            # Idle silence is not a permanent simulator stop: the next tick resumes it.
            await app.state.simulator.step_once(client)
            resumed = next(s for s in (await client.get("/api/shipments")).json()["shipments"] if s["id"] == "SHP-101")
            assert resumed["status"] == "on_time"
            assert resumed["route_provider"] == "straight_line_fallback"
