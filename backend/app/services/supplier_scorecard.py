"""Transparent supplier delivery performance and operational reliability.

Historical outcomes are derived from existing shipment promises and append-only
 delivery events. This read-only analysis never changes supplier selection or the
live dispatch reliability heuristic used by Checkpoint 2 restocking.
"""

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.models.schemas import (
    SupplierDeliveryEvidenceOut,
    SupplierScorecardListResponse,
    SupplierScorecardOut,
)
from app.models.tables import Event, Order, Promise, Shipment, ShipmentInventoryLink, Supplier, ensure_utc


@dataclass
class SupplierEvidence:
    delivery_count: int = 0
    on_time_count: int = 0
    no_delay_count: int = 0
    delivered_quantity: float = 0.0
    lateness_minutes: list[float] = field(default_factory=list)
    lead_time_minutes: list[float] = field(default_factory=list)
    delay_incidents: int = 0
    silence_incidents: int = 0
    phone_deliveries: int = 0
    simulated_deliveries: int = 0
    unknown_telemetry_deliveries: int = 0
    recent: list[SupplierDeliveryEvidenceOut] = field(default_factory=list)


def _minutes(start: datetime, end: datetime) -> float:
    return (ensure_utc(end) - ensure_utc(start)).total_seconds() / 60.0  # type: ignore[operator]


def _telemetry_label(sources: set[str]) -> Literal["phone", "simulated", "mixed", "unknown"]:
    if not sources:
        return "unknown"
    if "phone" in sources and "simulated" in sources:
        return "mixed"
    return "phone" if "phone" in sources else "simulated"


def _score(evidence: SupplierEvidence) -> tuple[float | None, float | None, float | None]:
    if evidence.delivery_count == 0:
        return None, None, None
    on_time_rate = evidence.on_time_count / evidence.delivery_count
    no_delay_rate = evidence.no_delay_count / evidence.delivery_count
    score = round((0.8 * on_time_rate + 0.2 * no_delay_rate) * 100.0, 1)
    return score, round(on_time_rate * 100.0, 1), round(no_delay_rate * 100.0, 1)


def _insufficient_evidence() -> SupplierEvidence:
    return SupplierEvidence()


async def _supplier_shipments(session: AsyncSession) -> list[Shipment]:
    stmt = (
        select(Shipment)
        .options(joinedload(Shipment.order).joinedload(Order.promise))
        .outerjoin(ShipmentInventoryLink, ShipmentInventoryLink.shipment_id == Shipment.id)
        .where((ShipmentInventoryLink.shipment_kind.is_(None)) | (ShipmentInventoryLink.shipment_kind != "hub_transfer"))
        .order_by(Shipment.id)
    )
    return (await session.execute(stmt)).unique().scalars().all()


