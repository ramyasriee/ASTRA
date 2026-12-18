"""Real phone telemetry and operator-created shipments.

This module deliberately reuses the existing event ingestion pipeline. A phone is
only a telemetry producer; promises, inventory, restocking, and WebSocket updates
remain owned by the CP1/CP2 services.
"""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import timedelta
import uuid

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.models.schemas import (
    EventIn,
    LiveTrackingResponse,
    PhoneTelemetryRequest,
    ShipmentCreateRequest,
    ShipmentSummary,
)
from app.models.tables import (
    Event,
    Hub,
    InventoryItem,
    LiveTracking,
    Order,
    Promise,
    SKU,
    Shipment,
    ShipmentInventoryLink,
    ShipmentRoutePlan,
    Supplier,
    SupplierStatus,
    ensure_utc,
    utc_now,
)
from app.services.hubs import HubConflictError, HubNotFoundError, get_hub
from app.services.ingestion import (
    ShipmentNotFoundError,
    get_shipment_summary,
    ingest_event,
    shipment_updated_message,
)
from app.services.routing import (
    PlannedRoute,
    haversine_km as distance_km,
    next_shipment_number,
    plan_route,
    project_route_progress,
    save_route_plan,
    shipment_allocation_lock,
    straight_route,
)
from app.ws.manager import ConnectionManager


class LiveTrackingError(Exception):
    """Base exception for live-driver actions."""


class ShipmentCreationError(Exception):
    """Invalid hub, SKU, supplier, or inventory selection."""


@asynccontextmanager
async def phone_action_lock(request: object, shipment_id: str) -> AsyncIterator[None]:
    """Serialize actions for one phone without blocking unrelated fleet updates."""
    settings = request.app.state.settings  # type: ignore[attr-defined]
    locks = getattr(settings, "_papertrail_phone_action_locks", None)
    if locks is None:
        locks = {}
        object.__setattr__(settings, "_papertrail_phone_action_locks", locks)
    lock = locks.setdefault(shipment_id, asyncio.Lock())
    async with lock:
        yield


async def _route_metrics(
    origin: tuple[float, float],
    destination: tuple[float, float],
    settings: Settings,
) -> PlannedRoute:
    return await plan_route(origin, destination, settings)


async def _route_summary(session: AsyncSession, shipment: Shipment, settings: Settings) -> PlannedRoute:
    plan = await session.get(ShipmentRoutePlan, shipment.id)
    if plan is None:
        destination = shipment.route[-1]
        return straight_route(
            (shipment.last_lat, shipment.last_lng),
            (float(destination[0]), float(destination[1])),
            settings.live_default_speed_kmh,
        )
    return PlannedRoute(
        points=[(float(p[0]), float(p[1])) for p in shipment.route],
        distance_km=plan.distance_km,
        duration_seconds=plan.duration_seconds,
        provider=plan.provider,
    )


async def live_tracking_map(session: AsyncSession) -> dict[str, LiveTracking]:
    rows = (await session.execute(select(LiveTracking))).scalars().all()
    return {row.shipment_id: row for row in rows}


async def get_live_tracking(session: AsyncSession, shipment_id: str) -> LiveTracking | None:
    return await session.get(LiveTracking, shipment_id)


async def _summary(session: AsyncSession, shipment_id: str) -> ShipmentSummary:
    try:
        return await get_shipment_summary(session, shipment_id)
    except ShipmentNotFoundError as exc:
        raise LiveTrackingError(str(exc)) from exc


async def _broadcast_phone_update(
    ws_manager: ConnectionManager | None,
    session: AsyncSession,
    shipment_id: str,
) -> None:
    """A phone action never waits for full-fleet forecasts just to acknowledge."""
    if ws_manager is None or ws_manager.active_count == 0:
        return
    try:
        await ws_manager.broadcast_json(await shipment_updated_message(session, shipment_id))
    except ShipmentNotFoundError:
        return


