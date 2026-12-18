import asyncio
from datetime import datetime, timezone

import httpx
import pytest

from app.main import create_app
from app.models.tables import ExceptionActivity, ExceptionCase, Shipment


def offline_app(database_url: str):
    from app.config import get_settings
    settings = get_settings()
    settings.routing_provider = "straight"
    object.__setattr__(settings, "_papertrail_router", None)
    return create_app(database_url=database_url)


@pytest.mark.asyncio
async def test_exception_lifecycle_deduplicates_signals_and_preserves_decisions(tmp_path):
    app = offline_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'exceptions.db'}")
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        app.state.simulator.set_transport(transport)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            delayed = await client.post("/api/chaos/delay/SHP-101")
            assert delayed.status_code == 200, delayed.text
            initial = await client.get("/api/exceptions")
            assert initial.status_code == 200, initial.text
            initial_cases = initial.json()["exceptions"]
            shipment_case = next(case for case in initial_cases if case["kind"] == "shipment")
            assert shipment_case["severity"] == "high"
            assert shipment_case["shipment_id"] == shipment_case["subject_id"]
            assert shipment_case["signal_active"] is True
            assert "Promised arrival" in shipment_case["evidence"]
            assert len({case["id"] for case in initial_cases}) == len(initial_cases)

            # Polling never writes operational evidence or duplicates decisions.
            async with app.state.session_factory() as session:
                shipment = await session.get(Shipment, shipment_case["subject_id"])
                shipment.last_event_at = datetime.now(timezone.utc)
                await session.commit()
            initial = await client.get("/api/exceptions")
            initial_cases = initial.json()["exceptions"]
            shipment_case = next(case for case in initial_cases if case["kind"] == "shipment")
            assert (await client.get("/api/exceptions")).json()["exceptions"] == initial_cases
            started = await client.patch(
                f"/api/exceptions/{shipment_case['id']}",
                json={"expected_version": 1, "status": "in_progress", "assignee": "Ops North"},
            )
            assert started.status_code == 200, started.text
            started_case = started.json()
            assert started_case["version"] == 2
            assert started_case["assignee"] == "Ops North"
            assert started_case["activities"][0]["type"] == "work_started"

            stale = await client.patch(
                f"/api/exceptions/{shipment_case['id']}",
                json={"expected_version": 1, "status": "resolved", "note": "Stale decision"},
            )
            assert stale.status_code == 409

            assert (await client.patch(
                f"/api/exceptions/{shipment_case['id']}",
                json={"expected_version": 2, "status": "resolved"},
            )).status_code == 422
            resolved = await client.patch(
                f"/api/exceptions/{shipment_case['id']}",
                json={"expected_version": 2, "status": "resolved", "note": "Customer accepted the revised arrival."},
            )
            assert resolved.status_code == 200
            resolved_case = resolved.json()
            assert resolved_case["signal_active"] is True
            assert resolved_case["status"] == "resolved"
            assert len(resolved_case["activities"]) == 2
            assert resolved_case["id"] not in {case["id"] for case in (await client.get("/api/exceptions")).json()["exceptions"]}
            history = (await client.get("/api/exceptions?include_resolved=true")).json()
            assert len([case for case in history["exceptions"] if case["id"] == shipment_case["id"]]) == 1

            # Recovering the physical signal clears it without erasing the decision.
            async with app.state.session_factory() as session:
                shipment = await session.get(Shipment, shipment_case["subject_id"])
                shipment.status = "on_time"
                await session.commit()
            recovered = next(case for case in (await client.get("/api/exceptions?include_resolved=true")).json()["exceptions"] if case["id"] == shipment_case["id"])
            assert recovered["signal_active"] is False
            assert recovered["signal_cleared_at"] is not None
            reopened = await client.patch(
                f"/api/exceptions/{shipment_case['id']}",
                json={"expected_version": 3, "status": "open", "note": "Review the revised promise."},
            )
            assert reopened.status_code == 200
            assert reopened.json()["resolved_at"] is None
            assert reopened.json()["activities"][-1]["type"] == "reopened"
            assert (await client.get("/api/exceptions/EXC-SHIPMENT-SHP-NOT-FOUND")).status_code == 404


@pytest.mark.asyncio
async def test_decisions_survive_restart_and_reading_does_not_write(tmp_path):
    database = tmp_path / "persistent_exceptions.db"
    app = offline_app(database_url=f"sqlite+aiosqlite:///{database}")
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            case = (await client.get("/api/exceptions")).json()["exceptions"][0]
            response = await client.patch(f"/api/exceptions/{case['id']}", json={"expected_version": 1, "assignee": "Control Room", "note": "Called the receiving team."})
            assert response.status_code == 200
        async with app.state.session_factory() as session:
            from sqlalchemy import select
            assert len((await session.execute(select(ExceptionCase))).scalars().all()) == 1
            assert len((await session.execute(select(ExceptionActivity))).scalars().all()) == 1

    restarted = offline_app(database_url=f"sqlite+aiosqlite:///{database}")
    async with restarted.router.lifespan_context(restarted):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=restarted), base_url="http://test") as client:
            saved = next(case for case in (await client.get("/api/exceptions?include_resolved=true")).json()["exceptions"] if case["id"] == case["id"])
            assert saved["assignee"] == "Control Room"
            assert saved["activities"][0]["note"] == "Called the receiving team."
            assert saved["version"] == 2


