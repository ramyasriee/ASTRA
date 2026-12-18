import asyncio
import json
from pathlib import Path
import time

import httpx
import pytest
from sqlalchemy import select

from app.config import Settings
from app.main import create_app
from app.models.tables import Order, ShipmentRoutePlan
from app.services.restock_agent import _next_shipment_sequence, dispatch_restock_order
from app.services.routing import OsrmRouter, save_route_plan, upgrade_simulated_routes

VALHALLA_FIXTURE = Path(__file__).parent / 'fixtures' / 'valhalla-bengaluru.json'


@pytest.mark.asyncio
async def test_phone_connection_uses_valhalla_roads_when_osrm_is_unreachable():
    settings = Settings(
        database_url='sqlite+aiosqlite:///:memory:',
        routing_provider='osrm',
        valhalla_base_url='https://valhalla1.openstreetmap.de',
        routing_min_interval_seconds=0,
        routing_timeout_seconds=30,
        routing_wait_seconds=30,
    )
    with open(VALHALLA_FIXTURE) as file:
        road_response = json.load(file)
    road_response['trip']['summary'] = {'length': 21.4, 'time': 2100}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "router.project-osrm.org":
            raise httpx.ConnectError("OSRM unavailable", request=request)
        assert request.url.host == "valhalla1.openstreetmap.de"
        payload = json.loads(request.content)
        assert payload["shape_format"] == "polyline6"
        return httpx.Response(200, json=road_response)

    router = OsrmRouter(settings, transport=httpx.MockTransport(handler))
    result = await router.plan((12.9716, 77.5946), (12.8452, 77.6602))
    assert result.provider == "osrm_road_estimate"
    assert len(result.points) > 2
    assert result.distance_km == pytest.approx(21.4)
    assert result.duration_seconds == 2100
    assert all(12.8 < lat < 13.0 and 77.5 < lng < 77.7 for lat, lng in result.points)


@pytest.mark.asyncio
async def test_failed_phone_replan_keeps_existing_road_geometry(tmp_path):
    from app.models.tables import Shipment
    from app.services.live_tracking import connect_phone
    from app.services.routing import PlannedRoute, straight_route

    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'keep_phone_road.db'}", start_background_tasks=False)
    road = PlannedRoute(
        points=[(13.02, 77.52), (12.95, 77.58), (12.8452, 77.6602)],
        distance_km=24, duration_seconds=2400, provider="osrm_road_estimate",
    )
    async with app.router.lifespan_context(app):
        async with app.state.session_factory() as session:
            shipment = await session.get(Shipment, "SHP-101")
            shipment.route = [list(point) for point in road.points]
            await save_route_plan(session, shipment.id, road)
            await session.commit()
        monkeypatch = pytest.MonkeyPatch()
        async def unavailable_route(*_args):
            return straight_route(road.points[0], road.points[-1], 20)
        monkeypatch.setattr("app.services.live_tracking._route_metrics", unavailable_route)
        async with app.state.session_factory() as session:
            from app.models.schemas import PhoneTelemetryRequest
            response = await connect_phone(
                session, "SHP-101", PhoneTelemetryRequest(lat=13.02, lng=77.52), app.state.settings,
            )
        assert response.shipment.route_provider == "osrm_road_estimate"
        assert response.shipment.route == [list(point) for point in road.points]
        monkeypatch.undo()


@pytest.mark.asyncio
async def test_slow_road_providers_use_direct_fallback_within_request_budget():
    settings = Settings(routing_provider="osrm", routing_min_interval_seconds=0, routing_timeout_seconds=30, routing_wait_seconds=0.05)

    async def slow_route(_request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(10)
        return httpx.Response(500)

    router = OsrmRouter(settings, transport=httpx.MockTransport(slow_route))
    started = time.monotonic()
    result = await asyncio.wait_for(router.plan((12.9, 77.6), (12.92, 77.62)), timeout=1)
    assert result.provider == "straight_line_fallback"
    assert time.monotonic() - started < 1


@pytest.mark.asyncio
async def test_startup_does_not_replan_current_road_routes(tmp_path, monkeypatch):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'skip_backfill.db'}", start_background_tasks=False)
    calls = 0

    async def fail_if_replanned(_origin, _destination, _settings):
        nonlocal calls
        calls += 1
        raise AssertionError("A current road route should not be requested again")

    async with app.router.lifespan_context(app):
        async with app.state.session_factory() as session:
            await session.execute(ShipmentRoutePlan.__table__.update().values(provider="osrm_road_estimate"))
            await session.commit()
        monkeypatch.setattr("app.services.routing.plan_route", fail_if_replanned)
        async with app.state.session_factory() as session:
            assert await upgrade_simulated_routes(session, app.state.settings) == 0
    assert calls == 0


@pytest.mark.asyncio
async def test_creation_does_not_wait_for_simulator_tick_lock(tmp_path):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'create_lock.db'}", start_background_tasks=False)
    async with app.router.lifespan_context(app):
        await app.state.simulator.lock.acquire()
        try:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                response = await asyncio.wait_for(client.post("/api/shipments", json={
                    "customer": "Busy simulator test", "hub_id": "HUB-ECITY", "sku_id": "SKU-COPY-20",
                    "quantity": 5, "destination_lat": 12.9237, "destination_lng": 77.4987,
                    "destination": "RVCE", "supplier_id": "SUP-03", "promised_in_minutes": 120,
                }), timeout=2)
                assert response.status_code == 201, response.text
        finally:
            app.state.simulator.lock.release()


@pytest.mark.asyncio
async def test_creation_returns_without_waiting_for_full_inventory_refresh(tmp_path, monkeypatch):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'fast_create.db'}", start_background_tasks=False)

    async def should_not_refresh(*_args, **_kwargs):
        raise AssertionError("Creation should broadcast a single-shipment update, not rebuild all stock forecasts")

    monkeypatch.setattr("app.services.live_tracking._broadcast_phone_update", should_not_refresh)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            response = await asyncio.wait_for(client.post("/api/shipments", json={
                "customer": "Creation timing test", "hub_id": "HUB-ECITY", "sku_id": "SKU-COPY-20",
                "quantity": 5, "destination_lat": 12.9237, "destination_lng": 77.4987,
                "destination": "RVCE", "supplier_id": "SUP-03", "promised_in_minutes": 120,
            }), timeout=2)
            assert response.status_code == 201, response.text


@pytest.mark.asyncio
async def test_restock_dispatch_survives_existing_numeric_order_ids(tmp_path):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'restock_create.db'}", start_background_tasks=False)
    async with app.router.lifespan_context(app):
        async with app.state.session_factory() as session:
            sequence = await _next_shipment_sequence(session)
            session.add(Order(id=f"ORD-{6000 + sequence}", customer="Existing order", product="Paper", quantity=1, value=1))
            await session.commit()
        async with app.state.session_factory() as session:
            from app.models.tables import RestockRecommendation
            rec = (await session.execute(select(RestockRecommendation).where(RestockRecommendation.status == "pending"))).scalars().first()
            assert rec is not None
            _, shipment = await dispatch_restock_order(session, rec.id, settings=app.state.settings)
            assert shipment.id.startswith("SHP-")
            assert shipment.order_id != f"ORD-{6000 + sequence}"
