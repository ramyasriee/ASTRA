from datetime import datetime, timedelta, timezone
import uuid

import pytest
from fastapi.testclient import TestClient
from httpx import ASGITransport, AsyncClient

from app.main import create_app
from app.services.ingestion import check_silent_shipments


@pytest.mark.asyncio
async def test_seed_has_15_shipments_and_kpis(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_seed.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            res = await client.get("/api/shipments")
            assert res.status_code == 200
            body = res.json()
            assert len(body["shipments"]) == 15
            assert body["kpis"]["total_promises"] == 15
            assert body["kpis"]["on_time"] == 15
            assert body["kpis"]["promises_on_track_pct"] == 100.0


@pytest.mark.asyncio
async def test_duplicate_event_is_idempotent(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_dup.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            shipments = (await client.get("/api/shipments")).json()["shipments"]
            target = shipments[0]
            sid = target["id"]
            due_at = datetime.fromisoformat(target["due_at"])
            event_id = str(uuid.uuid4())
            payload = {
                "event_id": event_id,
                "shipment_id": sid,
                "type": "gps_ping",
                "payload": {
                    "lat": 41.25,
                    "lng": -75.35,
                    "eta": (due_at - timedelta(minutes=10)).isoformat(),
                },
                "occurred_at": datetime.now(timezone.utc).isoformat(),
            }

            first = await client.post("/api/events", json=payload)
            assert first.status_code == 200
            assert first.json()["applied"] is True

            before_detail = (await client.get(f"/api/shipments/{sid}")).json()
            event_count_before = len(before_detail["events"])

            second = await client.post("/api/events", json=payload)
            assert second.status_code == 200
            assert second.json()["status"] == "duplicate"
            assert second.json()["applied"] is False

            after_detail = (await client.get(f"/api/shipments/{sid}")).json()
            assert len(after_detail["events"]) == event_count_before


@pytest.mark.asyncio
async def test_out_of_order_event_stored_without_regressing_state(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_ooo.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            target = (await client.get("/api/shipments")).json()["shipments"][0]
            sid = target["id"]
            due_at = datetime.fromisoformat(target["due_at"])
            t_now = datetime.now(timezone.utc)

            # First: move truck forward and mark it at_risk (ETA > due_at)
            late_eta = due_at + timedelta(minutes=45)
            res1 = await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": sid,
                    "type": "eta_delayed",
                    "payload": {"lat": 40.99, "lng": -74.88, "eta": late_eta.isoformat()},
                    "occurred_at": (t_now + timedelta(seconds=10)).isoformat(),
                },
            )
            assert res1.status_code == 200
            assert res1.json()["shipment_status"] == "at_risk"

            # Second: send an older, out-of-order on_time event
            old_event_id = str(uuid.uuid4())
            res2 = await client.post(
                "/api/events",
                json={
                    "event_id": old_event_id,
                    "shipment_id": sid,
                    "type": "gps_ping",
                    "payload": {
                        "lat": 41.40,
                        "lng": -75.66,
                        "eta": (due_at - timedelta(minutes=20)).isoformat(),
                    },
                    "occurred_at": (t_now - timedelta(seconds=30)).isoformat(),
                },
            )
            assert res2.status_code == 200
            assert res2.json()["status"] == "out_of_order_ignored"
            assert res2.json()["applied"] is False

            # State must NOT regress; event MUST still be recorded in timeline
            detail = (await client.get(f"/api/shipments/{sid}")).json()
            assert detail["shipment"]["status"] == "at_risk"
            assert detail["shipment"]["last_lat"] == pytest.approx(40.99)
            assert detail["shipment"]["last_lng"] == pytest.approx(-74.88)
            assert any(ev["event_id"] == old_event_id for ev in detail["events"])


@pytest.mark.asyncio
async def test_delay_and_delivered_affect_status_and_kpi(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_kpi.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            shipments = (await client.get("/api/shipments")).json()["shipments"]
            s0 = shipments[0]
            s1 = shipments[1]
            due0 = datetime.fromisoformat(s0["due_at"])
            now = datetime.now(timezone.utc)

            # Delay 1 of 15 -> 14/15 = 93.3%
            await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": s0["id"],
                    "type": "eta_delayed",
                    "payload": {
                        "lat": s0["last_lat"],
                        "lng": s0["last_lng"],
                        "eta": (due0 + timedelta(minutes=90)).isoformat(),
                    },
                    "occurred_at": (now + timedelta(seconds=5)).isoformat(),
                },
            )

            # Deliver s1 -> stays on track (still 14/15 = 93.3%)
            await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": s1["id"],
                    "type": "delivered",
                    "payload": {
                        "lat": s1["route"][-1][0],
                        "lng": s1["route"][-1][1],
                        "eta": now.isoformat(),
                    },
                    "occurred_at": (now + timedelta(seconds=6)).isoformat(),
                },
            )

            dash = (await client.get("/api/shipments")).json()
            assert dash["kpis"]["at_risk"] == 1
            assert dash["kpis"]["delivered"] == 1
            assert dash["kpis"]["on_time"] == 13
            assert dash["kpis"]["promises_on_track_pct"] == pytest.approx(93.3)


