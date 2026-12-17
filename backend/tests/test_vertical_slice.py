from datetime import datetime, timedelta, timezone
import uuid

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app


@pytest.mark.asyncio
async def test_vertical_slice_ingest_updates_shipment_state(tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path / 'test_vs.db'}"
    app = create_app(database_url=db_url, start_background_tasks=False)

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Seeded shipment is visible via GET /api/shipments
            list_res = await client.get("/api/shipments")
            assert list_res.status_code == 200
            data = list_res.json()
            assert data["simulated"] is True
            assert len(data["shipments"]) >= 1

            shipment = data["shipments"][0]
            sid = shipment["id"]
            due_at = datetime.fromisoformat(shipment["due_at"])
            new_occurred = datetime.now(timezone.utc)
            new_eta = due_at - timedelta(minutes=15)

            # 2. Posting a gps_ping updates position and keeps status on_time
            ev_res = await client.post(
                "/api/events",
                json={
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": sid,
                    "type": "gps_ping",
                    "payload": {
                        "lat": 41.1234,
                        "lng": -75.1234,
                        "eta": new_eta.isoformat(),
                    },
                    "occurred_at": new_occurred.isoformat(),
                },
            )
            assert ev_res.status_code == 200
            assert ev_res.json()["applied"] is True

            # 3. GET /api/shipments reflects updated coordinates
            after_res = await client.get("/api/shipments")
            assert after_res.status_code == 200
            updated = next(s for s in after_res.json()["shipments"] if s["id"] == sid)
            assert updated["last_lat"] == pytest.approx(41.1234)
            assert updated["last_lng"] == pytest.approx(-75.1234)
            assert updated["status"] == "on_time"
