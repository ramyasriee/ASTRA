from datetime import datetime, timedelta
import math
from typing import Any
import uuid

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, selectinload

from app.config import Settings, get_settings
from app.models.schemas import (
    DashboardKPIs,
    DashboardResponse,
    EventIn,
    EventIngestResult,
    EventOut,
    ShipmentDetailResponse,
    ShipmentSummary,
)
from app.models.tables import (
    Event,
    InventoryItem,
    LiveTracking,
    Order,
    Promise,
    RestockRecommendation,
    Shipment,
    ShipmentInventoryLink,
    ShipmentRoutePlan,
    ensure_utc,
    utc_now,
)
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


def _to_shipment_summary(
    shipment: Shipment,
    link: ShipmentInventoryLink | None = None,
    live: LiveTracking | None = None,
    route_plan: ShipmentRoutePlan | None = None,
) -> ShipmentSummary:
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
        shipment_kind=link.shipment_kind if link is not None else "customer_delivery",
        hub_id=link.hub_id if link is not None else None,
        sku_id=link.sku_id if link is not None else None,
        telemetry_source="phone" if live is not None else "simulated",
        device_label=live.device_label if live is not None else None,
        gps_accuracy_m=live.accuracy_m if live is not None else None,
        destination_lat=live.destination_lat if live is not None else (shipment.route[-1][0] if shipment.route else None),
        destination_lng=live.destination_lng if live is not None else (shipment.route[-1][1] if shipment.route else None),
        route_provider=route_plan.provider if route_plan is not None else "straight_line_fallback",
        route_distance_km=route_plan.distance_km if route_plan is not None else None,
        route_duration_seconds=route_plan.duration_seconds if route_plan is not None else None,
        route_calculated_at=ensure_utc(route_plan.calculated_at) if route_plan is not None else None,
    )


async def _load_links_by_shipment(
    session: AsyncSession,
    shipment_ids: list[str],
) -> dict[str, ShipmentInventoryLink]:
    if not shipment_ids:
        return {}
    links = (
        await session.execute(
            select(ShipmentInventoryLink).where(ShipmentInventoryLink.shipment_id.in_(shipment_ids))
        )
    ).scalars().all()
    return {link.shipment_id: link for link in links}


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


async def _dashboard_kpis(session: AsyncSession) -> DashboardKPIs:
    status_counts = (
        await session.execute(select(Shipment.status, func.count()).group_by(Shipment.status))
    ).all()
    counts = {status: count for status, count in status_counts}
    total = sum(counts.values())
    on_time = counts.get("on_time", 0)
    delivered = counts.get("delivered", 0)
    return DashboardKPIs(
        total_promises=total,
        on_time=on_time,
        at_risk=counts.get("at_risk", 0),
        silent=counts.get("silent", 0),
        delivered=delivered,
        promises_on_track_pct=round(((on_time + delivered) / total) * 100.0, 1) if total else 0.0,
    )


async def shipment_updated_message(session: AsyncSession, shipment_id: str) -> dict[str, Any]:
    """Lightweight WebSocket update for high-frequency telemetry writes."""
    summary = await get_shipment_summary(session, shipment_id)
    kpis = await _dashboard_kpis(session)
    return {
        "type": "shipment_updated",
        "simulated": True,
        "shipment": summary.model_dump(mode="json"),
        "kpis": kpis.model_dump(mode="json"),
    }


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
    rows = result.scalars().all()
    links_map = await _load_links_by_shipment(session, [s.id for s in rows])
    from app.services.live_tracking import live_tracking_map

    live_map = await live_tracking_map(session)
    route_plans = (
        await session.execute(select(ShipmentRoutePlan).where(ShipmentRoutePlan.shipment_id.in_([s.id for s in rows])))
    ).scalars().all() if rows else []
    plans_map = {plan.shipment_id: plan for plan in route_plans}
    shipments = [_to_shipment_summary(s, links_map.get(s.id), live_map.get(s.id), plans_map.get(s.id)) for s in rows]
    return DashboardResponse(
        simulated=True,
        kpis=compute_kpis(shipments),
        shipments=shipments,
    )


async def build_inventory_updated_message(
    session: AsyncSession,
    settings: Settings | None = None,
) -> dict[str, Any]:
    from app.services.restock_agent import build_inventory_dashboard

    inv_dashboard = await build_inventory_dashboard(session, settings or get_settings())
    return {
        "type": "inventory_updated",
        "simulated": True,
        "inventory": inv_dashboard.model_dump(mode="json"),
    }


async def build_state_sync_message(
    session: AsyncSession,
    settings: Settings | None = None,
) -> dict[str, Any]:
    from app.services.restock_agent import build_inventory_dashboard

    dashboard = await list_shipments_dashboard(session)
    inv_dashboard = await build_inventory_dashboard(session, settings or get_settings())
    return {
        "type": "state_sync",
        "simulated": True,
        "dashboard": dashboard.model_dump(mode="json"),
        "inventory": inv_dashboard.model_dump(mode="json"),
    }