@pytest.mark.asyncio
async def test_silence_detection_marks_stale_shipment_silent(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_silent.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        async with app.state.session_factory() as session:
            future_check = datetime.now(timezone.utc) + timedelta(seconds=20)
            marked = await check_silent_shipments(
                session,
                threshold_seconds=15,
                ws_manager=app.state.ws_manager,
                now=future_check,
            )
            assert len(marked) == 15

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            dash = (await client.get("/api/shipments")).json()
            assert dash["kpis"]["silent"] == 15
            assert dash["kpis"]["promises_on_track_pct"] == 0.0
            detail = (await client.get(f"/api/shipments/{dash['shipments'][0]['id']}")).json()
            assert detail["events"][0]["type"] == "silence_detected"


@pytest.mark.asyncio
async def test_chaos_endpoints_and_reset(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_chaos.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        # Point simulator at in-memory ASGI app for testing
        app.state.simulator.set_transport(ASGITransport(app=app))

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            delay_res = await client.post("/api/chaos/delay/SHP-101")
            assert delay_res.status_code == 200
            assert delay_res.json()["ingest_result"]["shipment_status"] == "at_risk"

            dup_res = await client.post("/api/chaos/duplicate/SHP-101")
            assert dup_res.status_code == 200
            assert dup_res.json()["ingest_result"]["status"] == "duplicate"
            assert dup_res.json()["ingest_result"]["applied"] is False

            silence_res = await client.post("/api/chaos/silence/SHP-102")
            assert silence_res.status_code == 200
            assert silence_res.json()["action"] == "silence"

            reset_res = await client.post("/api/chaos/reset")
            assert reset_res.status_code == 200
            dash = (await client.get("/api/shipments")).json()
            assert dash["kpis"]["on_time"] == 15
            assert dash["kpis"]["at_risk"] == 0


def test_websocket_receives_initial_sync_and_live_updates(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_ws.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    with TestClient(app) as client:
        with client.websocket_connect("/ws/live") as ws:
            initial = ws.receive_json()
            assert initial["type"] == "state_sync"
            assert len(initial["dashboard"]["shipments"]) == 15

            target = initial["dashboard"]["shipments"][0]
            due_at = datetime.fromisoformat(target["due_at"])
            post_res = client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": target["id"],
                    "type": "eta_delayed",
                    "payload": {
                        "lat": 41.0,
                        "lng": -75.0,
                        "eta": (due_at + timedelta(minutes=60)).isoformat(),
                    },
                    "occurred_at": (datetime.now(timezone.utc) + timedelta(seconds=5)).isoformat(),
                },
            )
            assert post_res.status_code == 200

            update_msg = ws.receive_json()
            assert update_msg["type"] == "shipment_updated"
            assert update_msg["simulated"] is True
            assert update_msg["shipment"]["id"] == target["id"]
            assert update_msg["shipment"]["status"] == "at_risk"
            assert update_msg["kpis"]["at_risk"] == 1


@pytest.mark.asyncio
async def test_malformed_event_payload_returns_422(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_422.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            res = await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": "SHP-101",
                    "type": "gps_ping",
                    "payload": {"lat": "not-a-number", "lng": -75.0},
                    "occurred_at": datetime.now(timezone.utc).isoformat(),
                },
            )
            assert res.status_code == 422

            nan_res = await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": "SHP-101",
                    "type": "gps_ping",
                    "payload": {"lat": "nan", "lng": 77.59},
                    "occurred_at": datetime.now(timezone.utc).isoformat(),
                },
            )
            assert nan_res.status_code == 422