async def create_shipment(
    session: AsyncSession,
    body: ShipmentCreateRequest,
    settings: Settings,
    ws_manager: ConnectionManager | None = None,
) -> ShipmentSummary:
    try:
        hub = await get_hub(session, body.hub_id, require_active=True)
    except (HubNotFoundError, HubConflictError) as exc:
        raise ShipmentCreationError(str(exc)) from exc
    sku = await session.get(SKU, body.sku_id)
    inventory = (
        await session.execute(
            select(InventoryItem).where(
                InventoryItem.hub_id == body.hub_id,
                InventoryItem.sku_id == body.sku_id,
            )
        )
    ).scalar_one_or_none()
    if hub is None or sku is None or inventory is None:
        raise ShipmentCreationError(f"No stocked inventory item for {body.hub_id}:{body.sku_id}")

    supplier = await session.get(Supplier, body.supplier_id) if body.supplier_id else None
    if body.supplier_id and supplier is None:
        raise ShipmentCreationError(f"Supplier {body.supplier_id} not found")
    if supplier is None:
        supplier = (await session.execute(select(Supplier).order_by(Supplier.id))).scalars().first()
    if supplier is None:
        raise ShipmentCreationError("No supplier is configured")

    supplier_status = await session.get(SupplierStatus, supplier.id)
    origin_lat = supplier_status.lat if supplier_status is not None else hub.lat
    origin_lng = supplier_status.lng if supplier_status is not None else hub.lng

    # SELECTs must not keep a Postgres transaction open during the network wait.
    await session.commit()
    planned = await _route_metrics(
        (origin_lat, origin_lng),
        (body.destination_lat, body.destination_lng),
        settings,
    )
    async with shipment_allocation_lock(settings):
        existing_ids = (await session.execute(select(Shipment.id))).scalars().all()
        shipment_id = f"SHP-{next_shipment_number(existing_ids, 301)}"
        now = utc_now()
        due_at = now + timedelta(minutes=body.promised_in_minutes)
        eta = now + max(timedelta(minutes=2), timedelta(seconds=planned.duration_seconds))
        status = "at_risk" if eta > due_at else "on_time"

        # Flush in foreign-key dependency order for both SQLite and Postgres.
        order_id = f"ORD-LIVE-{uuid.uuid4().hex[:10].upper()}"
        session.add(
            Order(
                id=order_id,
                customer=body.customer,
                product=body.product or sku.name,
                quantity=body.quantity,
                value=round(body.quantity * sku.unit_cost, 2),
            )
        )
        session.add(
            Shipment(
                id=shipment_id,
                order_id=order_id,
                supplier_id=supplier.id,
                origin=supplier.location,
                destination=body.destination,
                route=[[lat, lng] for lat, lng in planned.points],
                status=status,
                last_lat=origin_lat,
                last_lng=origin_lng,
                eta=eta,
                last_event_at=now,
            )
        )
        session.add(Promise(id=f"PRM-LIVE-{uuid.uuid4().hex[:10].upper()}", order_id=order_id, due_at=due_at, status=status))
        await session.flush()
        await save_route_plan(session, shipment_id, planned)
        session.add(
            ShipmentInventoryLink(
                shipment_id=shipment_id,
                hub_id=hub.id,
                sku_id=sku.id,
                shipment_kind="customer_delivery",
                quantity=float(body.quantity),
            )
        )
        session.add(
            Event(
                event_id=str(uuid.uuid4()),
                shipment_id=shipment_id,
                type="dispatched",
                payload={
                    "lat": origin_lat,
                    "lng": origin_lng,
                    "eta": eta.isoformat(),
                    "source": "operator",
                    "message": "Shipment created by control-room operator",
                    "route_provider": planned.provider,
                    "route_distance_km": round(planned.distance_km, 3),
                    "route_duration_seconds": round(planned.duration_seconds, 1),
                    "live_traffic": False,
                },
                occurred_at=now,
                received_at=now,
            )
        )
        await session.commit()
    summary = await _summary(session, shipment_id)
    if ws_manager is not None and ws_manager.active_count > 0:
        from app.services.ingestion import list_shipments_dashboard

        # Stock is unchanged by an order, so avoid rebuilding every forecast
        # before the driver link can be shown.
        dashboard = await list_shipments_dashboard(session)
        await ws_manager.broadcast_json({
            "type": "shipment_updated",
            "simulated": True,
            "shipment": summary.model_dump(mode="json"),
            "kpis": dashboard.kpis.model_dump(mode="json"),
        })
    return summary


