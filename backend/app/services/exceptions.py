"""Live exception evidence with persistent, versioned operator decisions.

Only case observations and operator decisions are persisted here. Shipment state,
inventory, supplier availability, and restock recommendations remain untouched.
"""

import asyncio
from collections import defaultdict
from datetime import datetime
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.models.schemas import (
    ExceptionActivityOut,
    ExceptionCaseOut,
    ExceptionListResponse,
    ExceptionSummary,
    ExceptionUpdateRequest,
)
from app.models.tables import ExceptionActivity, ExceptionCase, ensure_utc, utc_now
from app.services.ingestion import list_shipments_dashboard
from app.services.restock_agent import build_inventory_dashboard

SEVERITY_ORDER = {"critical": 0, "high": 1, "medium": 2}
STATUS_ORDER = {"open": 0, "in_progress": 1, "resolved": 2}
_OBSERVATION_LOCKS: dict[int, asyncio.Lock] = defaultdict(asyncio.Lock)


class ExceptionNotFoundError(KeyError):
    pass


class ExceptionVersionConflictError(Exception):
    pass


def case_id(kind: str, subject_id: str) -> str:
    return f"EXC-{kind.upper()}-{subject_id}"


def _evidence_value(value: Any) -> Any:
    if isinstance(value, datetime):
        return (ensure_utc(value) or value).isoformat()
    if isinstance(value, list):
        return [_evidence_value(item) for item in value]
    if isinstance(value, dict):
        return {key: _evidence_value(item) for key, item in value.items()}
    return value


def _new_case(kind: str, subject_id: str, title: str, summary: str, evidence: dict[str, Any], severity: str, now: datetime) -> ExceptionCase:
    return ExceptionCase(
        id=case_id(kind, subject_id), kind=kind, subject_id=subject_id,
        title=title, summary=summary, evidence=_evidence_value(evidence),
        severity=severity, status="open", version=1, signal_active=True,
        first_seen_at=now, last_signal_at=now, updated_at=now,
    )


async def _active_cases(session: AsyncSession, settings: Settings) -> dict[str, ExceptionCase]:
    now = utc_now()
    dashboard = await list_shipments_dashboard(session)
    inventory = await build_inventory_dashboard(session, settings, now=now)
    active: dict[str, ExceptionCase] = {}

    for shipment in dashboard.shipments:
        if shipment.status not in ("at_risk", "silent"):
            continue
        silent = shipment.status == "silent"
        active[case_id("shipment", shipment.id)] = _new_case(
            "shipment", shipment.id,
            f"{shipment.customer}: location lost" if silent else f"{shipment.customer}: delivery at risk",
            (f"No location update has arrived for {shipment.id}. Check the driver connection before revising the promise."
             if silent else f"{shipment.id} may miss its promised arrival for {shipment.customer}."),
            {
                "Shipment": shipment.id, "Customer": shipment.customer,
                "Route": f"{shipment.origin} to {shipment.destination}",
                "Delivery status": "Location lost" if silent else "May arrive late",
                "Promised arrival": shipment.due_at, "Estimated arrival": shipment.eta,
                "Quantity": f"{shipment.quantity} units", "Supplier": shipment.supplier_name,
                "Telemetry": "Phone GPS" if shipment.telemetry_source == "phone" else "Demo simulation",
            }, "critical" if silent else "high", now,
        )

    for item in inventory.items:
        if item.forecast.risk_tier == "healthy":
            continue
        active[case_id("inventory", item.id)] = _new_case(
            "inventory", item.id, f"{item.hub_name}: {item.sku_name}",
            f"Forecast shows {item.forecast.stockout_probability:.0%} stockout risk with {item.forecast.runway_hours:.1f} hours of stock cover.",
            {
                "Warehouse": item.hub_name, "Product": item.sku_name,
                "Available stock": f"{item.available:.0f} {item.unit}",
                "Stock cover": f"{item.forecast.runway_hours:.1f} hours",
                "Stockout probability": f"{item.forecast.stockout_probability:.0%}",
                "Projected deficit": f"{item.forecast.projected_deficit_units:.0f} {item.unit}",
                "Inbound stock": f"{item.forecast.inbound_units:.0f} {item.unit}",
                "Risk drivers": item.forecast.risk_drivers,
            }, "critical" if item.forecast.risk_tier in ("stocked_out", "critical") else "medium", now,
        )

    for supplier in inventory.suppliers:
        if not supplier.outage_active:
            continue
        active[case_id("supplier", supplier.supplier_id)] = _new_case(
            "supplier", supplier.supplier_id, f"{supplier.name}: unavailable",
            f"Demo supplier outage affects sourcing while {supplier.active_shipments} active shipments remain on record.",
            {
                "Supplier": supplier.name, "Location": supplier.location,
                "Demo availability": "Unavailable", "Active shipments": supplier.active_shipments,
                "Delayed or silent shipments": supplier.delayed_shipments,
                "Dispatch reliability": f"{supplier.effective_reliability:.0%}",
            }, "high", now,
        )
    return active


