"""Real phone telemetry and operator-created shipments.

This module deliberately reuses the existing event ingestion pipeline. A phone is
only a telemetry producer; promises, inventory, restocking, and WebSocket updates
remain owned by the CP1/CP2 services.
"""

from datetime import timedelta
import math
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
    Supplier,
    SupplierStatus,
    ensure_utc,
    utc_now,
)
from app.services.ingestion import ingest_event, list_shipments_dashboard
from app.ws.manager import ConnectionManager


class LiveTrackingError(Exception):
    """Base exception for live-driver actions."""


class ShipmentCreationError(Exception):
    """Invalid hub, SKU, supplier, or inventory selection."""


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance, used as a transparent ETA estimate (not road distance)."""
    radius_km = 6371.0088
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return radius_km * 2 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


async def live_tracking_map(session: AsyncSession) -> dict[str, LiveTracking]:
    rows = (await session.execute(select(LiveTracking))).scalars().all()
    return {row.shipment_id: row for row in rows}


async def get_live_tracking(session: AsyncSession, shipment_id: str) -> LiveTracking | None:
    return await session.get(LiveTracking, shipment_id)


async def _summary(session: AsyncSession, shipment_id: str) -> ShipmentSummary:
    dashboard = await list_shipments_dashboard(session)
    shipment = next((s for s in dashboard.shipments if s.id == shipment_id), None)
    if shipment is None:
        raise LiveTrackingError(f"Shipment {shipment_id} not found")
    return shipment


async def _broadcast_state(ws_manager: ConnectionManager | None, session: AsyncSession, settings: Settings) -> None:
    if ws_manager is None or ws_manager.active_count == 0:
        return
    from app.services.ingestion import build_state_sync_message

    await ws_manager.broadcast_json(await build_state_sync_message(session, settings))


async def create_shipment(
    session: AsyncSession,
    body: ShipmentCreateRequest,
    settings: Settings,
    ws_manager: ConnectionManager | None = None,
) -> ShipmentSummary:
    hub = await session.get(Hub, body.hub_id)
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

    existing_ids = (
        await session.execute(select(Shipment.id).where(Shipment.id.like("SHP-3%")))
    ).scalars().all()
    numbers = [int(value[4:]) for value in existing_ids if value[4:].isdigit()]
    shipment_id = f"SHP-{max(numbers, default=300) + 1}"
    now = utc_now()
    distance_km = haversine_km(origin_lat, origin_lng, body.destination_lat, body.destination_lng)
    travel = timedelta(hours=distance_km / max(1.0, settings.live_default_speed_kmh))
    due_at = now + timedelta(minutes=body.promised_in_minutes)
    eta = now + max(timedelta(minutes=2), travel)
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
            route=[[origin_lat, origin_lng], [body.destination_lat, body.destination_lng]],
            status=status,
            last_lat=origin_lat,
            last_lng=origin_lng,
            eta=eta,
            last_event_at=now,
        )
    )
    session.add(Promise(id=f"PRM-LIVE-{uuid.uuid4().hex[:10].upper()}", order_id=order_id, due_at=due_at, status=status))
    await session.flush()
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
            },
            occurred_at=now,
            received_at=now,
        )
    )
    await session.commit()
    summary = await _summary(session, shipment_id)
    await _broadcast_state(ws_manager, session, settings)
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

    # Re-route from the phone's actual position to the original destination.
    shipment.route = [[body.lat, body.lng], [live.destination_lat, live.destination_lng]]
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
            },
            occurred_at=now,
            received_at=now,
        )
    )
    await session.flush()
    return await send_phone_ping(session, shipment_id, body, settings, ws_manager=ws_manager)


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

    remaining_km = haversine_km(body.lat, body.lng, live.destination_lat, live.destination_lng)
    original_km = max(0.05, haversine_km(live.origin_lat, live.origin_lng, live.destination_lat, live.destination_lng))
    progress_pct = max(0.0, min(100.0, (1.0 - remaining_km / original_km) * 100.0))
    now = utc_now()
    last_ping_at = ensure_utc(live.last_ping_at) or now
    last_movement_at = ensure_utc(live.last_movement_at) or now
    moved_km = haversine_km(body.lat, body.lng, live.last_lat, live.last_lng)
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
    eta = now + timedelta(
        hours=remaining_km / max(1.0, settings.live_default_speed_kmh),
        seconds=stopped_seconds + ping_interval_seconds,
    )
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
            "eta_method": "straight_line_estimate",
            "assumed_speed_kmh": settings.live_default_speed_kmh,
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
    await _broadcast_state(ws_manager, session, settings)
    return summary