async def connect_phone(
    session: AsyncSession,
    shipment_id: str,
    body: PhoneTelemetryRequest,
    settings: Settings,
    ws_manager: ConnectionManager | None = None,
) -> LiveTrackingResponse:
    shipment = await session.get(Shipment, shipment_id)
    if shipment is None:
        raise LiveTrackingError(f"Shipment {shipment_id} not found")
    if shipment.status == "delivered":
        raise LiveTrackingError(f"Shipment {shipment_id} is already delivered")

    now = utc_now()
    live = await get_live_tracking(session, shipment_id)
    if live is None:
        destination = shipment.route[-1] if shipment.route else [body.lat, body.lng]
        live = LiveTracking(
            shipment_id=shipment_id,
            destination_lat=float(destination[0]),
            destination_lng=float(destination[1]),
            origin_lat=body.lat,
            origin_lng=body.lng,
            device_label=body.device_label,
            accuracy_m=body.accuracy,
            started_at=now,
            last_ping_at=now,
            last_lat=body.lat,
            last_lng=body.lng,
            last_movement_at=now,
        )
        session.add(live)
    else:
        live.device_label = body.device_label
        live.accuracy_m = body.accuracy

    # Reuse a restock's road endpoint rather than its snapped pre-routing coordinate.
    route_plan = await session.get(ShipmentRoutePlan, shipment_id)
    if route_plan is not None and route_plan.provider == "osrm_road_estimate" and shipment.route:
        destination = shipment.route[-1]
        live.destination_lat = float(destination[0])
        live.destination_lng = float(destination[1])

    # Release database connections before the external route-planning wait.
    await session.commit()
    # Plan from the phone's actual position without changing the promised time.
    planned = await _route_metrics(
        (body.lat, body.lng),
        (live.destination_lat, live.destination_lng),
        settings,
    )
    if planned.provider == "osrm_road_estimate" or route_plan is None or route_plan.provider != "osrm_road_estimate":
        shipment.route = [[lat, lng] for lat, lng in planned.points]
        await save_route_plan(session, shipment_id, planned)
    else:
        # Keep a verified road if both providers are briefly unavailable;
        # reconnecting must not downgrade it to a straight line.
        planned = PlannedRoute(
            points=[(float(point[0]), float(point[1])) for point in shipment.route],
            distance_km=route_plan.distance_km,
            duration_seconds=route_plan.duration_seconds,
            provider=route_plan.provider,
        )
    session.add(
        Event(
            event_id=str(uuid.uuid4()),
            shipment_id=shipment_id,
            type="driver_connected",
            payload={
                "source": "phone",
                "device_label": body.device_label,
                "lat": body.lat,
                "lng": body.lng,
                "accuracy_m": body.accuracy,
                "client_time": body.client_time.isoformat() if body.client_time else None,
                "route_provider": planned.provider,
                "route_distance_km": round(planned.distance_km, 3),
                "route_duration_seconds": round(planned.duration_seconds, 1),
                "live_traffic": False,
            },
            occurred_at=now,
            received_at=now,
        )
    )
    await session.flush()
    result = await send_phone_ping(session, shipment_id, body, settings, ws_manager=ws_manager)
    await _broadcast_phone_update(ws_manager, session, shipment_id)
    return result


async def send_phone_ping(
    session: AsyncSession,
    shipment_id: str,
    body: PhoneTelemetryRequest,
    settings: Settings,
    ws_manager: ConnectionManager | None = None,
    simulator: object | None = None,
) -> LiveTrackingResponse:
    live = await get_live_tracking(session, shipment_id)
    if live is None:
        raise LiveTrackingError(f"Shipment {shipment_id} has no connected phone")
    shipment = await session.get(Shipment, shipment_id)
    if shipment is None:
        raise LiveTrackingError(f"Shipment {shipment_id} not found")

    planned = await _route_summary(session, shipment, settings)
    direct_remaining_km = distance_km(
        (body.lat, body.lng), (live.destination_lat, live.destination_lng)
    )
    position = (body.lat, body.lng)
    if planned.provider == "osrm_road_estimate":
        route_progress = project_route_progress(position, planned.points, planned.distance_km)
        off_route_m = route_progress.off_route_m
        is_off_route = off_route_m > max(150.0, (body.accuracy or 0.0) * 2)
        if is_off_route:
            # Do not present an off-route phone as following a road it is not on.
            remaining_km = direct_remaining_km
            original_km = max(
                0.05,
                distance_km(
                    (live.origin_lat, live.origin_lng),
                    (live.destination_lat, live.destination_lng),
                ),
            )
            progress_pct = max(0.0, min(100.0, (1.0 - remaining_km / original_km) * 100.0))
            eta_method = "straight_line_off_route"
            travel_seconds = remaining_km / max(1.0, settings.live_default_speed_kmh) * 3600.0
        else:
            remaining_km = route_progress.remaining_km
            progress_pct = route_progress.progress_pct
            eta_method = "osrm_road_estimate"
            travel_seconds = planned.duration_seconds * remaining_km / max(0.001, planned.distance_km)
    else:
        remaining_km = direct_remaining_km
        original_km = max(0.05, planned.distance_km)
        progress_pct = max(0.0, min(100.0, (1.0 - remaining_km / original_km) * 100.0))
        off_route_m = 0.0
        is_off_route = False
        eta_method = "straight_line_fallback"
        travel_seconds = remaining_km / max(1.0, settings.live_default_speed_kmh) * 3600.0

    now = utc_now()
    last_ping_at = ensure_utc(live.last_ping_at) or now
    last_movement_at = ensure_utc(live.last_movement_at) or now
    moved_km = distance_km(position, (live.last_lat, live.last_lng))
    # Ignore sub-20m GPS jitter and inaccurate indoor fixes. A stationary phone
    # loses one ETA minute for every real minute stopped.
    if body.accuracy is not None and body.accuracy > 100:
        stopped_seconds = max(0.0, (now - last_movement_at).total_seconds())
        moved_km = 0.0
    elif moved_km >= 0.02:
        live.last_movement_at = now
        stopped_seconds = 0.0
    else:
        stopped_seconds = max(0.0, (now - last_movement_at).total_seconds())
    ping_interval_seconds = max(0.0, (now - last_ping_at).total_seconds())
    eta = now + timedelta(seconds=travel_seconds + stopped_seconds + ping_interval_seconds)
    event = EventIn(
        event_id=uuid.uuid4(),
        shipment_id=shipment_id,
        type="gps_ping",
        payload={
            "lat": body.lat,
            "lng": body.lng,
            "eta": eta.isoformat(),
            "source": "phone",
            "device_label": body.device_label,
            "accuracy_m": body.accuracy,
            "remaining_km": round(remaining_km, 3),
            "eta_method": eta_method,
            "off_route_m": round(off_route_m, 1),
            "is_off_route": is_off_route,
            "assumed_speed_kmh": settings.live_default_speed_kmh,
            "live_traffic": False,
            "stopped_seconds": round(stopped_seconds, 1),
            "progress_pct": round(progress_pct, 1),
            "client_time": body.client_time.isoformat() if body.client_time else None,
        },
        # Server time is authoritative so phone clock skew cannot reorder events.
        occurred_at=now,
    )
    result = await ingest_event(
        session,
        event,
        ws_manager=ws_manager,
        settings=settings,
        simulator=simulator,
    )
    await session.refresh(live)
    live.device_label = body.device_label
    live.accuracy_m = body.accuracy
    live.last_ping_at = now
    if moved_km > 0.0:
        live.last_lat = body.lat
        live.last_lng = body.lng
    await session.commit()
    return LiveTrackingResponse(
        shipment=await _summary(session, shipment_id),
        ingest_status=result.status,
        remaining_km=round(remaining_km, 3),
    )