def _activity_out(activity: ExceptionActivity) -> ExceptionActivityOut:
    return ExceptionActivityOut(
        id=activity.id, type=activity.type, note=activity.note, assignee=activity.assignee,
        from_status=activity.from_status, to_status=activity.to_status,
        created_at=ensure_utc(activity.created_at) or utc_now(),
    )


def _case_out(case: ExceptionCase) -> ExceptionCaseOut:
    return ExceptionCaseOut(
        id=case.id, kind=case.kind, subject_id=case.subject_id, title=case.title,
        summary=case.summary, evidence=case.evidence, severity=case.severity,
        status=case.status, assignee=case.assignee, version=case.version,
        signal_active=case.signal_active, first_seen_at=ensure_utc(case.first_seen_at) or utc_now(),
        last_signal_at=ensure_utc(case.last_signal_at) or utc_now(),
        signal_cleared_at=ensure_utc(case.signal_cleared_at), updated_at=ensure_utc(case.updated_at) or utc_now(),
        resolved_at=ensure_utc(case.resolved_at),
        shipment_id=case.subject_id if case.kind == "shipment" else None,
        hub_id=case.subject_id.split(":", 1)[0] if case.kind == "inventory" else None,
        sku_id=case.subject_id.split(":", 1)[1] if case.kind == "inventory" and ":" in case.subject_id else None,
        supplier_id=case.subject_id if case.kind == "supplier" else None,
        activities=[_activity_out(activity) for activity in case.activities],
    )


async def _saved_cases(session: AsyncSession) -> dict[str, ExceptionCase]:
    rows = (await session.execute(select(ExceptionCase))).scalars().all()
    return {case.id: case for case in rows}


async def _observe_cases(session: AsyncSession, settings: Settings) -> dict[str, ExceptionCase]:
    """Persist only signal observation transitions, never operational mutations."""
    now = utc_now()
    active = await _active_cases(session, settings)
    saved = await _saved_cases(session)
    for identifier, current in active.items():
        case = saved.get(identifier)
        if case is None:
            current.activities = []
            saved[identifier] = current
            session.add(current)
            continue
        evidence_changed = any(getattr(case, field) != getattr(current, field)
                               for field in ("title", "summary", "evidence", "severity"))
        signal_changed = not case.signal_active
        if evidence_changed:
            if signal_changed:
                case.first_seen_at = now
            case.updated_at = now
            case.title = current.title
            case.summary = current.summary
            case.evidence = current.evidence
            case.severity = current.severity
            case.last_signal_at = now
        if not case.signal_active:
            case.signal_cleared_at = None
        case.signal_active = True
    for identifier, case in saved.items():
        if identifier not in active and case.signal_active:
            case.signal_active = False
            case.signal_cleared_at = now
    await session.commit()
    return saved


