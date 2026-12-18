"""Road-route planning with an explicit, testable straight-line fallback.

The OSRM public demo server is used only when a route is planned, never for every
GPS ping. Phone coordinates are never changed to fit the returned road geometry.
"""

import asyncio
from dataclasses import dataclass
import logging
import math
import time
from typing import Any

import httpx

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.models.tables import LiveTracking, Shipment, ShipmentRoutePlan, utc_now

logger = logging.getLogger(__name__)

Point = tuple[float, float]  # latitude, longitude


def decode_valhalla_shape(shape: str, precision: int = 6) -> list[Point]:
    """Decode Valhalla's encoded polyline without adding a runtime dependency."""
    points: list[Point] = []
    index = latitude = longitude = 0
    factor = 10 ** precision
    while index < len(shape):
        coordinates: list[int] = []
        for _ in range(2):
            result = shift = 0
            while True:
                if index >= len(shape):
                    raise ValueError("Valhalla returned a truncated route shape")
                value = ord(shape[index]) - 63
                index += 1
                result |= (value & 0x1F) << shift
                shift += 5
                if value < 0x20:
                    break
            coordinates.append(~(result >> 1) if result & 1 else result >> 1)
        latitude += coordinates[0]
        longitude += coordinates[1]
        points.append((latitude / factor, longitude / factor))
    return points


def shipment_allocation_lock(settings: Settings) -> asyncio.Lock:
    """Serialize ID allocation in the intentionally single-process demo service."""
    lock = getattr(settings, "_papertrail_shipment_allocation_lock", None)
    if lock is None:
        lock = asyncio.Lock()
        object.__setattr__(settings, "_papertrail_shipment_allocation_lock", lock)
    return lock


def next_shipment_number(shipment_ids: Any, minimum: int) -> int:
    numbers = [
        int(value[4:]) for value in shipment_ids
        if isinstance(value, str) and value.startswith("SHP-")
        and value[4:].isdigit() and int(value[4:]) >= minimum
    ]
    return max(numbers, default=minimum - 1) + 1


@dataclass(frozen=True)
class PlannedRoute:
    points: list[Point]
    distance_km: float
    duration_seconds: float
    provider: str


@dataclass(frozen=True)
class RouteProgress:
    remaining_km: float
    progress_pct: float
    off_route_m: float


def haversine_km(a: Point, b: Point) -> float:
    radius_km = 6371.0088
    phi1, phi2 = math.radians(a[0]), math.radians(b[0])
    dphi = math.radians(b[0] - a[0])
    dlambda = math.radians(b[1] - a[1])
    hav = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return radius_km * 2 * math.atan2(math.sqrt(hav), math.sqrt(max(0.0, 1.0 - hav)))


def route_distance_km(points: list[Point]) -> float:
    return sum(haversine_km(a, b) for a, b in zip(points, points[1:]))


def straight_route(origin: Point, destination: Point, speed_kmh: float) -> PlannedRoute:
    distance_km = haversine_km(origin, destination)
    return PlannedRoute(
        points=[origin, destination],
        distance_km=distance_km,
        duration_seconds=distance_km / max(1.0, speed_kmh) * 3600.0,
        provider="straight_line_fallback",
    )


def route_router(settings: Settings) -> "OsrmRouter":
    """Share the one-hour geometry cache across every route-planning workflow."""
    router = getattr(settings, "_papertrail_router", None)
    if router is None:
        router = OsrmRouter(settings)
        object.__setattr__(settings, "_papertrail_router", router)
    return router


async def plan_route(origin: Point, destination: Point, settings: Settings) -> PlannedRoute:
    return await route_router(settings).plan(origin, destination)


async def save_route_plan(
    session: AsyncSession, shipment_id: str, planned: PlannedRoute
) -> None:
    """Flush this child only after its shipment exists (SQLite FK and Postgres)."""
    plan = await session.get(ShipmentRoutePlan, shipment_id)
    if plan is None:
        plan = ShipmentRoutePlan(shipment_id=shipment_id)
        session.add(plan)
    plan.provider = planned.provider
    plan.distance_km = planned.distance_km
    plan.duration_seconds = planned.duration_seconds
    plan.calculated_at = utc_now()


