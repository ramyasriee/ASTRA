from datetime import datetime, timedelta
import math
from typing import Any
import uuid

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.models.schemas import (
    AgentRunOut,
    AgentStepOut,
    AutopilotConfigOut,
    HubOut,
    InventoryDashboardResponse,
    InventoryForecastOut,
    InventoryItemOut,
    InventoryKPIs,
    RestockRecommendationOut,
    SKUOut,
    SourcingOptionOut,
    SupplierHealthOut,
)
from app.models.tables import (
    AgentControlState,
    AgentRun,
    Event,
    Hub,
    InventoryItem,
    Order,
    Promise,
    RestockRecommendation,
    SKU,
    Shipment,
    ShipmentInventoryLink,
    Supplier,
    SupplierStatus,
    ensure_utc,
    utc_now,
)
from app.services.llm_advisor import detect_configured_provider, enrich_recommendation_rationale
from app.services.hubs import active_hub_ids, deletable_custom_hub_ids, get_hub, hub_states
from app.services.predictor import compute_all_forecasts
from app.services.routing import next_shipment_number, plan_route, save_route_plan, shipment_allocation_lock
from app.ws.manager import ConnectionManager

RISK_RANK = {"stocked_out": 3, "critical": 2, "watch": 1, "healthy": 0}


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance in kilometers between two coordinates."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


async def get_or_create_control_state(session: AsyncSession, settings: Settings) -> AgentControlState:
    state = (
        await session.execute(select(AgentControlState).where(AgentControlState.id == "default"))
    ).scalar_one_or_none()
    if state is None:
        state = AgentControlState(
            id="default",
            autopilot_enabled=settings.autopilot_enabled,
            autopilot_max_cost=settings.autopilot_max_cost,
            autopilot_min_probability=settings.autopilot_min_probability,
            updated_at=utc_now(),
        )
        session.add(state)
        await session.flush()
    return state


async def compute_supplier_health(session: AsyncSession) -> list[SupplierHealthOut]:
    suppliers = (await session.execute(select(Supplier).order_by(Supplier.id))).scalars().all()
    statuses = {
        s.supplier_id: s for s in (await session.execute(select(SupplierStatus))).scalars().all()
    }
    active_shipments = (
        await session.execute(select(Shipment).where(Shipment.status != "delivered"))
    ).scalars().all()

    result: list[SupplierHealthOut] = []
    for sup in suppliers:
        st = statuses.get(sup.id)
        sup_ships = [s for s in active_shipments if s.supplier_id == sup.id]
        delayed_count = sum(1 for s in sup_ships if s.status == "at_risk")
        silent_count = sum(1 for s in sup_ships if s.status == "silent")
        outage = bool(st.outage_active) if st is not None else False
        base_rel = float(st.base_reliability) if st is not None else 0.95
        eff_rel = 0.0 if outage else max(0.25, round(base_rel - 0.14 * delayed_count - 0.24 * silent_count, 2))
        result.append(
            SupplierHealthOut(
                supplier_id=sup.id,
                name=sup.name,
                location=sup.location,
                lat=st.lat if st is not None else 12.9716,
                lng=st.lng if st is not None else 77.5946,
                outage_active=outage,
                effective_reliability=eff_rel,
                active_shipments=len(sup_ships),
                delayed_shipments=delayed_count + silent_count,
            )
        )
    return result


def _round_to_pack(qty: float, pack_size: int) -> int:
    packs = max(1, math.ceil(qty / max(1, pack_size)))
    return int(packs * max(1, pack_size))