@pytest.mark.asyncio
async def test_reset_clears_saved_decisions_and_blank_assignee_is_rejected(tmp_path):
    app = offline_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'reset_exceptions.db'}")
    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        app.state.simulator.set_transport(transport)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            case = (await client.get("/api/exceptions")).json()["exceptions"][0]
            assert (await client.patch(f"/api/exceptions/{case['id']}", json={"expected_version": 1, "assignee": "  "})).status_code == 422
            saved = await client.patch(f"/api/exceptions/{case['id']}", json={"expected_version": 1, "note": "Reviewing the forecast."})
            assert saved.status_code == 200
            assert (await client.post("/api/chaos/reset")).status_code == 200
            fresh = await client.get(f"/api/exceptions/{case['id']}")
            assert fresh.status_code == 200
            assert fresh.json()["version"] == 1
            assert fresh.json()["activities"] == []
            async with app.state.session_factory() as session:
                from sqlalchemy import select
                assert (await session.execute(select(ExceptionActivity))).scalars().all() == []
                assert all(not item.activities for item in (await session.execute(select(ExceptionCase))).scalars().all())


@pytest.mark.asyncio
async def test_supplier_outage_appears_and_clears_without_demo_mutation(tmp_path):
    app = offline_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'supplier_exceptions.db'}")
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            await client.post("/api/chaos/supplier-outage/SUP-01")
            cases = (await client.get("/api/exceptions?kind=supplier")).json()["exceptions"]
            assert [case["id"] for case in cases] == ["EXC-SUPPLIER-SUP-01"]
            assert cases[0]["evidence"]["Demo availability"] == "Unavailable"
            await client.post("/api/chaos/supplier-outage/SUP-01")
            cleared = (await client.get("/api/exceptions?kind=supplier")).json()["exceptions"]
            assert len(cleared) == 1
            assert cleared[0]["signal_active"] is False
            assert cleared[0]["signal_cleared_at"] is not None


@pytest.mark.asyncio
async def test_history_keeps_untouched_cases_and_signal_timestamps_are_durable(tmp_path):
    database = tmp_path / "observations.db"
    app = offline_app(database_url=f"sqlite+aiosqlite:///{database}")
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            case = (await client.get("/api/exceptions")).json()["exceptions"][0]
            history = (await client.get("/api/exceptions?include_resolved=true&status=open")).json()["exceptions"]
            assert case["id"] in {item["id"] for item in history}
            await client.patch(f"/api/exceptions/{case['id']}", json={"expected_version": 1, "note": "Keep evidence."})
            first = (await client.get(f"/api/exceptions/{case['id']}")).json()
            second = (await client.get(f"/api/exceptions/{case['id']}")).json()
            assert first == second
            async with app.state.session_factory() as session:
                from sqlalchemy import delete
                from app.models.tables import InventoryItem
                await session.execute(delete(InventoryItem))
                await session.commit()
            cleared = (await client.get(f"/api/exceptions/{case['id']}")).json()
            assert cleared["signal_active"] is False
            assert (await client.get(f"/api/exceptions/{case['id']}")).json()["signal_cleared_at"] == cleared["signal_cleared_at"]

    restarted = offline_app(database_url=f"sqlite+aiosqlite:///{database}")
    async with restarted.router.lifespan_context(restarted):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=restarted), base_url="http://test") as client:
            assert (await client.get(f"/api/exceptions/{case['id']}")).json()["signal_cleared_at"] == cleared["signal_cleared_at"]


@pytest.mark.asyncio
async def test_concurrent_decisions_only_allow_one_version_to_win(tmp_path):
    app = offline_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'concurrent.db'}")
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            case = (await client.get("/api/exceptions")).json()["exceptions"][0]
            await client.patch(f"/api/exceptions/{case['id']}", json={"expected_version": 1, "note": "Initial record."})
            responses = await asyncio.gather(*[
                client.patch(f"/api/exceptions/{case['id']}", json={"expected_version": 2, "assignee": name, "note": "Concurrent decision."})
                for name in ("Operator A", "Operator B")
            ])
            assert sorted(response.status_code for response in responses) == [200, 409]
            updated = await client.get(f"/api/exceptions/{case['id']}")
            assert updated.json()["version"] == 3
            assert len(updated.json()["activities"]) == 2


@pytest.mark.asyncio
async def test_resolution_timestamp_survives_followup_notes_and_reopen_requires_reason(tmp_path):
    app = offline_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'resolution_time.db'}")
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            case = (await client.get("/api/exceptions")).json()["exceptions"][0]
            resolved = (await client.patch(f"/api/exceptions/{case['id']}", json={"expected_version": 1, "status": "resolved", "note": "Risk accepted."})).json()
            followup = await client.patch(f"/api/exceptions/{case['id']}", json={"expected_version": 2, "note": "Follow-up."})
            assert followup.status_code == 200
            assert followup.json()["resolved_at"] == resolved["resolved_at"]
            assert (await client.patch(f"/api/exceptions/{case['id']}", json={"expected_version": 3, "status": "in_progress"})).status_code == 422