async def _synchronized_observations(session: AsyncSession, settings: Settings) -> dict[str, ExceptionCase]:
    """Serialize observation writes in the intentionally single-process service."""
    bind = session.get_bind()
    async with _OBSERVATION_LOCKS[id(bind)]:
        return await _observe_cases(session, settings)


async def list_exceptions(
    session: AsyncSession,
    settings: Settings,
    include_resolved: bool = False,
    status: str | None = None,
    severity: str | None = None,
    kind: str | None = None,
) -> ExceptionListResponse:
    saved = await _synchronized_observations(session, settings)
    cases = [_case_out(case) for case in saved.values()]
    summary = ExceptionSummary(
        open=sum(case.status == "open" for case in cases),
        in_progress=sum(case.status == "in_progress" for case in cases),
        resolved=sum(case.status == "resolved" for case in cases),
        critical=sum(case.severity == "critical" and case.status != "resolved" and case.signal_active for case in cases),
    )
    filtered = [case for case in cases if (include_resolved or case.status != "resolved")
                and (status is None or case.status == status)
                and (severity is None or case.severity == severity)
                and (kind is None or case.kind == kind)]
    filtered.sort(key=lambda case: (case.signal_active is False, STATUS_ORDER[case.status], SEVERITY_ORDER[case.severity], case.title, case.id))
    return ExceptionListResponse(exceptions=filtered, summary=summary, generated_at=utc_now())


async def get_exception(session: AsyncSession, settings: Settings, exception_id: str) -> ExceptionCaseOut:
    saved = await _synchronized_observations(session, settings)
    case = saved.get(exception_id)
    if case is None:
        raise ExceptionNotFoundError(exception_id)
    return _case_out(case)


async def update_exception(
    session: AsyncSession, settings: Settings, exception_id: str, body: ExceptionUpdateRequest,
) -> ExceptionCaseOut:
    saved = await _synchronized_observations(session, settings)
    case = saved.get(exception_id)
    if case is None:
        raise ExceptionNotFoundError(exception_id)
    if case.version != body.expected_version:
        raise ExceptionVersionConflictError("This case changed while you were reviewing it. Refresh and try again.")
    if case.status == "resolved" and body.status in ("open", "in_progress") and not body.note:
        raise ValueError("A note is required when reopening a resolved case")
    if (body.status is None or case.status == body.status) and (body.assignee is None or case.assignee == body.assignee) and not body.note:
        raise ValueError("The case already has this status and assignee")

    now = utc_now()
    next_status = body.status or case.status
    next_assignee = body.assignee if body.assignee is not None else case.assignee
    previous_status = case.status
    resolved_at = case.resolved_at
    if previous_status != "resolved" and next_status == "resolved":
        resolved_at = now
    elif previous_status == "resolved" and next_status != "resolved":
        resolved_at = None
    activity_type = "note_added" if body.status is None else {
        "open": "reopened" if previous_status == "resolved" else "returned_to_queue",
        "in_progress": "work_started", "resolved": "resolved",
    }[body.status]

    # The version predicate is the compare-and-swap. A concurrent writer can
    # never overwrite a decision made after this request loaded its case.
    result = await session.execute(
        update(ExceptionCase)
        .where(ExceptionCase.id == exception_id, ExceptionCase.version == body.expected_version)
        .values(
            status=next_status, assignee=next_assignee,
            version=body.expected_version + 1, updated_at=now, resolved_at=resolved_at,
        )
    )
    if result.rowcount != 1:
        await session.rollback()
        raise ExceptionVersionConflictError("This case changed while you were reviewing it. Refresh and try again.")
    session.add(ExceptionActivity(
        case_id=exception_id, type=activity_type, note=body.note, assignee=next_assignee,
        from_status=previous_status, to_status=next_status, created_at=now,
    ))
    await session.commit()
    session.expire_all()
    return _case_out((await _saved_cases(session))[exception_id])
