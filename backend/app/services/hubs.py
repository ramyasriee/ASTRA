"""Safe operational hub lifecycle with additive persistence and history protection."""

from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.models.schemas import HubCreateRequest, HubUpdateRequest
from app.models.tables import (
    DemandHistory,
    Hub,
    HubState,
    InventoryItem,
    RestockRecommendation,
    SKU,
    ShipmentInventoryLink,
    utc_now,
)
from app.ws.manager import ConnectionManager


class HubNotFoundError(Exception):
    pass


class HubConflictError(Exception):
    pass


async def hub_states(session: AsyncSession) -> dict[str, HubState]:
    rows = (await session.execute(select(HubState))).scalars().all()
    return {row.hub_id: row for row in rows}


async def active_hub_ids(session: AsyncSession) -> set[str]:
    return set(
        (
            await session.execute(
                select(Hub.id)
                .outerjoin(HubState, HubState.hub_id == Hub.id)
                .where(or_(HubState.hub_id.is_(None), HubState.active.is_(True)))
            )
        ).scalars().all()
    )


async def get_hub(session: AsyncSession, hub_id: str, require_active: bool = False) -> Hub:
    hub = await session.get(Hub, hub_id)
    if hub is None:
        raise HubNotFoundError(f"Hub {hub_id} not found")
    if require_active:
        state = await session.get(HubState, hub_id)
        if state is not None and not state.active:
            raise HubConflictError(f"Hub {hub_id} is inactive; reactivate it before operational use")
    return hub


async def create_hub(session: AsyncSession, body: HubCreateRequest) -> Hub:
    hub_id = body.id.strip().upper()
    if await session.get(Hub, hub_id) is not None:
        raise HubConflictError(f"Hub {hub_id} already exists")
    sku = await session.get(SKU, body.sku_id)
    if sku is None:
        raise HubConflictError(f"SKU {body.sku_id} not found")
    if body.reserved > body.on_hand:
        raise HubConflictError("Reserved stock cannot exceed on-hand stock")
    now = utc_now()
    lead_days = sku.lead_time_hours / 24.0
    daily_burn = body.daily_burn_baseline
    safety_stock = round(daily_burn * max(0.35, lead_days * 1.4), 1) if daily_burn > 0 else 0.0
    reorder_point = round(safety_stock + daily_burn * (lead_days + 0.5), 1) if daily_burn > 0 else 0.0

    session.add(Hub(id=hub_id, name=body.name.strip(), region=body.region.strip(), lat=body.lat, lng=body.lng))
    await session.flush()
    session.add(HubState(hub_id=hub_id, active=True, custom=True, created_at=now, updated_at=now))
    session.add(
        InventoryItem(
            id=f"{hub_id}:{sku.id}",
            hub_id=hub_id,
            sku_id=sku.id,
            on_hand=body.on_hand,
            reserved=body.reserved,
            safety_stock=safety_stock,
            reorder_point=reorder_point,
            daily_burn_baseline=daily_burn,
            demand_multiplier=1.0,
            updated_at=now,
        )
    )
    await session.commit()
    hub = await session.get(Hub, hub_id)
    assert hub is not None
    return hub


async def update_hub(session: AsyncSession, hub_id: str, body: HubUpdateRequest) -> Hub:
    hub = await get_hub(session, hub_id)
    changes = body.model_dump(exclude_unset=True)
    if not changes:
        raise HubConflictError("No hub changes supplied")
    for field in ("name", "region", "lat", "lng"):
        value = changes.get(field)
        if value is not None:
            setattr(hub, field, value.strip() if isinstance(value, str) else value)
    if "active" in changes:
        state = await session.get(HubState, hub_id)
        if state is None:
            state = HubState(hub_id=hub_id, custom=False)
            session.add(state)
        state.active = bool(changes["active"])
        state.updated_at = utc_now()
        if not state.active:
            pending = (
                await session.execute(
                    select(RestockRecommendation).where(
                        RestockRecommendation.hub_id == hub_id,
                        RestockRecommendation.status == "pending",
                    )
                )
            ).scalars().all()
            for rec in pending:
                rec.status = "inactive_hub"
                rec.resolved_at = utc_now()
    await session.commit()
    return hub


async def deletable_custom_hub_ids(session: AsyncSession) -> set[str]:
    candidates = set((await session.execute(select(HubState.hub_id).where(HubState.custom.is_(True), HubState.active.is_(False)))).scalars().all())
    if not candidates:
        return set()
    shipment_refs = set(
        (
            await session.execute(
                select(ShipmentInventoryLink.hub_id).where(ShipmentInventoryLink.hub_id.in_(candidates))
            )
        ).scalars().all()
    ) | set(
        (
            await session.execute(
                select(ShipmentInventoryLink.source_hub_id).where(ShipmentInventoryLink.source_hub_id.in_(candidates))
            )
        ).scalars().all()
    )
    restock_refs = set(
        (
            await session.execute(
                select(RestockRecommendation.hub_id).where(RestockRecommendation.hub_id.in_(candidates))
            )
        ).scalars().all()
    ) | set(
        (
            await session.execute(
                select(RestockRecommendation.source_id).where(RestockRecommendation.source_id.in_(candidates))
            )
        ).scalars().all()
    )
    return candidates - {ref for ref in shipment_refs | restock_refs if ref is not None}


async def delete_unused_hub(session: AsyncSession, hub_id: str) -> None:
    await get_hub(session, hub_id)
    state = await session.get(HubState, hub_id)
    if state is None or not state.custom:
        raise HubConflictError("Seeded hubs must be deactivated, not permanently deleted")
    if state.active:
        raise HubConflictError("Deactivate the hub before deleting it")
    shipment_refs = (
        await session.execute(
            select(func.count()).select_from(ShipmentInventoryLink).where(
                or_(
                    ShipmentInventoryLink.hub_id == hub_id,
                    ShipmentInventoryLink.source_hub_id == hub_id,
                )
            )
        )
    ).scalar_one()
    restock_refs = (
        await session.execute(
            select(func.count()).select_from(RestockRecommendation).where(
                or_(
                    RestockRecommendation.hub_id == hub_id,
                    RestockRecommendation.source_id == hub_id,
                )
            )
        )
    ).scalar_one()
    if shipment_refs or restock_refs:
        raise HubConflictError(
            f"Hub {hub_id} has {shipment_refs} shipment and {restock_refs} restock references; deactivate it to preserve history"
        )

    await session.execute(delete(DemandHistory).where(DemandHistory.hub_id == hub_id))
    await session.execute(delete(InventoryItem).where(InventoryItem.hub_id == hub_id))
    await session.delete(state)
    hub = await get_hub(session, hub_id)
    await session.delete(hub)
    await session.commit()


async def broadcast_inventory(ws_manager: ConnectionManager | None, session: AsyncSession, settings: Settings) -> None:
    if ws_manager is None or ws_manager.active_count == 0:
        return
    from app.services.ingestion import build_state_sync_message

    await ws_manager.broadcast_json(await build_state_sync_message(session, settings))