async def deliver_phone_shipment(
    session: AsyncSession,
    shipment_id: str,
    body: PhoneTelemetryRequest,
    settings: Settings,
    ws_manager: ConnectionManager | None = None,
    simulator: object | None = None,
) -> LiveTrackingResponse:
    live = await get_live_tracking(session, shipment_id)
    if live is None:
        raise LiveTrackingError(f"Shipment {shipment_id} has no connected phone")
    now = utc_now()
    result = await ingest_event(
        session,
        EventIn(
            event_id=uuid.uuid4(),
            shipment_id=shipment_id,
            type="delivered",
            payload={
                "lat": body.lat,
                "lng": body.lng,
                "delivered": True,
                "source": "phone",
                "device_label": body.device_label,
                "accuracy_m": body.accuracy,
                "client_time": body.client_time.isoformat() if body.client_time else None,
            },
            occurred_at=now,
        ),
        ws_manager=ws_manager,
        settings=settings,
        simulator=simulator,
    )
    live.last_ping_at = now
    live.accuracy_m = body.accuracy
    await session.commit()
    return LiveTrackingResponse(shipment=await _summary(session, shipment_id), ingest_status=result.status, remaining_km=0.0)


async def release_phone(
    session: AsyncSession,
    shipment_id: str,
    settings: Settings,
    ws_manager: ConnectionManager | None = None,
    simulator: object | None = None,
) -> ShipmentSummary:
    shipment = await session.get(Shipment, shipment_id)
    if shipment is None:
        raise LiveTrackingError(f"Shipment {shipment_id} not found")
    live = await get_live_tracking(session, shipment_id)
    if live is None:
        raise LiveTrackingError(f"Shipment {shipment_id} has no connected phone")
    if shipment.status == "delivered":
        raise LiveTrackingError(f"Shipment {shipment_id} is already delivered")
    now = utc_now()
    session.add(
        Event(
            event_id=str(uuid.uuid4()),
            shipment_id=shipment_id,
            type="driver_released",
            payload={"source": "operator", "message": "Phone released; demo simulation resumed"},
            occurred_at=now,
            received_at=now,
        )
    )
    await session.execute(delete(LiveTracking).where(LiveTracking.shipment_id == shipment_id))
    if simulator is not None and hasattr(simulator, "release_shipment"):
        simulator.release_shipment(shipment_id)  # type: ignore[attr-defined]
    await session.commit()
    summary = await _summary(session, shipment_id)
    await _broadcast_phone_update(ws_manager, session, shipment_id)
    return summary
