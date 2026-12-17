from datetime import datetime, timedelta, timezone
import uuid

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app
from app.services.ingestion import check_silent_shipments


@pytest.mark.asyncio
async def test_cp2_seed_hubs_skus_and_initial_forecast(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_cp2_seed.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            inv_res = await client.get("/api/inventory")
            assert inv_res.status_code == 200
            inv = inv_res.json()

            assert len(inv["hubs"]) == 5
            assert len(inv["skus"]) == 6
            assert len(inv["suppliers"]) == 5
            assert inv["kpis"]["total_skus_tracked"] == 16
            assert len(inv["agent_runs"]) >= 1
            assert inv["autopilot"]["autopilot_enabled"] is False

            ecity = next(
                i for i in inv["items"] if i["hub_id"] == "HUB-ECITY" and i["sku_id"] == "SKU-COPY-20"
            )
            assert ecity["forecast"]["risk_tier"] == "healthy"
            assert "SHP-101" in ecity["forecast"]["linked_shipment_ids"]
            assert len(ecity["forecast"]["forecast_curve"]) >= 5


@pytest.mark.asyncio
async def test_delay_accelerates_stockout_and_triggers_recommendation(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_cp2_delay.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        app.state.simulator.set_transport(transport)

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            before_inv = (await client.get("/api/inventory")).json()
            before_ecity = next(
                i for i in before_inv["items"]
                if i["hub_id"] == "HUB-ECITY" and i["sku_id"] == "SKU-COPY-20"
            )
            before_prob = before_ecity["forecast"]["stockout_probability"]

            # Delay SHP-101 (+90m) -> HUB-ECITY:SKU-COPY-20 jumps to critical & queues restock
            delay_res = await client.post("/api/chaos/delay/SHP-101")
            assert delay_res.status_code == 200
            assert delay_res.json()["ingest_result"]["shipment_status"] == "at_risk"

            after_inv = (await client.get("/api/inventory")).json()
            after_ecity = next(
                i for i in after_inv["items"]
                if i["hub_id"] == "HUB-ECITY" and i["sku_id"] == "SKU-COPY-20"
            )
            assert after_ecity["forecast"]["stockout_probability"] > before_prob
            assert after_ecity["forecast"]["stockout_probability"] >= 0.65
            assert after_ecity["forecast"]["risk_tier"] == "critical"
            assert any("SHP-101" in d for d in after_ecity["forecast"]["risk_drivers"])

            fc_res = await client.get("/api/inventory/HUB-ECITY/SKU-COPY-20/forecast")
            assert fc_res.status_code == 200
            assert fc_res.json()["delayed_inbound_units"] == pytest.approx(180.0)

            ecity_recs = [
                r for r in after_inv["recommendations"]
                if r["hub_id"] == "HUB-ECITY" and r["sku_id"] == "SKU-COPY-20" and r["status"] == "pending"
            ]
            assert len(ecity_recs) == 1
            assert ecity_recs[0]["recommended_qty"] >= 20
            assert len(ecity_recs[0]["alternatives"]) >= 1


@pytest.mark.asyncio
async def test_approve_restock_dispatches_live_shipment_and_credits_on_delivery(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_cp2_dispatch.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        app.state.simulator.set_transport(transport)

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            await client.post("/api/chaos/delay/SHP-101")
            inv = (await client.get("/api/inventory")).json()
            rec = next(
                r for r in inv["recommendations"]
                if r["hub_id"] == "HUB-ECITY" and r["sku_id"] == "SKU-COPY-20" and r["status"] == "pending"
            )
            before_on_hand = next(
                i["on_hand"] for i in inv["items"]
                if i["hub_id"] == "HUB-ECITY" and i["sku_id"] == "SKU-COPY-20"
            )

            approve_res = await client.post(
                f"/api/restocks/{rec['id']}/approve",
                json={"quantity": 160},
            )
            assert approve_res.status_code == 200
            body = approve_res.json()
            assert body["action"] == "approved"
            shp_id = body["shipment_id"]
            assert shp_id.startswith("SHP-2")

            # New replenishment shipment appears on CP1 dashboard & advances in SimulatorRunner
            dash1 = (await client.get("/api/shipments")).json()
            new_shp = next(s for s in dash1["shipments"] if s["id"] == shp_id)
            assert new_shp["shipment_kind"] in ("supplier_restock", "hub_transfer")
            assert len(dash1["shipments"]) == 16

            await app.state.simulator.step_once(client)
            dash2 = (await client.get("/api/shipments")).json()
            moved_shp = next(s for s in dash2["shipments"] if s["id"] == shp_id)
            assert (moved_shp["last_lat"], moved_shp["last_lng"]) != (
                new_shp["last_lat"],
                new_shp["last_lng"],
            )

            # Deliver SHP-201 -> inventory credits once and recommendation marks fulfilled
            dest_lat, dest_lng = moved_shp["route"][-1]
            now = datetime.now(timezone.utc) + timedelta(seconds=10)
            del_res = await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": shp_id,
                    "type": "delivered",
                    "payload": {"lat": dest_lat, "lng": dest_lng, "eta": now.isoformat()},
                    "occurred_at": now.isoformat(),
                },
            )
            assert del_res.status_code == 200
            assert del_res.json()["shipment_status"] == "delivered"

            after_inv = (await client.get("/api/inventory")).json()
            after_ecity = next(
                i for i in after_inv["items"]
                if i["hub_id"] == "HUB-ECITY" and i["sku_id"] == "SKU-COPY-20"
            )
            # Account for 1 burn tick during step_once (~1.25 units) + 160 credited
            assert after_ecity["on_hand"] > before_on_hand + 150.0
            fulfilled_rec = next(r for r in after_inv["recommendations"] if r["id"] == rec["id"])
            assert fulfilled_rec["status"] == "fulfilled"


@pytest.mark.asyncio
async def test_supplier_outage_reroutes_and_lateral_hub_transfer_deducts_donor(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_cp2_outage.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        app.state.simulator.set_transport(transport)

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # Put SUP-01 and SUP-03 offline and surge HUB-ECITY demand 3x
            assert (await client.post("/api/chaos/supplier-outage/SUP-01")).json()["outage_active"] is True
            assert (await client.post("/api/chaos/supplier-outage/SUP-03")).json()["outage_active"] is True
            surge_res = await client.post(
                "/api/chaos/demand-surge",
                json={"hub_id": "HUB-ECITY", "sku_id": "SKU-COPY-20", "multiplier": 3.0},
            )
            assert surge_res.status_code == 200
            assert surge_res.json()["demand_multiplier"] == pytest.approx(3.0)

            inv = (await client.get("/api/inventory")).json()
            rec = next(
                r for r in inv["recommendations"]
                if r["hub_id"] == "HUB-ECITY" and r["sku_id"] == "SKU-COPY-20" and r["status"] == "pending"
            )
            assert rec["source_id"] not in ("SUP-01", "SUP-03")

            # Verify lateral hub transfer from HUB-CENTRAL deducts HUB-CENTRAL stock cleanly
            central_before = next(
                i["on_hand"] for i in inv["items"]
                if i["hub_id"] == "HUB-CENTRAL" and i["sku_id"] == "SKU-COPY-20"
            )
            transfer_res = await client.post(
                f"/api/restocks/{rec['id']}/approve",
                json={"quantity": 100, "source_id": "HUB-CENTRAL"},
            )
            assert transfer_res.status_code == 200
            assert transfer_res.json()["source_type"] == "hub_transfer"

            inv_after = (await client.get("/api/inventory")).json()
            central_after = next(
                i["on_hand"] for i in inv_after["items"]
                if i["hub_id"] == "HUB-CENTRAL" and i["sku_id"] == "SKU-COPY-20"
            )
            assert central_after == pytest.approx(central_before - 100.0)


@pytest.mark.asyncio
async def test_autopilot_guardrail_and_ask_ops_agent(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_cp2_auto.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        app.state.simulator.set_transport(transport)

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            await client.post("/api/chaos/delay/SHP-101")

            # Guardrail cap ($500) prevents expensive auto-dispatch
            capped = await client.post(
                "/api/agent/autopilot",
                json={"autopilot_enabled": True, "autopilot_max_cost": 500.0},
            )
            assert capped.status_code == 200
            assert capped.json()["auto_dispatched_count"] == 0

            # Raising cap to $50,000 allows Autopilot to dispatch critical lane automatically
            uncapped = await client.post(
                "/api/agent/autopilot",
                json={"autopilot_enabled": True, "autopilot_max_cost": 50000.0},
            )
            assert uncapped.status_code == 200
            assert uncapped.json()["auto_dispatched_count"] >= 1
            assert any(
                r["status"] == "auto_dispatched"
                for r in uncapped.json()["inventory"]["recommendations"]
            )

            # Ask Ops Agent deterministic fallback works with no LLM API keys
            ask_res = await client.post(
                "/api/agent/ask",
                json={"question": "What if SUP-02 Mysuru mill goes offline?"},
            )
            assert ask_res.status_code == 200
            ask_body = ask_res.json()
            assert ask_body["llm_used"] is False
            assert "SUP-02" in ask_body["answer"]


@pytest.mark.asyncio
async def test_silence_resume_coord_bounds_and_atomic_reset(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_cp2_reset.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        app.state.simulator.set_transport(transport)

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # Out-of-bounds geographic coordinate returns 422
            bad_coord = await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": "SHP-101",
                    "type": "gps_ping",
                    "payload": {"lat": 120.0, "lng": 77.59},
                    "occurred_at": datetime.now(timezone.utc).isoformat(),
                },
            )
            assert bad_coord.status_code == 422

            # Silence SHP-101 -> check_silent_shipments -> resume restores on_time
            await client.post("/api/chaos/silence/SHP-101")
            async with app.state.session_factory() as session:
                marked = await check_silent_shipments(
                    session,
                    threshold_seconds=15,
                    ws_manager=app.state.ws_manager,
                    now=datetime.now(timezone.utc) + timedelta(seconds=20),
                    settings=app.state.settings,
                )
            assert "SHP-101" in marked

            resume_res = await client.post("/api/chaos/resume/SHP-101")
            assert resume_res.status_code == 200
            assert resume_res.json()["ingest_result"]["shipment_status"] == "on_time"

            # Trigger surge & supplier outage, then reset atomically
            await client.post(
                "/api/chaos/demand-surge",
                json={"hub_id": "HUB-ECITY", "sku_id": "SKU-COPY-20", "multiplier": 3.0},
            )
            await client.post("/api/chaos/supplier-outage/SUP-02")

            reset_res = await client.post("/api/chaos/reset")
            assert reset_res.status_code == 200
            assert reset_res.json()["total_shipments"] == 15

            inv_after = (await client.get("/api/inventory")).json()
            ecity_after = next(
                i for i in inv_after["items"]
                if i["hub_id"] == "HUB-ECITY" and i["sku_id"] == "SKU-COPY-20"
            )
            assert ecity_after["demand_multiplier"] == pytest.approx(1.0)
            assert all(not s["outage_active"] for s in inv_after["suppliers"])
            assert inv_after["autopilot"]["autopilot_enabled"] is False