@pytest.mark.asyncio
async def test_simulator_preserves_external_delay(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_sim_preserve.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        app.state.simulator.set_transport(transport)

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            target = (await client.get("/api/shipments")).json()["shipments"][0]
            due_at = datetime.fromisoformat(target["due_at"])
            await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": target["id"],
                    "type": "eta_delayed",
                    "payload": {
                        "lat": target["last_lat"],
                        "lng": target["last_lng"],
                        "eta": (due_at + timedelta(minutes=60)).isoformat(),
                    },
                    "occurred_at": (datetime.now(timezone.utc) + timedelta(seconds=2)).isoformat(),
                },
            )

            # Run a simulator tick and ensure SHP-101 stays at_risk
            await app.state.simulator.step_once(client)
            after = (await client.get(f"/api/shipments/{target['id']}")).json()
            assert after["shipment"]["status"] == "at_risk"


@pytest.mark.asyncio
async def test_delivered_shipment_protected_from_movement_and_chaos(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_delivered_guard.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        app.state.simulator.set_transport(transport)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            target = (await client.get("/api/shipments")).json()["shipments"][0]
            sid = target["id"]
            dest_lat, dest_lng = target["route"][-1]
            t0 = datetime.now(timezone.utc)

            del_res = await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": sid,
                    "type": "delivered",
                    "payload": {"lat": dest_lat, "lng": dest_lng, "eta": t0.isoformat()},
                    "occurred_at": (t0 + timedelta(seconds=1)).isoformat(),
                },
            )
            assert del_res.status_code == 200
            assert del_res.json()["shipment_status"] == "delivered"

            # Subsequent movement/delay event must not mutate delivered coordinates or status
            late_res = await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": sid,
                    "type": "eta_delayed",
                    "payload": {
                        "lat": 12.0,
                        "lng": 76.0,
                        "eta": (t0 + timedelta(hours=5)).isoformat(),
                    },
                    "occurred_at": (t0 + timedelta(seconds=5)).isoformat(),
                },
            )
            assert late_res.status_code == 200
            assert late_res.json()["status"] == "ignored_delivered"
            assert late_res.json()["applied"] is False

            detail = (await client.get(f"/api/shipments/{sid}")).json()
            assert detail["shipment"]["status"] == "delivered"
            assert detail["shipment"]["last_lat"] == pytest.approx(dest_lat)
            assert detail["shipment"]["last_lng"] == pytest.approx(dest_lng)

            # Chaos delay & silence on delivered shipment return 409 Conflict
            assert (await client.post(f"/api/chaos/delay/{sid}")).status_code == 409
            assert (await client.post(f"/api/chaos/silence/{sid}")).status_code == 409


@pytest.mark.asyncio
async def test_utc_normalization_from_offset_timestamp(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_utc.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            ist = timezone(timedelta(hours=5, minutes=30))
            occurred_ist = datetime.now(ist) + timedelta(minutes=2)
            res = await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": "SHP-101",
                    "type": "gps_ping",
                    "payload": {"lat": 12.95, "lng": 77.59},
                    "occurred_at": occurred_ist.isoformat(),
                },
            )
            assert res.status_code == 200
            detail = (await client.get("/api/shipments/SHP-101")).json()
            assert detail["shipment"]["last_event_at"].endswith("Z") or detail["shipment"]["last_event_at"].endswith("+00:00")
            parsed = datetime.fromisoformat(detail["shipment"]["last_event_at"])
            assert parsed.utcoffset() == timedelta(0)
            assert abs((parsed - occurred_ist.astimezone(timezone.utc)).total_seconds()) < 1.0