def _evaluate_sourcing_options(
    target_hub: Hub,
    sku: SKU,
    recommended_qty: int,
    forecast: InventoryForecastOut,
    all_items: list[InventoryItem],
    hubs_by_id: dict[str, Hub],
    suppliers_health: list[SupplierHealthOut],
) -> list[SourcingOptionOut]:
    """Rank available supplier reorders and inter-hub lateral transfers."""
    options: list[SourcingOptionOut] = []
    is_urgent = forecast.stockout_probability >= 0.65 or forecast.runway_hours <= 12.0

    # 1. Supplier reorder candidates
    for sup in suppliers_health:
        if sup.outage_active:
            continue
        dist_km = _haversine_km(sup.lat, sup.lng, target_hub.lat, target_hub.lng)
        eta_minutes = max(32, min(140, int(round(28 + dist_km * 0.9))))
        freight_cost = round(180.0 + dist_km * 4.5, 2)
        est_cost = round(recommended_qty * sku.unit_cost + freight_cost, 2)
        # Utility score (higher is better): speed & reliability matter most when critical
        eta_score = max(0.0, 1.0 - eta_minutes / 160.0)
        cost_penalty = freight_cost / max(1.0, est_cost)
        speed_weight = 0.48 if is_urgent else 0.30
        rel_weight = 0.42
        cost_weight = 0.10 if is_urgent else 0.28
        score = round(
            speed_weight * eta_score + rel_weight * sup.effective_reliability + cost_weight * (1.0 - cost_penalty),
            3,
        )
        note = (
            f"{dist_km:.0f}km road haul, {int(sup.effective_reliability * 100)}% live reliability"
            if sup.delayed_shipments == 0
            else f"{dist_km:.0f}km haul, penalized ({sup.delayed_shipments} delayed/silent active)"
        )
        options.append(
            SourcingOptionOut(
                source_type="supplier",
                source_id=sup.supplier_id,
                source_name=sup.name,
                estimated_cost=est_cost,
                estimated_eta_minutes=eta_minutes,
                reliability_score=sup.effective_reliability,
                score=score,
                note=note,
            )
        )

    # 2. Inter-hub lateral transfer candidates (from surplus peer hubs)
    for peer_item in all_items:
        if peer_item.hub_id == target_hub.id or peer_item.sku_id != sku.id:
            continue
        peer_avail = max(0.0, float(peer_item.on_hand) - float(peer_item.reserved))
        surplus = peer_avail - float(peer_item.safety_stock) * 1.4
        if surplus < max(float(sku.pack_size), recommended_qty * 0.6):
            continue
        peer_hub = hubs_by_id[peer_item.hub_id]
        dist_km = _haversine_km(peer_hub.lat, peer_hub.lng, target_hub.lat, target_hub.lng)
        eta_minutes = max(25, min(95, int(round(20 + dist_km * 0.85))))
        # Internal transfer avoids new procurement margin; charges inter-branch logistics cost
        transfer_cost = round(recommended_qty * sku.unit_cost * 0.78 + 120.0 + dist_km * 3.8, 2)
        reliability = 0.96
        eta_score = max(0.0, 1.0 - eta_minutes / 160.0)
        score = round(
            (0.50 if is_urgent else 0.34) * eta_score + 0.40 * reliability + 0.16,
            3,
        )
        options.append(
            SourcingOptionOut(
                source_type="hub_transfer",
                source_id=peer_hub.id,
                source_name=f"{peer_hub.name} (Transfer)",
                estimated_cost=transfer_cost,
                estimated_eta_minutes=eta_minutes,
                reliability_score=reliability,
                score=score,
                note=f"Lateral hub transfer ({surplus:.0f} {sku.unit} surplus, {dist_km:.0f}km)",
            )
        )

    options.sort(key=lambda o: (-o.score, o.estimated_eta_minutes, o.estimated_cost))
    return options


async def _next_shipment_sequence(session: AsyncSession) -> int:
    ids = (await session.execute(select(Shipment.id))).scalars().all()
    return next_shipment_number(ids, 200)


async def _next_rec_sequence(session: AsyncSession) -> int:
    ids = (await session.execute(select(RestockRecommendation.id))).scalars().all()
    max_num = 1000
    for rid in ids:
        if rid.startswith("RST-"):
            try:
                max_num = max(max_num, int(rid.split("-", 1)[1]))
            except ValueError:
                pass
    return max_num + 1