async def upgrade_simulated_routes(session: AsyncSession, settings: Settings) -> int:
    """Backfill unplanned simulated routes without touching phones/deliveries."""
    shipments = (
        await session.execute(
            select(Shipment)
            .outerjoin(LiveTracking, LiveTracking.shipment_id == Shipment.id)
            .outerjoin(ShipmentRoutePlan, ShipmentRoutePlan.shipment_id == Shipment.id)
            .where(
                Shipment.status != "delivered",
                LiveTracking.shipment_id.is_(None),
                or_(
                    ShipmentRoutePlan.shipment_id.is_(None),
                    ShipmentRoutePlan.provider != "osrm_road_estimate",
                ),
            )
            .order_by(Shipment.id)
        )
    ).scalars().all()
    # Do not hold a database transaction or lock rows while contacting OSRM.
    await session.commit()
    candidates: list[tuple[str, Point, Point]] = []
    for shipment in shipments:
        if len(shipment.route) < 2:
            continue
        origin = (float(shipment.route[0][0]), float(shipment.route[0][1]))
        destination = (float(shipment.route[-1][0]), float(shipment.route[-1][1]))
        candidates.append((shipment.id, origin, destination))

    # Never hold the simulator lock while waiting on the public routing service.
    planned_routes = [
        (shipment_id, await plan_route(origin, destination, settings))
        for shipment_id, origin, destination in candidates
    ]
    await session.commit()
    upgraded = 0
    for shipment_id, planned in planned_routes:
        # Recheck ownership/delivery before writing. Only route geometry and its
        # provenance change: GPS, status, promises, ETAs, and inventory stay intact.
        shipment = await session.get(Shipment, shipment_id)
        live = await session.get(LiveTracking, shipment_id)
        if shipment is None or shipment.status == "delivered" or live is not None:
            continue
        origin = (float(shipment.route[0][0]), float(shipment.route[0][1]))
        destination = (float(shipment.route[-1][0]), float(shipment.route[-1][1]))
        shipment.route = (
            [[lat, lng] for lat, lng in planned.points]
            if planned.provider == "osrm_road_estimate"
            else [list(origin), list(destination)]
        )
        await save_route_plan(session, shipment.id, planned)
        upgraded += 1
    if upgraded:
        await session.commit()
        logger.info("Upgraded %d simulated shipment route(s)", upgraded)
    return upgraded