async def build_supplier_scorecards(session: AsyncSession, supplier_id: str | None = None) -> SupplierScorecardListResponse:
    suppliers = (await session.execute(select(Supplier).order_by(Supplier.id))).scalars().all()
    if supplier_id is not None:
        suppliers = [supplier for supplier in suppliers if supplier.id == supplier_id]
        if not suppliers:
            raise KeyError(supplier_id)
    selected_supplier_ids = {supplier.id for supplier in suppliers}
    shipments = [shipment for shipment in await _supplier_shipments(session) if shipment.supplier_id in selected_supplier_ids]
    events = (
        await session.execute(
            select(Event).where(Event.shipment_id.in_([shipment.id for shipment in shipments])).order_by(Event.occurred_at)
        )
    ).scalars().all() if shipments else []
    events_by_shipment: dict[str, list[Event]] = defaultdict(list)
    for event in events:
        events_by_shipment[event.shipment_id].append(event)
    evidence_by_supplier: dict[str, SupplierEvidence] = defaultdict(_insufficient_evidence)

    for shipment in shipments:
        evidence = evidence_by_supplier[shipment.supplier_id]
        history = events_by_shipment[shipment.id]
        delivered = [event for event in history if event.type == "delivered" or event.payload.get("delivered") is True]
        sources = {"phone" if event.payload.get("source") == "phone" else "simulated" for event in history if event.type == "gps_ping"}
        telemetry_source = _telemetry_label(sources)
        evidence.delay_incidents += sum(event.type == "eta_delayed" for event in history)
        evidence.silence_incidents += sum(event.type == "silence_detected" for event in history)
        if shipment.status != "delivered" or not delivered or shipment.order.promise is None:
            continue
        delivery_event = delivered[0]
        dispatched = next((event for event in history if event.type == "dispatched"), None)
        due_at = ensure_utc(shipment.order.promise.due_at)
        delivered_at = ensure_utc(delivery_event.occurred_at)
        if due_at is None or delivered_at is None:
            continue
        lateness = max(0.0, _minutes(due_at, delivered_at))
        is_on_time = lateness <= 1.0
        has_delay = any(event.type == "eta_delayed" for event in history)
        evidence.delivery_count += 1
        evidence.on_time_count += int(is_on_time)
        evidence.no_delay_count += int(not has_delay)
        evidence.delivered_quantity += float(shipment.order.quantity)
        evidence.lateness_minutes.append(lateness)
        if dispatched is not None:
            evidence.lead_time_minutes.append(max(0.0, _minutes(dispatched.occurred_at, delivered_at)))
        evidence.phone_deliveries += int(telemetry_source in ("phone", "mixed"))
        evidence.simulated_deliveries += int(telemetry_source in ("simulated", "mixed"))
        evidence.unknown_telemetry_deliveries += int(telemetry_source == "unknown")
        evidence.recent.append(SupplierDeliveryEvidenceOut(
            shipment_id=shipment.id,
            destination=shipment.destination,
            product=shipment.order.product,
            quantity=shipment.order.quantity,
            promised_at=due_at,
            delivered_at=delivered_at,
            on_time=is_on_time,
            lateness_minutes=round(lateness, 1),
            had_delay_incident=has_delay,
            silence_incidents=sum(event.type == "silence_detected" for event in history),
            telemetry_source=telemetry_source,
        ))

    # Reuse the existing current-risk query without confusing it with history.
    from app.services.restock_agent import compute_supplier_health
    current_by_id = {supplier.supplier_id: supplier for supplier in await compute_supplier_health(session)}
    cards: list[SupplierScorecardOut] = []
    for supplier in suppliers:
        evidence = evidence_by_supplier[supplier.id]
        current = current_by_id[supplier.id]
        score, on_time_rate, no_delay_rate = _score(evidence)
        recent = sorted(evidence.recent, key=lambda delivery: delivery.delivered_at, reverse=True)[:8]
        cards.append(SupplierScorecardOut(
            supplier_id=supplier.id,
            name=supplier.name,
            location=supplier.location,
            score=score,
            on_time_delivery_pct=on_time_rate,
            deliveries_without_delay_pct=no_delay_rate,
            completed_deliveries=evidence.delivery_count,
            delivered_quantity=evidence.delivered_quantity,
            average_lateness_minutes=round(sum(evidence.lateness_minutes) / evidence.delivery_count, 1) if evidence.delivery_count else None,
            average_lead_time_minutes=round(sum(evidence.lead_time_minutes) / len(evidence.lead_time_minutes), 1) if evidence.lead_time_minutes else None,
            delay_incidents=evidence.delay_incidents,
            silence_incidents=evidence.silence_incidents,
            phone_deliveries=evidence.phone_deliveries,
            simulated_deliveries=evidence.simulated_deliveries,
            unknown_telemetry_deliveries=evidence.unknown_telemetry_deliveries,
            active_shipments=current.active_shipments,
            current_delayed_shipments=current.delayed_shipments,
            outage_active=current.outage_active,
            current_dispatch_reliability=current.effective_reliability,
            recent_deliveries=recent,
            score_explanation=(
                "Observed demo score: 80% on-time delivery rate + 20% completed deliveries without a recorded delay incident. "
                "Based only on this app's history, not real-world supplier performance."
                if evidence.delivery_count else
                "No completed deliveries are recorded for this supplier yet. Current dispatch reliability is shown separately."
            ),
        ))
    cards.sort(key=lambda card: (card.score is None, -(card.score or 0), card.name))
    return SupplierScorecardListResponse(
        suppliers=cards,
        methodology="80% on-time delivery rate + 20% completed deliveries without a recorded delay incident. Current risk is separate.",
        includes_demo_data=True,
    )


async def build_supplier_scorecard(session: AsyncSession, supplier_id: str) -> SupplierScorecardOut:
    response = await build_supplier_scorecards(session, supplier_id)
    return response.suppliers[0]
