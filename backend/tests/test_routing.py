import httpx
import pytest

from app.config import Settings
from app.main import create_app
from app.models.tables import Event, ShipmentRoutePlan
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

    monkeypatch.setattr("app.services.live_tracking.OsrmRouter", lambda settings: FakeRouter())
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
async def test_creation_stores_road_metadata_and_reset_removes_it(tmp_path, monkeypatch):
    app = create_app(database_url=f"sqlite+aiosqlite:///{tmp_path / 'road_create.db'}", start_background_tasks=False)
    planned = PlannedRoute(points=[(12.8, 77.6), (12.9, 77.5)], distance_km=20, duration_seconds=2400, provider="osrm_road_estimate")

    class FakeRouter:
        async def plan(self, origin, destination):
            return planned

    monkeypatch.setattr("app.services.live_tracking.OsrmRouter", lambda settings: FakeRouter())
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
            async with app.state.session_factory() as session:
                assert (await session.execute(select(ShipmentRoutePlan))).scalars().all() == []
