from datetime import datetime, timedelta
import math
from typing import Any
import uuid

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, selectinload

from app.models.schemas import (
    DashboardKPIs,
    DashboardResponse,
    EventIn,
    EventIngestResult,
    EventOut,
    ShipmentDetailResponse,
    ShipmentSummary,
)
from app.models.tables import Event, Order, Promise, Shipment, ensure_utc, utc_now
from app.ws.manager import ConnectionManager


class ShipmentNotFoundError(Exception):
    pass


class InvalidEventPayloadError(Exception):
    pass


def _shipment_base_query():
    return select(Shipment).options(
        joinedload(Shipment.supplier),
        joinedload(Shipment.order).joinedload(Order.promise),
    )


def _to_shipment_summary(shipment: Shipment) -> ShipmentSummary:
    order = shipment.order
    promise = order.promise
    assert promise is not None
    return ShipmentSummary(
        id=shipment.id,
        order_id=shipment.order_id,
        supplier_id=shipment.supplier_id,
        supplier_name=shipment.supplier.name,
        customer=order.customer,
        product=order.product,
        quantity=order.quantity,
        value=order.value,
        origin=shipment.origin,
        destination=shipment.destination,
        route=shipment.route,
        status=shipment.status,
        promise_status=promise.status,
        due_at=ensure_utc(promise.due_at),  # type: ignore[arg-type]
        eta=ensure_utc(shipment.eta),  # type: ignore[arg-type]
        last_lat=shipment.last_lat,
        last_lng=shipment.last_lng,
        last_event_at=ensure_utc(shipment.last_event_at),
    )


def compute_kpis(shipments: list[ShipmentSummary]) -> DashboardKPIs:
    total = len(shipments)
    on_time = sum(1 for s in shipments if s.status == "on_time")
    at_risk = sum(1 for s in shipments if s.status == "at_risk")
    silent = sum(1 for s in shipments if s.status == "silent")
    delivered = sum(1 for s in shipments if s.status == "delivered")
    pct = round(((on_time + delivered) / total) * 100.0, 1) if total > 0 else 0.0
    return DashboardKPIs(
        total_promises=total,
        on_time=on_time,
        at_risk=at_risk,
        silent=silent,
        delivered=delivered,
        promises_on_track_pct=pct,
    )


async def ensure_shipment_exists(session: AsyncSession, shipment_id: str) -> str:
    status = (
        await session.execute(select(Shipment.status).where(Shipment.id == shipment_id))
    ).scalar_one_or_none()
    if status is None:
        raise ShipmentNotFoundError(shipment_id)
    return status


async def list_shipments_dashboard(session: AsyncSession) -> DashboardResponse:
    stmt = _shipment_base_query().order_by(Shipment.id)
    result = await session.execute(stmt)
    shipments = [_to_shipment_summary(s) for s in result.scalars().all()]
    return DashboardResponse(
        simulated=True,
        kpis=compute_kpis(shipments),
        shipments=shipments,
    )


async def build_state_sync_message(session: AsyncSession) -> dict[str, Any]:
    dashboard = await list_shipments_dashboard(session)
    return {
        "type": "state_sync",
        "simulated": True,
        "dashboard": dashboard.model_dump(mode="json"),
    }


async def get_shipment_detail(session: AsyncSession, shipment_id: str) -> ShipmentDetailResponse:
    stmt = (
        _shipment_base_query()
        .where(Shipment.id == shipment_id)
        .options(selectinload(Shipment.events))
    )
    shipment = (await session.execute(stmt)).scalar_one_or_none()
    if shipment is None:
        raise ShipmentNotFoundError(shipment_id)

    events = [
        EventOut(
            event_id=str(ev.event_id),
            shipment_id=ev.shipment_id,
            type=ev.type,
            payload=ev.payload,
            occurred_at=ensure_utc(ev.occurred_at),  # type: ignore[arg-type]
            received_at=ensure_utc(ev.received_at),  # type: ignore[arg-type]
        )
        for ev in shipment.events
    ]
    return ShipmentDetailResponse(
        simulated=True,
        shipment=_to_shipment_summary(shipment),
        events=events,
    )


def _parse_eta(raw_eta: object) -> datetime:
    if not isinstance(raw_eta, str):
        raise InvalidEventPayloadError("payload.eta must be an ISO-8601 timestamp string")
    try:
        parsed = datetime.fromisoformat(raw_eta.replace("Z", "+00:00"))
    except ValueError as exc:
        raise InvalidEventPayloadError(f"Invalid payload.eta timestamp: {raw_eta}") from exc
    utc_parsed = ensure_utc(parsed)
    if utc_parsed is None:
        raise InvalidEventPayloadError("payload.eta cannot be empty")
    return utc_parsed