async def get_shipment_summary(session: AsyncSession, shipment_id: str) -> ShipmentSummary:
    """Load one phone's current state without parsing every fleet route."""
    stmt = _shipment_base_query().where(Shipment.id == shipment_id)
    shipment = (await session.execute(stmt)).scalar_one_or_none()
    if shipment is None:
        raise ShipmentNotFoundError(shipment_id)
    links_map = await _load_links_by_shipment(session, [shipment_id])
    live = await session.get(LiveTracking, shipment_id)
    route_plan = await session.get(ShipmentRoutePlan, shipment_id)
    return _to_shipment_summary(shipment, links_map.get(shipment_id), live, route_plan)


async def get_shipment_detail(session: AsyncSession, shipment_id: str) -> ShipmentDetailResponse:
    stmt = (
        _shipment_base_query()
        .where(Shipment.id == shipment_id)
        .options(selectinload(Shipment.events))
    )
    shipment = (await session.execute(stmt)).scalar_one_or_none()
    if shipment is None:
        raise ShipmentNotFoundError(shipment_id)

    summary = await get_shipment_summary(session, shipment_id)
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
        shipment=summary,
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
    if name == "lat" and not (-90.0 <= parsed <= 90.0):
        raise InvalidEventPayloadError("payload.lat must be between -90 and 90")
    if name == "lng" and not (-180.0 <= parsed <= 180.0):
        raise InvalidEventPayloadError("payload.lng must be between -180 and 180")
    return parsed


async def ingest_event(
    session: AsyncSession,
    event_in: EventIn,
    ws_manager: ConnectionManager | None = None,
    settings: Settings | None = None,
    simulator: Any | None = None,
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

    prev_status = shipment.status
    if event_in.type == "delivered" or payload.get("delivered") is True:
        shipment.status = "delivered"
    elif current_eta > due_at:
        shipment.status = "at_risk"
    else:
        shipment.status = "on_time"
    promise.status = shipment.status

    inventory_trigger: str | None = None
    if shipment.status == "delivered" and prev_status != "delivered":
        link = (
            await session.execute(
                select(ShipmentInventoryLink).where(ShipmentInventoryLink.shipment_id == shipment.id)
            )
        ).scalar_one_or_none()
        if link is not None and not link.credited:
            inv_item = (
                await session.execute(
                    select(InventoryItem).where(
                        InventoryItem.hub_id == link.hub_id,
                        InventoryItem.sku_id == link.sku_id,
                    )
                )
            ).scalar_one_or_none()
            if inv_item is not None:
                inv_item.on_hand = round(float(inv_item.on_hand) + float(link.quantity), 1)
                inv_item.updated_at = utc_now()
            link.credited = True
            matched_recs = (
                await session.execute(
                    select(RestockRecommendation).where(
                        RestockRecommendation.dispatched_shipment_id == shipment.id
                    )
                )
            ).scalars().all()
            for rec in matched_recs:
                rec.status = "fulfilled"
                rec.resolved_at = utc_now()
            inventory_trigger = f"shipment_delivered:{shipment.id}"
    elif shipment.status != prev_status and (
        shipment.status in ("at_risk", "silent") or prev_status in ("at_risk", "silent")
    ):
        inventory_trigger = f"shipment_{shipment.status}:{shipment.id}"

    await session.commit()

    resolved_settings = settings or get_settings()
    auto_dispatched = 0
    if inventory_trigger is not None:
        from app.services.restock_agent import run_restock_agent

        run = await run_restock_agent(
            session=session,
            trigger=inventory_trigger,
            settings=resolved_settings,
            simulator=simulator,
            ws_manager=None,
        )
        auto_dispatched = run.auto_dispatched_count

    if ws_manager is not None and ws_manager.active_count > 0:
        if auto_dispatched > 0:
            await ws_manager.broadcast_json(await build_state_sync_message(session, resolved_settings))
        else:
            await ws_manager.broadcast_json(await shipment_updated_message(session, shipment.id))
            if inventory_trigger is not None:
                await ws_manager.broadcast_json(
                    await build_inventory_updated_message(session, resolved_settings)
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
    settings: Settings | None = None,
    simulator: Any | None = None,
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
        resolved_settings = settings or get_settings()
        from app.services.restock_agent import run_restock_agent

        await run_restock_agent(
            session=session,
            trigger=f"silence_detected:{len(marked_ids)}_shipments",
            settings=resolved_settings,
            simulator=simulator,
            ws_manager=None,
            now=current_time,
        )
        if ws_manager is not None:
            await ws_manager.broadcast_json(await build_state_sync_message(session, resolved_settings))

    return marked_ids