async def dispatch_restock_order(
    session: AsyncSession,
    rec_id: str,
    override_qty: int | None = None,
    override_source_id: str | None = None,
    auto: bool = False,
    simulator: Any | None = None,
    ws_manager: ConnectionManager | None = None,
    settings: Settings | None = None,
) -> tuple[RestockRecommendation, Shipment]:
    """Convert a recommendation under the single-process shipment write lock."""
    resolved_settings = settings or get_settings()
    async with shipment_allocation_lock(resolved_settings):
        return await _dispatch_restock_order_locked(
            session=session, rec_id=rec_id, override_qty=override_qty,
            override_source_id=override_source_id, auto=auto, simulator=simulator,
            ws_manager=ws_manager, settings=resolved_settings,
        )


async def _dispatch_restock_order_locked(
    session: AsyncSession,
    rec_id: str,
    override_qty: int | None = None,
    override_source_id: str | None = None,
    auto: bool = False,
    simulator: Any | None = None,
    ws_manager: ConnectionManager | None = None,
    settings: Settings | None = None,
) -> tuple[RestockRecommendation, Shipment]:
    """Convert a restock recommendation into a live CP1 Order, Promise, Shipment, and InventoryLink."""
    rec = (
        await session.execute(select(RestockRecommendation).where(RestockRecommendation.id == rec_id))
    ).scalar_one_or_none()
    resolved_settings = settings or get_settings()
    if rec is None:
        raise KeyError(f"Recommendation {rec_id} not found")
    if rec.status in ("approved", "auto_dispatched", "fulfilled") and rec.dispatched_shipment_id:
        existing_shp = (
            await session.execute(select(Shipment).where(Shipment.id == rec.dispatched_shipment_id))
        ).scalar_one()
        return rec, existing_shp

    try:
        hub = await get_hub(session, rec.hub_id, require_active=True)
    except (HubNotFoundError, HubConflictError) as exc:
        raise ValueError(str(exc)) from exc
    sku = (await session.execute(select(SKU).where(SKU.id == rec.sku_id))).scalar_one()
    suppliers_health = await compute_supplier_health(session)
    hubs_by_id = {h.id: h for h in (await session.execute(select(Hub))).scalars().all()}

    qty = override_qty if override_qty is not None else rec.recommended_qty
    chosen_source_id = override_source_id or rec.source_id
    chosen_type = rec.source_type
    chosen_name = rec.source_name
    eta_minutes = rec.estimated_eta_minutes
    est_cost = rec.estimated_cost

    if chosen_source_id.startswith("HUB-"):
        chosen_type = "hub_transfer"
        source_hub = hubs_by_id.get(chosen_source_id)
        if source_hub is None:
            raise KeyError(f"Source hub {chosen_source_id} not found")
        await get_hub(session, source_hub.id, require_active=True)
        chosen_name = f"{source_hub.name} (Transfer)"
        start_lat, start_lng = source_hub.lat, source_hub.lng
        origin_label = source_hub.region
        dist_km = _haversine_km(start_lat, start_lng, hub.lat, hub.lng)
        eta_minutes = max(25, min(95, int(round(20 + dist_km * 0.85))))
        est_cost = round(qty * sku.unit_cost * 0.78 + 120.0 + dist_km * 3.8, 2)
        # Deduct stock from source hub cleanly
        src_item = (
            await session.execute(
                select(InventoryItem).where(
                    InventoryItem.hub_id == source_hub.id,
                    InventoryItem.sku_id == sku.id,
                )
            )
        ).scalar_one_or_none()
        if src_item is not None:
            src_item.on_hand = max(0.0, round(src_item.on_hand - qty, 1))
            src_item.updated_at = utc_now()
        # Use nearest non-outage supplier FK for Shipment.supplier_id compatibility
        active_sup = next((s for s in suppliers_health if not s.outage_active), suppliers_health[0])
        supplier_fk = active_sup.supplier_id
        source_hub_fk = source_hub.id
        shipment_kind = "hub_transfer"
    else:
        chosen_type = "supplier"
        sup = next((s for s in suppliers_health if s.supplier_id == chosen_source_id), None)
        if sup is None:
            raise KeyError(f"Source supplier {chosen_source_id} not found")
        chosen_name = sup.name
        start_lat, start_lng = sup.lat, sup.lng
        origin_label = sup.location
        dist_km = _haversine_km(start_lat, start_lng, hub.lat, hub.lng)
        eta_minutes = max(32, min(140, int(round(28 + dist_km * 0.9))))
        est_cost = round(qty * sku.unit_cost + 180.0 + dist_km * 4.5, 2)
        supplier_fk = sup.supplier_id
        source_hub_fk = None
        shipment_kind = "supplier_restock"

    seq = await _next_shipment_sequence(session)
    now = utc_now()
    shp_id = f"SHP-{seq}"
    # Random suffixes avoid colliding with legacy numeric order/promise IDs.
    # Preserve the familiar SHP-2xx identifier for the demo while keeping the
    # existing table and API shape unchanged.
    suffix = uuid.uuid4().hex[:10].upper()
    ord_id = f"ORD-RST-{seq}-{suffix}"
    prm_id = f"PRM-RST-{seq}-{suffix}"
    due_at = now + timedelta(minutes=eta_minutes + 30)
    eta = now + timedelta(minutes=eta_minutes)
    planned = await plan_route((start_lat, start_lng), (hub.lat, hub.lng), resolved_settings)
    route = [[lat, lng] for lat, lng in planned.points]

    session.add(
        Order(
            id=ord_id,
            customer=f"{hub.name} (Restock)",
            product=sku.name,
            quantity=qty,
            value=est_cost,
        )
    )
    # Flush in FK dependency order so Postgres enforces valid references
    # (SQLite does not enforce FKs by default, which hid this ordering bug).
    await session.flush()
    session.add(
        Promise(
            id=prm_id,
            order_id=ord_id,
            due_at=due_at,
            status="on_time",
        )
    )
    shipment = Shipment(
        id=shp_id,
        order_id=ord_id,
        supplier_id=supplier_fk,
        origin=origin_label,
        destination=hub.region,
        route=route,
        status="on_time",
        last_lat=route[0][0],
        last_lng=route[0][1],
        eta=eta,
        last_event_at=now,
    )
    session.add(shipment)
    await session.flush()
    await save_route_plan(session, shp_id, planned)
    session.add(
        Event(
            event_id=str(uuid.uuid4()),
            shipment_id=shp_id,
            type="dispatched",
            payload={
                "lat": route[0][0],
                "lng": route[0][1],
                "eta": eta.isoformat(),
                "source_type": chosen_type,
                "recommendation_id": rec.id,
                "autopilot": auto,
                "route_provider": planned.provider,
                "route_distance_km": round(planned.distance_km, 3),
                "route_duration_seconds": round(planned.duration_seconds, 1),
                "live_traffic": False,
            },
            occurred_at=now,
            received_at=now,
        )
    )
    session.add(
        ShipmentInventoryLink(
            shipment_id=shp_id,
            hub_id=hub.id,
            sku_id=sku.id,
            source_hub_id=source_hub_fk,
            shipment_kind=shipment_kind,
            quantity=float(qty),
            credited=False,
        )
    )

    rec.source_type = chosen_type
    rec.source_id = chosen_source_id
    rec.source_name = chosen_name
    rec.recommended_qty = qty
    rec.estimated_cost = est_cost
    rec.estimated_eta_minutes = eta_minutes
    rec.status = "auto_dispatched" if auto else "approved"
    rec.dispatched_shipment_id = shp_id
    rec.resolved_at = now

    await session.commit()

    if simulator is not None and hasattr(simulator, "register_replenishment"):
        simulator.register_replenishment(shp_id)

    if ws_manager is not None and ws_manager.active_count > 0:
        from app.services.ingestion import build_state_sync_message

        await ws_manager.broadcast_json(await build_state_sync_message(session))

    return rec, shipment