class OsrmRouter:
    """Small per-process cache/rate limiter suitable for the single-process demo."""

    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.settings = settings
        self._transport = transport
        self._cache: dict[tuple[Point, Point], tuple[float, PlannedRoute]] = {}
        self._last_request_monotonic = 0.0
        self._rate_lock = asyncio.Lock()

    async def plan(self, origin: Point, destination: Point) -> PlannedRoute:
        fallback = straight_route(origin, destination, self.settings.live_default_speed_kmh)
        if self.settings.routing_provider.strip().lower() != "osrm":
            return fallback
        if haversine_km(origin, destination) < 0.001:
            return fallback

        key = ((round(origin[0], 4), round(origin[1], 4)), (round(destination[0], 4), round(destination[1], 4)))
        cached = self._cache.get(key)
        now = time.monotonic()
        if cached is not None and now - cached[0] < 3600:
            return cached[1]

        request_started = time.monotonic()
        for provider in ("osrm", "valhalla"):
            try:
                # Bound each external provider so a slow service cannot hold a
                # phone connection open indefinitely.
                async with asyncio.timeout(self.settings.routing_wait_seconds):
                    if provider == "osrm":
                        route = await self._request_route(key[0], key[1])
                    else:
                        route = await self._request_valhalla_route(key[0], key[1])
                self._cache[key] = (request_started, route)
                return route
            except (TimeoutError, httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
                logger.warning("%s unavailable; trying next road provider: %s", provider, exc)
        logger.warning("Road providers unavailable; using straight-line route")
        return fallback

    async def _request_route(self, origin: Point, destination: Point) -> PlannedRoute:
        coordinates = f"{origin[1]},{origin[0]};{destination[1]},{destination[0]}"
        url = f"{self.settings.osrm_base_url.rstrip('/')}/route/v1/driving/{coordinates}"
        async with self._rate_lock:
            wait = self.settings.routing_min_interval_seconds - (time.monotonic() - self._last_request_monotonic)
            if wait > 0:
                await asyncio.sleep(wait)
            self._last_request_monotonic = time.monotonic()
            async with httpx.AsyncClient(timeout=self.settings.routing_timeout_seconds, transport=self._transport) as client:
                response = await client.get(
                    url,
                    params={"overview": "full", "geometries": "geojson", "steps": "false"},
                    headers={"User-Agent": "PaperTrail-hackathon-demo/1.0"},
                )
                response.raise_for_status()
                data: dict[str, Any] = response.json()

        if data.get("code") != "Ok" or not data.get("routes"):
            raise ValueError(f"OSRM returned {data.get('code', 'an empty route set')}")
        raw = data["routes"][0]
        geometry = raw["geometry"]
        if geometry.get("type") != "LineString":
            raise ValueError("OSRM did not return LineString geometry")
        points = [(float(lat), float(lng)) for lng, lat in geometry["coordinates"]]
        if len(points) < 2:
            raise ValueError("OSRM returned fewer than two route points")
        distance_km = float(raw["distance"]) / 1000.0
        duration_seconds = float(raw["duration"])
        if not math.isfinite(distance_km) or not math.isfinite(duration_seconds) or distance_km < 0 or duration_seconds < 0:
            raise ValueError("OSRM returned invalid route metrics")
        return PlannedRoute(
            points=points,
            distance_km=distance_km,
            duration_seconds=duration_seconds,
            provider="osrm_road_estimate",
        )


    async def _request_valhalla_route(self, origin: Point, destination: Point) -> PlannedRoute:
        url = f"{self.settings.valhalla_base_url.rstrip('/')}/route"
        payload = {
            "locations": [
                {"lat": origin[0], "lon": origin[1]},
                {"lat": destination[0], "lon": destination[1]},
            ],
            "costing": "auto",
            "units": "kilometers",
            "shape_format": "polyline6",
            "directions_options": {"units": "kilometers"},
        }
        async with self._rate_lock:
            wait = self.settings.routing_min_interval_seconds - (time.monotonic() - self._last_request_monotonic)
            if wait > 0:
                await asyncio.sleep(wait)
            self._last_request_monotonic = time.monotonic()
            async with httpx.AsyncClient(timeout=self.settings.routing_timeout_seconds, transport=self._transport) as client:
                response = await client.post(
                    url,
                    json=payload,
                    headers={"User-Agent": "PaperTrail-hackathon-demo/1.0"},
                )
                response.raise_for_status()
                data: dict[str, Any] = response.json()

        legs = data.get("trip", {}).get("legs", [])
        points = [point for leg in legs for point in decode_valhalla_shape(leg["shape"])]
        if len(points) < 2:
            raise ValueError("Valhalla returned fewer than two route points")
        summary = data["trip"]["summary"]
        distance_km = float(summary["length"])
        duration_seconds = float(summary["time"])
        if not math.isfinite(distance_km) or not math.isfinite(duration_seconds) or distance_km <= 0 or duration_seconds < 0:
            raise ValueError("Valhalla returned invalid route metrics")
        return PlannedRoute(
            points=points,
            distance_km=distance_km,
            duration_seconds=duration_seconds,
            provider="osrm_road_estimate",
        )


def _local_xy(point: Point, reference: Point) -> tuple[float, float]:
    lat_scale = 111.32
    lng_scale = lat_scale * math.cos(math.radians(reference[0]))
    return ((point[1] - reference[1]) * lng_scale, (point[0] - reference[0]) * lat_scale)


def project_route_progress(position: Point, points: list[Point], total_distance_km: float) -> RouteProgress:
    """Project onto finite polyline segments; no external map-matching request."""
    if len(points) < 2 or total_distance_km <= 0:
        return RouteProgress(haversine_km(position, points[-1]), 0.0, haversine_km(position, points[-1]) * 1000)

    best: tuple[float, float, float] | None = None  # distance, traversed, remaining
    traversed = 0.0
    for start, end in zip(points, points[1:]):
        ax, ay = _local_xy(start, position)
        bx, by = _local_xy(end, position)
        dx, dy = bx - ax, by - ay
        length_squared = dx * dx + dy * dy
        fraction = max(0.0, min(1.0, -(ax * dx + ay * dy) / length_squared)) if length_squared else 0.0
        px, py = ax + fraction * dx, ay + fraction * dy
        off_route_km = math.hypot(px, py)
        segment_km = haversine_km(start, end)
        candidate = (off_route_km, traversed + segment_km * fraction, total_distance_km - traversed - segment_km * fraction)
        if best is None or candidate[0] < best[0]:
            best = candidate
        traversed += segment_km

    assert best is not None
    off_route_km, completed_km, remaining_km = best
    return RouteProgress(
        remaining_km=max(0.0, remaining_km),
        progress_pct=max(0.0, min(100.0, completed_km / total_distance_km * 100)),
        off_route_m=off_route_km * 1000,
    )
