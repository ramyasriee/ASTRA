from datetime import timedelta
import uuid

import httpx
import pytest

from app.main import create_app
from app.models.tables import Event, Order, Promise, Shipment, ShipmentInventoryLink, ensure_utc
from app.services.supplier_scorecard import _supplier_shipments


@pytest.mark.asyncio
async def test_supplier_shipment_filter_compiles_for_postgres_without_invalid_is_not():
    from sqlalchemy.dialects import postgresql

    class StatementCapture:
        statement = None

        async def execute(self, statement):
            self.statement = statement
            raise RuntimeError("statement captured")

    session = StatementCapture()
    with pytest.raises(RuntimeError, match="statement captured"):
        await _supplier_shipments(session)
    sql = str(session.statement.compile(dialect=postgresql.dialect()))
    assert "shipment_kind IS NOT %" not in sql


@pytest.mark.asyncio
async def test_supplier_scorecard_uses_delivery_history_and_excludes_hub_transfers(tmp_path):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'supplier_scores.db'}", start_background_tasks=False)
    async with app.router.lifespan_context(app):
        async with app.state.session_factory() as session:
            shipment = await session.get(Shipment, "SHP-101")
            promise = (await session.execute(Promise.__table__.select().where(Promise.order_id == shipment.order_id))).first()
            due_at = ensure_utc(promise.due_at)
            shipment.status = "delivered"
            now = due_at + timedelta(minutes=12)
            session.add_all([
                Event(event_id=str(uuid.uuid4()), shipment_id=shipment.id, type="dispatched", payload={"source": "operator"}, occurred_at=due_at - timedelta(hours=2), received_at=due_at - timedelta(hours=2)),
                Event(event_id=str(uuid.uuid4()), shipment_id=shipment.id, type="eta_delayed", payload={"eta": (due_at + timedelta(minutes=30)).isoformat()}, occurred_at=due_at - timedelta(minutes=20), received_at=due_at - timedelta(minutes=20)),
                Event(event_id=str(uuid.uuid4()), shipment_id=shipment.id, type="delivered", payload={"delivered": True}, occurred_at=now, received_at=now),
            ])
            # A completed hub transfer may retain a supplier FK. It is not supplier evidence.
            transfer = await session.get(Shipment, "SHP-102")
            transfer.supplier_id = "SUP-01"
            transfer.status = "delivered"
            transfer_link = await session.get(ShipmentInventoryLink, "SHP-102")
            transfer_link.shipment_kind = "hub_transfer"
            transfer_promise = (await session.execute(Promise.__table__.select().where(Promise.order_id == transfer.order_id))).first()
            session.add(Event(
                event_id=str(uuid.uuid4()), shipment_id=transfer.id, type="delivered",
                payload={"delivered": True}, occurred_at=transfer_promise.due_at,
                received_at=transfer_promise.due_at,
            ))
            await session.commit()

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get("/api/suppliers/SUP-01/scorecard")
            assert response.status_code == 200, response.text
            card = response.json()
            assert card["name"] == "Peenya Paper & Pulp Hub"
            assert card["completed_deliveries"] == 1
            assert card["on_time_delivery_pct"] == 0.0
            assert card["deliveries_without_delay_pct"] == 0.0
            assert card["score"] == 0.0
            assert card["average_lateness_minutes"] == 12.0
            assert card["average_lead_time_minutes"] == 132.0
            assert card["delay_incidents"] == 1
            assert card["recent_deliveries"][0]["telemetry_source"] == "unknown"
            assert card["simulated_deliveries"] == 0
            assert card["unknown_telemetry_deliveries"] == 1

            other = await client.get("/api/suppliers/SUP-02/scorecard")
            assert other.status_code == 200
            assert other.json()["score"] is None
            assert other.json()["completed_deliveries"] == 0
            assert (await client.get("/api/suppliers/SUP-NOT-FOUND/scorecard")).status_code == 404


@pytest.mark.asyncio
async def test_supplier_scorecard_on_time_rate_and_delay_free_component(tmp_path):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'supplier_scores_on_time.db'}", start_background_tasks=False)
    async with app.router.lifespan_context(app):
        async with app.state.session_factory() as session:
            for index, shipment_id in enumerate(("SHP-101", "SHP-106", "SHP-110")):
                shipment = await session.get(Shipment, shipment_id)
                promise = (await session.execute(Promise.__table__.select().where(Promise.order_id == shipment.order_id))).first()
                due_at = ensure_utc(promise.due_at)
                shipment.status = "delivered"
                session.add(Event(event_id=str(uuid.uuid4()), shipment_id=shipment_id, type="dispatched", payload={}, occurred_at=due_at - timedelta(hours=1), received_at=due_at - timedelta(hours=1)))
                if index == 1:
                    session.add(Event(event_id=str(uuid.uuid4()), shipment_id=shipment_id, type="eta_delayed", payload={}, occurred_at=due_at - timedelta(minutes=10), received_at=due_at - timedelta(minutes=10)))
                delivered_at = due_at + timedelta(seconds=30 if index == 0 else 0 if index == 1 else 90)
                session.add(Event(event_id=str(uuid.uuid4()), shipment_id=shipment_id, type="delivered", payload={"delivered": True}, occurred_at=delivered_at, received_at=delivered_at))
            await session.commit()
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            card = (await client.get("/api/suppliers/SUP-01/scorecard")).json()
            assert card["completed_deliveries"] == 3
            assert card["on_time_delivery_pct"] == 66.7
            assert card["deliveries_without_delay_pct"] == 66.7
            assert card["score"] == 66.7

            listing = await client.get("/api/suppliers/scorecards")
            assert listing.status_code == 200
            assert len(listing.json()["suppliers"]) == 5