async def run_restock_agent(
    session: AsyncSession,
    trigger: str,
    settings: Settings,
    simulator: Any | None = None,
    ws_manager: ConnectionManager | None = None,
    now: datetime | None = None,
) -> AgentRun:
    """Execute Observe -> Predict -> Evaluate Network -> Plan -> Act agent loop."""
    ref_now = ensure_utc(now) or utc_now()
    control = await get_or_create_control_state(session, settings)
    forecasts = await compute_all_forecasts(session, horizon_hours=settings.forecast_horizon_hours, now=ref_now)
    active_ids = await active_hub_ids(session)
    items = (
        await session.execute(select(InventoryItem).order_by(InventoryItem.id))
    ).scalars().all()
    items = [item for item in items if item.hub_id in active_ids]
    hubs_by_id = {h.id: h for h in (await session.execute(select(Hub))).scalars().all()}
    skus_by_id = {s.id: s for s in (await session.execute(select(SKU))).scalars().all()}
    suppliers_health = await compute_supplier_health(session)

    existing_pending = (
        await session.execute(
            select(RestockRecommendation).where(RestockRecommendation.status == "pending")
        )
    ).scalars().all()
    for pending in existing_pending:
        if pending.hub_id not in active_ids:
            pending.status = "inactive_hub"
            pending.resolved_at = ref_now
    pending_by_key = {f"{r.hub_id}:{r.sku_id}": r for r in existing_pending if r.hub_id in active_ids}

    recent_dismissed_cutoff = ref_now - timedelta(minutes=10)
    recent_dismissed = (
        await session.execute(
            select(RestockRecommendation).where(
                RestockRecommendation.status == "dismissed",
                RestockRecommendation.resolved_at >= recent_dismissed_cutoff,
            )
        )
    ).scalars().all()
    dismissed_keys = {f"{r.hub_id}:{r.sku_id}" for r in recent_dismissed}

    # Check active replenishment shipments already inbound so we don't double-recommend
    active_replenishments = (
        await session.execute(
            select(ShipmentInventoryLink, Shipment)
            .join(Shipment, ShipmentInventoryLink.shipment_id == Shipment.id)
            .where(
                ShipmentInventoryLink.shipment_kind.in_(["supplier_restock", "hub_transfer"]),
                Shipment.status != "delivered",
            )
        )
    ).all()
    active_restock_keys = {f"{link.hub_id}:{link.sku_id}" for link, _ in active_replenishments}

    steps: list[dict[str, str]] = [
        {
            "phase": "Observe",
            "tool": "scan_inventory_and_telemetry",
            "detail": (
                f"Inspected {len(items)} active hub-SKU lanes across {len(active_ids)} hubs; "
                f"{sum(s.delayed_shipments for s in suppliers_health)} disrupted inbound shipments, "
                f"{sum(1 for s in suppliers_health if s.outage_active)} supplier outages."
            ),
        }
    ]

    at_risk_items = [
        (item, forecasts[item.id])
        for item in items
        if forecasts[item.id].risk_tier in ("stocked_out", "critical", "watch")
    ]
    steps.append(
        {
            "phase": "Predict",
            "tool": "holt_risk_weighted_forecaster",
            "detail": (
                f"Identified {len(at_risk_items)} at-risk lanes over {settings.forecast_horizon_hours}h horizon "
                f"({sum(1 for _, f in at_risk_items if f.risk_tier in ('critical', 'stocked_out'))} critical)."
            ),
        }
    )

    created_count = 0
    auto_count = 0
    llm_used_any = False
    to_auto_dispatch: list[str] = []
    next_rec_seq = await _next_rec_sequence(session)

    # Resolve pending recommendations that returned to healthy
    for key, pending_rec in list(pending_by_key.items()):
        fc = forecasts.get(key)
        if fc is not None and fc.risk_tier == "healthy":
            pending_rec.status = "resolved"
            pending_rec.resolved_at = ref_now

    for item, fc in sorted(at_risk_items, key=lambda pair: (-pair[1].stockout_probability, pair[1].runway_hours)):
        key = item.id
        if key in active_restock_keys:
            # Close stale pending recommendation if replenishment is already in transit
            if key in pending_by_key:
                pending_by_key[key].status = "approved"
                pending_by_key[key].resolved_at = ref_now
            continue
        if (
            key in dismissed_keys
            and key not in pending_by_key
            and fc.risk_tier == "watch"
            and trigger == "live_burn_sweep"
        ):
            continue

        hub = hubs_by_id[item.hub_id]
        sku = skus_by_id[item.sku_id]
        target_cover = fc.effective_daily_burn * 1.6
        raw_qty = max(sku.pack_size * 2, fc.projected_deficit_units + target_cover * 0.45)
        rec_qty = _round_to_pack(raw_qty, sku.pack_size)

        options = _evaluate_sourcing_options(
            target_hub=hub,
            sku=sku,
            recommended_qty=rec_qty,
            forecast=fc,
            all_items=items,
            hubs_by_id=hubs_by_id,
            suppliers_health=suppliers_health,
        )
        if not options:
            continue

        best = options[0]
        if best.source_type == "hub_transfer":
            peer_item = next(i for i in items if i.hub_id == best.source_id and i.sku_id == sku.id)
            peer_surplus = max(0.0, peer_item.on_hand - peer_item.reserved - peer_item.safety_stock * 1.4)
            rec_qty = max(sku.pack_size, min(rec_qty, int((peer_surplus // sku.pack_size) * sku.pack_size)))
            best.estimated_cost = round(rec_qty * sku.unit_cost * 0.78 + 150.0, 2)

        urgency = (
            "critical"
            if fc.risk_tier in ("stocked_out", "critical")
            else ("high" if fc.stockout_probability >= 0.48 else "medium")
        )
        driver_text = fc.risk_drivers[0] if fc.risk_drivers else f"runway {fc.runway_hours:.1f}h"
        fallback_rationale = (
            f"{hub.name} {sku.name} faces {int(fc.stockout_probability * 100)}% stockout risk "
            f"({driver_text}). Selected {best.source_name} ({best.source_type.replace('_', ' ')}, "
            f"ETA {best.estimated_eta_minutes}m, ${best.estimated_cost:,.0f}) for {rec_qty} {sku.unit}."
        )
        rationale, used_llm = await enrich_recommendation_rationale(
            settings=settings,
            context_summary=(
                f"Hub={hub.name}, SKU={sku.name}, prob={fc.stockout_probability:.0%}, runway={fc.runway_hours}h, "
                f"drivers={fc.risk_drivers}, chosen={best.source_name} ({best.source_type}), qty={rec_qty}, "
                f"eta={best.estimated_eta_minutes}m, cost=${best.estimated_cost:.0f}"
            ),
            fallback_rationale=fallback_rationale,
        )
        llm_used_any = llm_used_any or used_llm

        existing = pending_by_key.get(key)
        if existing is not None:
            existing.source_type = best.source_type
            existing.source_id = best.source_id
            existing.source_name = best.source_name
            existing.recommended_qty = rec_qty
            existing.estimated_cost = best.estimated_cost
            existing.estimated_eta_minutes = best.estimated_eta_minutes
            existing.confidence_score = best.score
            existing.stockout_probability = fc.stockout_probability
            existing.urgency = urgency
            existing.rationale = rationale
            existing.alternatives = [o.model_dump() for o in options[:3]]
            rec_id = existing.id
        else:
            rec_id = f"RST-{next_rec_seq}"
            next_rec_seq += 1
            session.add(
                RestockRecommendation(
                    id=rec_id,
                    hub_id=hub.id,
                    sku_id=sku.id,
                    source_type=best.source_type,
                    source_id=best.source_id,
                    source_name=best.source_name,
                    recommended_qty=rec_qty,
                    estimated_cost=best.estimated_cost,
                    estimated_eta_minutes=best.estimated_eta_minutes,
                    confidence_score=best.score,
                    stockout_probability=fc.stockout_probability,
                    urgency=urgency,
                    status="pending",
                    rationale=rationale,
                    alternatives=[o.model_dump() for o in options[:3]],
                    created_at=ref_now,
                )
            )
            created_count += 1

        if (
            control.autopilot_enabled
            and urgency == "critical"
            and fc.stockout_probability >= control.autopilot_min_probability
            and best.estimated_cost <= control.autopilot_max_cost
        ):
            to_auto_dispatch.append(rec_id)

    steps.append(
        {
            "phase": "Optimize",
            "tool": "score_suppliers_and_hub_transfers",
            "detail": (
                f"Evaluated {len(suppliers_health)} suppliers & lateral hub donors; "
                f"created {created_count} new recommendations."
            ),
        }
    )

    await session.flush()

    for rec_id in to_auto_dispatch:
        await dispatch_restock_order(
            session=session,
            rec_id=rec_id,
            auto=True,
            simulator=simulator,
            ws_manager=None,
            settings=settings,
        )
        auto_count += 1

    steps.append(
        {
            "phase": "Act",
            "tool": "autopilot_dispatcher" if control.autopilot_enabled else "human_approval_queue",
            "detail": (
                f"Autopilot auto-dispatched {auto_count} critical restock shipment(s)."
                if control.autopilot_enabled
                else "Queued recommendations for operator Approve & Dispatch review."
            ),
        }
    )

    summary = (
        f"Trigger '{trigger}': {len(at_risk_items)} at-risk lanes, "
        f"{created_count} recommendations created, {auto_count} auto-dispatched."
    )
    run = AgentRun(
        id=f"RUN-{uuid.uuid4().hex[:8].upper()}",
        trigger=trigger,
        summary=summary,
        llm_used=llm_used_any,
        steps=steps,
        recommendations_created=created_count,
        auto_dispatched_count=auto_count,
        created_at=ref_now,
    )
    session.add(run)
    await session.commit()

    if auto_count > 0 and ws_manager is not None and ws_manager.active_count > 0:
        from app.services.ingestion import build_state_sync_message

        await ws_manager.broadcast_json(await build_state_sync_message(session))

    return run


async def build_inventory_dashboard(
    session: AsyncSession,
    settings: Settings,
    now: datetime | None = None,
) -> InventoryDashboardResponse:
    """Assemble full CP2 inventory, forecast, recommendation, and agent telemetry snapshot."""
    ref_now = ensure_utc(now) or utc_now()
    control = await get_or_create_control_state(session, settings)
    forecasts = await compute_all_forecasts(session, horizon_hours=settings.forecast_horizon_hours, now=ref_now)

    hubs = (await session.execute(select(Hub).order_by(Hub.id))).scalars().all()
    states = await hub_states(session)
    active_ids = await active_hub_ids(session)
    deletable_ids = await deletable_custom_hub_ids(session)
    hubs_by_id = {h.id: h for h in hubs}
    skus = (await session.execute(select(SKU).order_by(SKU.id))).scalars().all()
    skus_by_id = {s.id: s for s in skus}
    items = (await session.execute(select(InventoryItem).order_by(InventoryItem.id))).scalars().all()
    items = [item for item in items if item.hub_id in active_ids]
    suppliers_health = await compute_supplier_health(session)

    item_outs: list[InventoryItemOut] = []
    hub_worst: dict[str, str] = {h.id: "healthy" for h in hubs}
    hub_at_risk_count: dict[str, int] = {h.id: 0 for h in hubs}
    hub_total_stock: dict[str, float] = {h.id: 0.0 for h in hubs}

    healthy_cnt = watch_cnt = critical_cnt = stocked_out_cnt = 0
    total_at_risk_value = 0.0

    for item in items:
        hub = hubs_by_id[item.hub_id]
        sku = skus_by_id[item.sku_id]
        fc = forecasts[item.id]
        avail = max(0.0, round(item.on_hand - item.reserved, 1))
        hub_total_stock[item.hub_id] += item.on_hand

        if fc.risk_tier == "healthy":
            healthy_cnt += 1
        elif fc.risk_tier == "watch":
            watch_cnt += 1
            hub_at_risk_count[item.hub_id] += 1
            total_at_risk_value += fc.projected_deficit_units * sku.unit_cost
        elif fc.risk_tier == "critical":
            critical_cnt += 1
            hub_at_risk_count[item.hub_id] += 1
            total_at_risk_value += fc.projected_deficit_units * sku.unit_cost
        else:
            stocked_out_cnt += 1
            hub_at_risk_count[item.hub_id] += 1
            total_at_risk_value += fc.projected_deficit_units * sku.unit_cost

        if RISK_RANK[fc.risk_tier] > RISK_RANK[hub_worst[item.hub_id]]:
            hub_worst[item.hub_id] = fc.risk_tier

        item_outs.append(
            InventoryItemOut(
                id=item.id,
                hub_id=item.hub_id,
                hub_name=hub.name,
                sku_id=item.sku_id,
                sku_name=sku.name,
                unit=sku.unit,
                unit_cost=sku.unit_cost,
                on_hand=round(item.on_hand, 1),
                reserved=round(item.reserved, 1),
                available=avail,
                safety_stock=item.safety_stock,
                reorder_point=item.reorder_point,
                daily_burn_baseline=item.daily_burn_baseline,
                demand_multiplier=item.demand_multiplier,
                updated_at=ensure_utc(item.updated_at) or ref_now,
                forecast=fc,
            )
        )

    item_outs.sort(key=lambda i: (-RISK_RANK[i.forecast.risk_tier], -i.forecast.stockout_probability, i.id))

    recs = (
        await session.execute(select(RestockRecommendation).order_by(RestockRecommendation.created_at.desc()))
    ).scalars().all()
    rec_outs = [
        RestockRecommendationOut(
            id=r.id,
            hub_id=r.hub_id,
            hub_name=hubs_by_id[r.hub_id].name,
            sku_id=r.sku_id,
            sku_name=skus_by_id[r.sku_id].name,
            source_type=r.source_type,
            source_id=r.source_id,
            source_name=r.source_name,
            recommended_qty=r.recommended_qty,
            estimated_cost=r.estimated_cost,
            estimated_eta_minutes=r.estimated_eta_minutes,
            confidence_score=r.confidence_score,
            stockout_probability=r.stockout_probability,
            urgency=r.urgency,
            status=r.status,
            rationale=r.rationale,
            alternatives=[SourcingOptionOut(**alt) for alt in (r.alternatives or [])],
            dispatched_shipment_id=r.dispatched_shipment_id,
            created_at=ensure_utc(r.created_at) or ref_now,
            resolved_at=ensure_utc(r.resolved_at),
        )
        for r in recs
    ]

    runs = (
        await session.execute(select(AgentRun).order_by(AgentRun.created_at.desc()).limit(10))
    ).scalars().all()
    run_outs = [
        AgentRunOut(
            id=run.id,
            trigger=run.trigger,
            summary=run.summary,
            llm_used=run.llm_used,
            steps=[AgentStepOut(**step) for step in (run.steps or [])],
            recommendations_created=run.recommendations_created,
            auto_dispatched_count=run.auto_dispatched_count,
            created_at=ensure_utc(run.created_at) or ref_now,
        )
        for run in runs
    ]

    pending_count = sum(1 for r in rec_outs if r.status == "pending")
    auto_count = sum(1 for r in rec_outs if r.status == "auto_dispatched")

    return InventoryDashboardResponse(
        simulated=True,
        kpis=InventoryKPIs(
            total_skus_tracked=len(item_outs),
            healthy_count=healthy_cnt,
            watch_count=watch_cnt,
            critical_count=critical_cnt,
            stocked_out_count=stocked_out_cnt,
            pending_restocks=pending_count,
            auto_dispatched_count=auto_count,
            total_at_risk_value=round(total_at_risk_value, 2),
        ),
        hubs=[
            HubOut(
                id=h.id,
                name=h.name,
                region=h.region,
                lat=h.lat,
                lng=h.lng,
                worst_risk_tier=hub_worst[h.id],
                at_risk_skus=hub_at_risk_count[h.id],
                total_on_hand=round(hub_total_stock[h.id], 1),
                active=h.id in active_ids,
                custom=states[h.id].custom if h.id in states else False,
                can_delete=h.id in deletable_ids,
            )
            for h in hubs
        ],
        skus=[
            SKUOut(
                id=s.id,
                name=s.name,
                category=s.category,
                unit=s.unit,
                unit_cost=s.unit_cost,
                pack_size=s.pack_size,
                lead_time_hours=s.lead_time_hours,
            )
            for s in skus
        ],
        suppliers=suppliers_health,
        items=item_outs,
        recommendations=rec_outs,
        agent_runs=run_outs,
        autopilot=AutopilotConfigOut(
            autopilot_enabled=control.autopilot_enabled,
            autopilot_max_cost=control.autopilot_max_cost,
            autopilot_min_probability=control.autopilot_min_probability,
            llm_provider_configured=detect_configured_provider(settings),
        ),
    )
