import httpx
import pytest
from sqlalchemy import select

from app.main import create_app
from app.models.tables import DemandHistory, HubState, InventoryItem, utc_now
from app.services.seed import reset_demo_data



NEW_HUB = {
    "id": "HUB-TEST-LIVE",
    "name": "Test Hub",
    "region": "Test Region",
    "lat": 12.97,
    "lng": 77.59,
    "sku_id": "SKU-COPY-20",
    "on_hand": 80,
    "reserved": 5,
    "daily_burn_baseline": 0,
}


@pytest.mark.asyncio
async def test_hub_lifecycle_burn_pause_reactivate_and_reset(tmp_path):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'hub_lifecycle.db'}", start_background_tasks=False)
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        app.state.simulator.set_transport(transport)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            created = await client.post("/api/hubs", json=NEW_HUB)
            assert created.status_code == 201, created.text
            assert created.json()["custom"] is True
            assert created.json()["active"] is True
            assert created.json()["can_delete"] is False

            dashboard = (await client.get("/api/inventory")).json()
            assert len(dashboard["hubs"]) == 6
            lane = next(item for item in dashboard["items"] if item["hub_id"] == NEW_HUB["id"])
            assert lane["forecast"]["cold_start"] is True
            assert lane["forecast"]["history_days"] == 0
            assert "baseline demand estimate" in lane["forecast"]["risk_drivers"][0]

            edited = await client.patch(
                f"/api/hubs/{NEW_HUB['id']}",
                json={"name": "Edited Test Hub", "lat": 12.98},
            )
            assert edited.status_code == 200
            assert edited.json()["name"] == "Edited Test Hub"
            assert edited.json()["lat"] == 12.98

            deactivated = await client.patch(f"/api/hubs/{NEW_HUB['id']}", json={"active": False})
            assert deactivated.status_code == 200
            assert deactivated.json()["active"] is False
            assert deactivated.json()["can_delete"] is True
            inactive_dashboard = (await client.get("/api/inventory")).json()
            assert not any(item["hub_id"] == NEW_HUB["id"] for item in inactive_dashboard["items"])

            shipment = await client.post("/api/shipments", json={
                "customer": "Inactive Destination", "hub_id": NEW_HUB["id"], "sku_id": "SKU-COPY-20",
                "quantity": 5, "destination_lat": 12.97, "destination_lng": 77.59,
                "destination": "Inactive", "supplier_id": "SUP-03", "promised_in_minutes": 120,
            })
            assert shipment.status_code == 422

            surge = await client.post("/api/chaos/demand-surge", json={"hub_id": NEW_HUB["id"], "sku_id": "SKU-COPY-20"})
            assert surge.status_code == 409

            async with app.state.session_factory() as session:
                item = await session.get(InventoryItem, f"{NEW_HUB['id']}:SKU-COPY-20")
                assert item is not None
                before = item.on_hand
                session.add(DemandHistory(hub_id=NEW_HUB["id"], sku_id="SKU-COPY-20", day_index=1, units_consumed=7, recorded_date=utc_now()))
                await session.commit()
            await app.state.simulator.step_once(client)
            async with app.state.session_factory() as session:
                item = await session.get(InventoryItem, f"{NEW_HUB['id']}:SKU-COPY-20")
                assert item is not None and item.on_hand == before

            reset = await client.post("/api/chaos/reset")
            assert reset.status_code == 200, reset.text
            reset_dashboard = (await client.get("/api/inventory")).json()
            shipments = (await client.get("/api/shipments")).json()["shipments"]
            assert len(shipments) == 15
            custom = next(h for h in reset_dashboard["hubs"] if h["id"] == NEW_HUB["id"])
            assert custom["name"] == "Edited Test Hub"
            assert custom["active"] is False
            assert custom["custom"] is True
            async with app.state.session_factory() as session:
                assert await session.get(InventoryItem, f"{NEW_HUB['id']}:SKU-COPY-20") is not None
                assert await session.get(HubState, NEW_HUB["id"]) is not None
                custom_history = (
                    await session.execute(select(DemandHistory).where(DemandHistory.hub_id == NEW_HUB["id"]))
                ).scalars().all()
                assert [(row.day_index, row.units_consumed) for row in custom_history] == [(1, 7)]

            reactivated = await client.patch(f"/api/hubs/{NEW_HUB['id']}", json={"active": True})
            assert reactivated.status_code == 200
            assert reactivated.json()["active"] is True
            assert any(i["hub_id"] == NEW_HUB["id"] for i in (await client.get("/api/inventory")).json()["items"])