def _parse_coord(value: object, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise InvalidEventPayloadError(f"payload.{name} must be numeric")
    try:
        parsed = float(value)
    except ValueError as exc:
        raise InvalidEventPayloadError(f"Invalid payload.{name}: {value}") from exc
    if not math.isfinite(parsed):
        raise InvalidEventPayloadError(f"payload.{name} must be a finite number")
    return parsed


async def ingest_event(
    session: AsyncSession,
    event_in: EventIn,
    ws_manager: ConnectionManager | None = None,
) -> EventIngestResult:
    event_id_str = str(event_in.event_id)

    existing = (
        await session.execute(select(Event).where(Event.event_id == event_id_str))
    ).scalar_one_or_none()
    if existing is not None:
        return EventIngestResult(
            status="duplicate",
            applied=False,
            shipment_id=event_in.shipment_id,
        )

    stmt = _shipment_base_query().where(Shipment.id == event_in.shipment_id)
    shipment = (await session.execute(stmt)).scalar_one_or_none()
    if shipment is None:
        raise ShipmentNotFoundError(event_in.shipment_id)

    payload = event_in.payload
    parsed_lat: float | None = None
    parsed_lng: float | None = None
    parsed_eta: datetime | None = None
    if "lat" in payload or "lng" in payload:
        if "lat" not in payload or "lng" not in payload:
            raise InvalidEventPayloadError("Both payload.lat and payload.lng must be provided together")
        parsed_lat = _parse_coord(payload["lat"], "lat")
        parsed_lng = _parse_coord(payload["lng"], "lng")
    if "eta" in payload:
        parsed_eta = _parse_eta(payload["eta"])

    occurred_at = ensure_utc(event_in.occurred_at)
    assert occurred_at is not None
    last_event_at = ensure_utc(shipment.last_event_at)
    is_out_of_order = last_event_at is not None and occurred_at < last_event_at

    event_row = Event(
        event_id=event_id_str,
        shipment_id=shipment.id,
        type=event_in.type,
        payload=payload,
        occurred_at=occurred_at,
        received_at=utc_now(),
    )
    session.add(event_row)

    try:
        await session.flush()
    except IntegrityError:
        await session.rollback()
        return EventIngestResult(
            status="duplicate",
            applied=False,
            shipment_id=event_in.shipment_id,
        )

    if is_out_of_order:
        await session.commit()
        if ws_manager is not None:
            await ws_manager.broadcast_json(
                {
                    "type": "event_recorded",
                    "simulated": True,
                    "shipment_id": shipment.id,
                }
            )
        return EventIngestResult(
            status="out_of_order_ignored",
            applied=False,
            shipment_id=shipment.id,
            shipment_status=shipment.status,
        )

    promise = shipment.order.promise
    assert promise is not None

    if shipment.status == "delivered":
        await session.commit()
        if ws_manager is not None:
            await ws_manager.broadcast_json(
                {
                    "type": "event_recorded",
                    "simulated": True,
                    "shipment_id": shipment.id,
                }
            )
        return EventIngestResult(
            status="ignored_delivered",
            applied=False,
            shipment_id=shipment.id,
            shipment_status="delivered",
        )

    if parsed_lat is not None and parsed_lng is not None:
        shipment.last_lat = parsed_lat
        shipment.last_lng = parsed_lng
    if parsed_eta is not None:
        shipment.eta = parsed_eta

    shipment.last_event_at = occurred_at

    due_at = ensure_utc(promise.due_at)
    current_eta = ensure_utc(shipment.eta)
    assert due_at is not None and current_eta is not None

    if event_in.type == "delivered" or payload.get("delivered") is True:
        shipment.status = "delivered"
    elif current_eta > due_at:
        shipment.status = "at_risk"
    else:
        shipment.status = "on_time"
    promise.status = shipment.status

    await session.commit()

    if ws_manager is not None and ws_manager.active_count > 0:
        dashboard = await list_shipments_dashboard(session)
        updated_summary = next(s for s in dashboard.shipments if s.id == shipment.id)
        await ws_manager.broadcast_json(
            {
                "type": "shipment_updated",
                "simulated": True,
                "shipment": updated_summary.model_dump(mode="json"),
                "kpis": dashboard.kpis.model_dump(mode="json"),
            }
        )

    return EventIngestResult(
        status="accepted",
        applied=True,
        shipment_id=shipment.id,
        shipment_status=shipment.status,
    )


async def check_silent_shipments(
    session: AsyncSession,
    threshold_seconds: int,
    ws_manager: ConnectionManager | None = None,
    now: datetime | None = None,
) -> list[str]:
    current_time = ensure_utc(now) or utc_now()
    cutoff = current_time - timedelta(seconds=threshold_seconds)

    stmt = _shipment_base_query().where(Shipment.status.in_(["on_time", "at_risk"]))
    candidates = (await session.execute(stmt)).scalars().all()
    marked_ids: list[str] = []

    for shipment in candidates:
        last_at = ensure_utc(shipment.last_event_at)
        if last_at is not None and last_at < cutoff:
            shipment.status = "silent"
            if shipment.order.promise is not None:
                shipment.order.promise.status = "silent"
            session.add(
                Event(
                    event_id=str(uuid.uuid4()),
                    shipment_id=shipment.id,
                    type="silence_detected",
                    payload={"threshold_seconds": threshold_seconds},
                    occurred_at=current_time,
                    received_at=current_time,
                )
            )
            marked_ids.append(shipment.id)

    if marked_ids:
        await session.commit()
        if ws_manager is not None:
            await ws_manager.broadcast_json(await build_state_sync_message(session))

    return marked_ids