@pytest.mark.asyncio
async def test_simulator_staggered_movement_and_duration(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_sim_move.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        app.state.simulator.set_transport(transport)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            before = {s["id"]: s for s in (await client.get("/api/shipments")).json()["shipments"]}

            # Run 3 ticks (~4.5s simulated): Wave 0 moves immediately, none are delivered in <1 min
            for _ in range(3):
                await app.state.simulator.step_once(client)

            after_dash = (await client.get("/api/shipments")).json()
            after = {s["id"]: s for s in after_dash["shipments"]}
            assert (after["SHP-101"]["last_lat"], after["SHP-101"]["last_lng"]) != (
                before["SHP-101"]["last_lat"],
                before["SHP-101"]["last_lng"],
            )
            assert after_dash["kpis"]["delivered"] == 0


@pytest.mark.asyncio
async def test_database_persistence_across_restart(tmp_path):
    db_path = tmp_path / "restart_persist.db"
    db_url = f"sqlite+aiosqlite:///{db_path}"

    # Boot 1: ingest a delay event and close app
    app1 = create_app(database_url=db_url, start_background_tasks=False)
    async with app1.router.lifespan_context(app1):
        async with AsyncClient(transport=ASGITransport(app=app1), base_url="http://test") as client:
            target = (await client.get("/api/shipments")).json()["shipments"][0]
            due_at = datetime.fromisoformat(target["due_at"])
            ev_id = str(uuid.uuid4())
            await client.post(
                "/api/events",
                json={
                    "event_id": ev_id,
                    "shipment_id": target["id"],
                    "type": "eta_delayed",
                    "payload": {
                        "lat": 12.91,
                        "lng": 77.61,
                        "eta": (due_at + timedelta(minutes=75)).isoformat(),
                    },
                    "occurred_at": (datetime.now(timezone.utc) + timedelta(seconds=10)).isoformat(),
                },
            )

    # Boot 2: reinitialize app against same SQLite DB
    app2 = create_app(database_url=db_url, start_background_tasks=False)
    async with app2.router.lifespan_context(app2):
        async with AsyncClient(transport=ASGITransport(app=app2), base_url="http://test") as client:
            dash = (await client.get("/api/shipments")).json()
            assert len(dash["shipments"]) == 15
            assert dash["kpis"]["at_risk"] == 1
            detail = (await client.get("/api/shipments/SHP-101")).json()
            assert detail["shipment"]["status"] == "at_risk"
            assert detail["shipment"]["last_lat"] == pytest.approx(12.91)
            assert any(e["event_id"] == ev_id for e in detail["events"])


@pytest.mark.asyncio
async def test_configurable_port_cors_preflight_and_postgres_url_normalization(tmp_path):
    from app.db import normalize_db_url

    url, args = normalize_db_url("postgres://user:pass@db.example.com:5432/postgres?sslmode=require")
    assert url == "postgresql+asyncpg://user:pass@db.example.com:5432/postgres"
    assert args == {"ssl": "require"}

    pooler_url, pooler_args = normalize_db_url(
        "postgresql://postgres.proj:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true"
    )
    assert pooler_url == "postgresql+asyncpg://postgres.proj:secret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"
    assert pooler_args == {"ssl": "require", "statement_cache_size": 0}

    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_cors.db'}"
    app = create_app(
        database_url=db_url,
        start_background_tasks=False,
        port=9000,
        cors_origins=["http://localhost:5173", "https://papertrail.vercel.app"],
    )
    async with app.router.lifespan_context(app):
        assert app.state.settings.resolved_simulator_base_url == "http://127.0.0.1:9000"
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            preflight = await client.options(
                "/api/shipments",
                headers={
                    "Origin": "https://papertrail.vercel.app",
                    "Access-Control-Request-Method": "GET",
                },
            )
            assert preflight.status_code == 200
            assert preflight.headers.get("access-control-allow-origin") == "https://papertrail.vercel.app"
            assert preflight.headers.get("access-control-allow-credentials") is None