@pytest.mark.asyncio
async def test_hub_delete_guards_and_unused_custom_delete(tmp_path):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'hub_delete.db'}", start_background_tasks=False)
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.delete("/api/hubs/HUB-ECITY", params={"cascade": True})).status_code == 409
            assert (await client.post("/api/hubs", json=NEW_HUB)).status_code == 201
            assert (await client.delete(f"/api/hubs/{NEW_HUB['id']}")).status_code == 409
            await client.patch(f"/api/hubs/{NEW_HUB['id']}", json={"active": False})
            deleted = await client.delete(f"/api/hubs/{NEW_HUB['id']}", params={"cascade": True})
            assert deleted.status_code == 200, deleted.text
            assert not any(h["id"] == NEW_HUB["id"] for h in (await client.get("/api/inventory")).json()["hubs"])

            await client.post("/api/hubs", json=NEW_HUB)
            await client.patch(f"/api/hubs/{NEW_HUB['id']}", json={"active": False})
            # Even an inactive destination retains a historical shipment reference.
            created = await client.post("/api/shipments", json={
                "customer": "Reference Test", "hub_id": NEW_HUB["id"], "sku_id": "SKU-COPY-20",
                "quantity": 5, "destination_lat": 12.97, "destination_lng": 77.59,
                "destination": "Reference", "supplier_id": "SUP-03", "promised_in_minutes": 120,
            })
            assert created.status_code == 422
            # Simulate an existing historical assignment without creating duplicate links.
            async with app.state.session_factory() as session:
                from app.models.tables import ShipmentInventoryLink
                link = await session.get(ShipmentInventoryLink, "SHP-101")
                assert link is not None
                link.hub_id = NEW_HUB["id"]
                await session.commit()
            blocked = await client.delete(f"/api/hubs/{NEW_HUB['id']}", params={"cascade": True})
            assert blocked.status_code == 409
            assert "shipment" in blocked.json()["detail"]


@pytest.mark.asyncio
async def test_reset_restores_seed_hub_active_state_and_keeps_custom_history(tmp_path):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'reset_hub_active.db'}", start_background_tasks=False)
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.patch("/api/hubs/HUB-ECITY", json={"active": False})).status_code == 200
            assert (await client.post("/api/hubs", json=NEW_HUB)).status_code == 201
            async with app.state.session_factory() as session:
                session.add(DemandHistory(hub_id=NEW_HUB["id"], sku_id="SKU-COPY-20", day_index=2, units_consumed=9, recorded_date=utc_now()))
                await session.commit()
                await reset_demo_data(session)
                assert (await session.get(HubState, "HUB-ECITY")).active is True
                assert (await session.get(HubState, NEW_HUB["id"])).active is True
                assert (await session.get(InventoryItem, f"{NEW_HUB['id']}:SKU-COPY-20")) is not None
                assert (await session.execute(select(DemandHistory).where(DemandHistory.hub_id == NEW_HUB["id"]))).scalar_one().units_consumed == 9


@pytest.mark.asyncio
async def test_hub_create_validation_and_duplicate(tmp_path):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'hub_validation.db'}", start_background_tasks=False)
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            duplicate = await client.post("/api/hubs", json={**NEW_HUB, "id": "HUB-ECITY"})
            assert duplicate.status_code == 409
            invalid = await client.post("/api/hubs", json={**NEW_HUB, "reserved": 1000})
            assert invalid.status_code == 409
            assert (await client.get("/api/inventory")).status_code == 200
