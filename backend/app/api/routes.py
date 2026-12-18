from typing import Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.schemas import (
    AskAgentRequest,
    AskAgentResponse,
    AutopilotUpdate,
    DashboardResponse,
    DemandSurgeRequest,
    EventIn,
    EventIngestResult,
    ExceptionCaseOut,
    ExceptionListResponse,
    ExceptionUpdateRequest,
    HubCreateRequest,
    HubOut,
    HubUpdateRequest,
    InventoryDashboardResponse,
    InventoryForecastOut,
    LiveTrackingResponse,
    PhoneTelemetryRequest,
    RestockApproveRequest,
    ShipmentCreateRequest,
    ShipmentDetailResponse,
    ShipmentSummary,
    SpeedUpdate,
    SupplierScorecardListResponse,
    SupplierScorecardOut,
)
from app.models.tables import InventoryItem, RestockRecommendation, SupplierStatus, utc_now
from app.services.hubs import (
    HubConflictError,
    HubNotFoundError,
    broadcast_inventory,
    create_hub,
    delete_unused_hub,
    update_hub,
)
from app.services.exceptions import (
    ExceptionNotFoundError,
    ExceptionVersionConflictError,
    get_exception,
    list_exceptions,
    update_exception,
)
from app.services.ingestion import (
    InvalidEventPayloadError,
    ShipmentNotFoundError,
    build_inventory_updated_message,
    build_state_sync_message,
    ensure_shipment_exists,
    get_shipment_detail,
    ingest_event,
    list_shipments_dashboard,
)
from app.services.llm_advisor import answer_ops_query
from app.services.live_tracking import (
    LiveTrackingError,
    ShipmentCreationError,
    connect_phone,
    create_shipment,
    deliver_phone_shipment,
    get_live_tracking,
    phone_action_lock,
    release_phone,
    send_phone_ping,
)
from app.services.restock_agent import (
    build_inventory_dashboard,
    dispatch_restock_order,
    get_or_create_control_state,
    run_restock_agent,
)
from app.services.seed import reset_demo_and_broadcast
from app.services.supplier_scorecard import build_supplier_scorecard, build_supplier_scorecards
from app.simulator.runner import ShipmentAlreadyDeliveredError

router = APIRouter()


async def get_db_session(request: Request):
    session_factory = request.app.state.session_factory
    async with session_factory() as session:
        yield session


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@router.post("/api/events", response_model=EventIngestResult)
async def post_event(
    event_in: EventIn,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> EventIngestResult:
    try:
        return await ingest_event(
            session,
            event_in,
            ws_manager=request.app.state.ws_manager,
            settings=request.app.state.settings,
            simulator=request.app.state.simulator,
        )
    except ShipmentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Shipment {exc} not found") from exc
    except InvalidEventPayloadError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/api/shipments", response_model=ShipmentSummary, status_code=201)
async def create_operator_shipment(
    body: ShipmentCreateRequest,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> ShipmentSummary:
    try:
        # Shipment IDs have their own write lock. Do not queue operator actions
        # behind an entire simulator telemetry and forecasting tick.
        return await create_shipment(
            session,
            body,
            request.app.state.settings,
            ws_manager=request.app.state.ws_manager,
        )
    except ShipmentCreationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/api/exceptions", response_model=ExceptionListResponse)
async def get_exceptions(
    request: Request,
    include_resolved: bool = False,
    status: Literal["open", "in_progress", "resolved"] | None = None,
    severity: Literal["critical", "high", "medium"] | None = None,
    kind: Literal["shipment", "inventory", "supplier"] | None = None,
    session: AsyncSession = Depends(get_db_session),
) -> ExceptionListResponse:
    return await list_exceptions(session, request.app.state.settings, include_resolved, status, severity, kind)


@router.get("/api/exceptions/{exception_id}", response_model=ExceptionCaseOut)
async def get_exception_case(
    exception_id: str,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> ExceptionCaseOut:
    try:
        return await get_exception(session, request.app.state.settings, exception_id)
    except ExceptionNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Exception case not found") from exc


@router.patch("/api/exceptions/{exception_id}", response_model=ExceptionCaseOut)
async def patch_exception(
    exception_id: str,
    body: ExceptionUpdateRequest,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> ExceptionCaseOut:
    try:
        return await update_exception(session, request.app.state.settings, exception_id, body)
    except ExceptionNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Exception case not found") from exc
    except ExceptionVersionConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/api/suppliers/scorecards", response_model=SupplierScorecardListResponse)
async def get_supplier_scorecards(
    session: AsyncSession = Depends(get_db_session),
) -> SupplierScorecardListResponse:
    return await build_supplier_scorecards(session)


@router.get("/api/suppliers/{supplier_id}/scorecard", response_model=SupplierScorecardOut)
async def get_supplier_scorecard(
    supplier_id: str,
    session: AsyncSession = Depends(get_db_session),
) -> SupplierScorecardOut:
    try:
        return await build_supplier_scorecard(session, supplier_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="Supplier not found") from exc


@router.get("/api/shipments", response_model=DashboardResponse)
async def get_shipments(
    session: AsyncSession = Depends(get_db_session),
) -> DashboardResponse:
    return await list_shipments_dashboard(session)


@router.get("/api/shipments/{shipment_id}", response_model=ShipmentDetailResponse)
async def get_shipment(
    shipment_id: str,
    session: AsyncSession = Depends(get_db_session),
) -> ShipmentDetailResponse:
    try:
        return await get_shipment_detail(session, shipment_id)
    except ShipmentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Shipment {exc} not found") from exc


@router.post("/api/live/{shipment_id}/connect", response_model=LiveTrackingResponse)
async def live_connect(
    shipment_id: str,
    body: PhoneTelemetryRequest,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> LiveTrackingResponse:
    try:
        async with phone_action_lock(request, shipment_id):
            return await connect_phone(
                session, shipment_id, body, request.app.state.settings, request.app.state.ws_manager
            )
    except LiveTrackingError as exc:
        status = 409 if "delivered" in str(exc) else 404
        raise HTTPException(status_code=status, detail=str(exc)) from exc


@router.post("/api/live/{shipment_id}/ping", response_model=LiveTrackingResponse)
async def live_ping(
    shipment_id: str,
    body: PhoneTelemetryRequest,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> LiveTrackingResponse:
    try:
        async with phone_action_lock(request, shipment_id):
            return await send_phone_ping(
                session,
                shipment_id,
                body,
                request.app.state.settings,
                request.app.state.ws_manager,
                request.app.state.simulator,
            )
    except LiveTrackingError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/api/live/{shipment_id}/deliver", response_model=LiveTrackingResponse)
async def live_deliver(
    shipment_id: str,
    body: PhoneTelemetryRequest,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> LiveTrackingResponse:
    try:
        async with phone_action_lock(request, shipment_id):
            return await deliver_phone_shipment(
                session,
                shipment_id,
                body,
                request.app.state.settings,
                request.app.state.ws_manager,
                request.app.state.simulator,
            )
    except LiveTrackingError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/api/live/{shipment_id}/release", response_model=ShipmentSummary)
async def live_release(
    shipment_id: str,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> ShipmentSummary:
    try:
        async with phone_action_lock(request, shipment_id):
            return await release_phone(
                session,
                shipment_id,
                request.app.state.settings,
                request.app.state.ws_manager,
                request.app.state.simulator,
            )
    except LiveTrackingError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.post("/api/chaos/delay/{shipment_id}")
async def chaos_delay(
    shipment_id: str, request: Request, session: AsyncSession = Depends(get_db_session)
) -> dict[str, object]:
    if await get_live_tracking(session, shipment_id) is not None:
        raise HTTPException(status_code=409, detail="Live phone shipment: stop moving to create a real delay")
    simulator = request.app.state.simulator
    try:
        result = await simulator.delay_shipment(shipment_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Shipment {shipment_id} not found") from exc
    except ShipmentAlreadyDeliveredError as exc:
        raise HTTPException(
            status_code=409,
            detail=f"Shipment {shipment_id} is already delivered and cannot be delayed",
        ) from exc
    return {"action": "delay", "shipment_id": shipment_id, "ingest_result": result}


@router.post("/api/chaos/silence/{shipment_id}")
async def chaos_silence(
    shipment_id: str,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, object]:
    if await get_live_tracking(session, shipment_id) is not None:
        raise HTTPException(status_code=409, detail="Live phone shipment: stop GPS to observe real silence")
    try:
        status = await ensure_shipment_exists(session, shipment_id)
    except ShipmentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Shipment {shipment_id} not found") from exc
    if status == "delivered":
        raise HTTPException(
            status_code=409,
            detail=f"Shipment {shipment_id} is already delivered and cannot be silenced",
        )
    async with request.app.state.simulator.lock:
        request.app.state.simulator.silence_shipment(shipment_id)
    return {
        "action": "silence",
        "shipment_id": shipment_id,
        "threshold_seconds": request.app.state.settings.silence_threshold_seconds,
    }


@router.post("/api/chaos/resume/{shipment_id}")
async def chaos_resume(shipment_id: str, request: Request) -> dict[str, object]:
    simulator = request.app.state.simulator
    try:
        result = await simulator.resume_shipment(shipment_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Shipment {shipment_id} not found") from exc
    except ShipmentAlreadyDeliveredError as exc:
        raise HTTPException(
            status_code=409,
            detail=f"Shipment {shipment_id} is already delivered",
        ) from exc
    return {"action": "resume", "shipment_id": shipment_id, "ingest_result": result}


@router.post("/api/chaos/duplicate/{shipment_id}")
async def chaos_duplicate(shipment_id: str, request: Request) -> dict[str, object]:
    simulator = request.app.state.simulator
    try:
        result = await simulator.send_duplicate_event(shipment_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Shipment {shipment_id} not found") from exc
    return {"action": "duplicate", "shipment_id": shipment_id, "ingest_result": result}


@router.post("/api/chaos/reset")
async def chaos_reset(
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, object]:
    total = await reset_demo_and_broadcast(
        session,
        simulator=request.app.state.simulator,
        ws_manager=request.app.state.ws_manager,
        settings=request.app.state.settings,
    )
    return {"action": "reset", "total_shipments": total}


@router.post("/api/simulator/speed")
async def update_simulator_speed(body: SpeedUpdate, request: Request) -> dict[str, float]:
    simulator = request.app.state.simulator
    simulator.set_speed(body.speed)
    return {"speed": simulator.speed}


@router.post("/api/hubs", response_model=HubOut, status_code=201)
async def create_operator_hub(
    body: HubCreateRequest,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> HubOut:
    try:
        async with request.app.state.simulator.lock:
            hub = await create_hub(session, body)
            await broadcast_inventory(request.app.state.ws_manager, session, request.app.state.settings)
    except HubConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return HubOut(**{field: getattr(hub, field) for field in ("id", "name", "region", "lat", "lng")}, custom=True, can_delete=False)


@router.patch("/api/hubs/{hub_id}", response_model=HubOut)
async def update_operator_hub(
    hub_id: str,
    body: HubUpdateRequest,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> HubOut:
    try:
        async with request.app.state.simulator.lock:
            hub = await update_hub(session, hub_id, body)
            await broadcast_inventory(request.app.state.ws_manager, session, request.app.state.settings)
            inventory = await build_inventory_dashboard(session, request.app.state.settings)
    except HubNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except HubConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return next(h for h in inventory.hubs if h.id == hub.id)


@router.delete("/api/hubs/{hub_id}", response_model=HubOut)
async def delete_operator_hub(
    hub_id: str,
    request: Request,
    cascade: bool = Query(default=False),
    session: AsyncSession = Depends(get_db_session),
) -> HubOut:
    try:
        async with request.app.state.simulator.lock:
            inventory = await build_inventory_dashboard(session, request.app.state.settings)
            existing = next((h for h in inventory.hubs if h.id == hub_id), None)
            if existing is None:
                raise HubNotFoundError(f"Hub {hub_id} not found")
            if not cascade:
                raise HubConflictError("Review and explicitly confirm deletion of this hub's inventory and demand history")
            await delete_unused_hub(session, hub_id)
            await broadcast_inventory(request.app.state.ws_manager, session, request.app.state.settings)
    except HubNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except HubConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return existing


@router.get("/api/inventory", response_model=InventoryDashboardResponse)
async def get_inventory_dashboard(
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> InventoryDashboardResponse:
    return await build_inventory_dashboard(session, request.app.state.settings)


@router.get("/api/inventory/{hub_id}/{sku_id}/forecast", response_model=InventoryForecastOut)
async def get_item_forecast(
    hub_id: str,
    sku_id: str,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> InventoryForecastOut:
    dashboard = await build_inventory_dashboard(session, request.app.state.settings)
    match = next((item for item in dashboard.items if item.hub_id == hub_id and item.sku_id == sku_id), None)
    if match is None:
        raise HTTPException(status_code=404, detail=f"Inventory item {hub_id}:{sku_id} not found")
    return match.forecast


@router.post("/api/restocks/run")
async def trigger_restock_agent(
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, object]:
    settings = request.app.state.settings
    ws_manager = request.app.state.ws_manager
    run = await run_restock_agent(
        session=session,
        trigger="manual_operator_run",
        settings=settings,
        simulator=request.app.state.simulator,
        ws_manager=None,
    )
    if ws_manager.active_count > 0:
        if run.auto_dispatched_count > 0:
            await ws_manager.broadcast_json(await build_state_sync_message(session, settings))
        else:
            await ws_manager.broadcast_json(await build_inventory_updated_message(session, settings))

    inventory = await build_inventory_dashboard(session, settings)
    return {
        "action": "agent_run",
        "run_id": run.id,
        "summary": run.summary,
        "inventory": inventory.model_dump(mode="json"),
    }


@router.post("/api/restocks/{rec_id}/approve")
async def approve_restock(
    rec_id: str,
    request: Request,
    body: RestockApproveRequest | None = Body(default=None),
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, object]:
    try:
        rec, shipment = await dispatch_restock_order(
            session=session,
            rec_id=rec_id,
            override_qty=body.quantity if body else None,
            override_source_id=body.source_id if body else None,
            auto=False,
            simulator=request.app.state.simulator,
            ws_manager=request.app.state.ws_manager,
            settings=request.app.state.settings,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {
        "action": "approved",
        "recommendation_id": rec.id,
        "shipment_id": shipment.id,
        "source_id": rec.source_id,
        "source_type": rec.source_type,
        "quantity": rec.recommended_qty,
    }


@router.post("/api/restocks/{rec_id}/dismiss")
async def dismiss_restock(
    rec_id: str,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, object]:
    rec = (
        await session.execute(select(RestockRecommendation).where(RestockRecommendation.id == rec_id))
    ).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=404, detail=f"Recommendation {rec_id} not found")
    rec.status = "dismissed"
    rec.resolved_at = utc_now()
    await session.commit()

    ws_manager = request.app.state.ws_manager
    if ws_manager.active_count > 0:
        await ws_manager.broadcast_json(
            await build_inventory_updated_message(session, request.app.state.settings)
        )
    return {"action": "dismissed", "recommendation_id": rec_id}


@router.post("/api/agent/autopilot")
async def update_autopilot(
    body: AutopilotUpdate,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, object]:
    settings = request.app.state.settings
    control = await get_or_create_control_state(session, settings)
    control.autopilot_enabled = body.autopilot_enabled
    if body.autopilot_max_cost is not None:
        control.autopilot_max_cost = body.autopilot_max_cost
    control.updated_at = utc_now()
    await session.commit()

    auto_dispatched = 0
    if control.autopilot_enabled:
        run = await run_restock_agent(
            session=session,
            trigger="autopilot_enabled",
            settings=settings,
            simulator=request.app.state.simulator,
            ws_manager=None,
        )
        auto_dispatched = run.auto_dispatched_count

    ws_manager = request.app.state.ws_manager
    if ws_manager.active_count > 0:
        if auto_dispatched > 0:
            await ws_manager.broadcast_json(await build_state_sync_message(session, settings))
        else:
            await ws_manager.broadcast_json(await build_inventory_updated_message(session, settings))

    inventory = await build_inventory_dashboard(session, settings)
    return {
        "action": "autopilot_updated",
        "autopilot_enabled": control.autopilot_enabled,
        "autopilot_max_cost": control.autopilot_max_cost,
        "auto_dispatched_count": auto_dispatched,
        "inventory": inventory.model_dump(mode="json"),
    }


@router.post("/api/agent/ask", response_model=AskAgentResponse)
async def ask_ops_agent(
    body: AskAgentRequest,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> AskAgentResponse:
    settings = request.app.state.settings
    inventory = await build_inventory_dashboard(session, settings)
    shipments = await list_shipments_dashboard(session)
    return await answer_ops_query(
        settings=settings,
        question=body.question,
        items=inventory.items,
        shipments=shipments.shipments,
        recommendations=inventory.recommendations,
        suppliers=inventory.suppliers,
    )


@router.post("/api/chaos/demand-surge")
async def chaos_demand_surge(
    body: DemandSurgeRequest,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, object]:
    item = (
        await session.execute(
            select(InventoryItem).where(
                InventoryItem.hub_id == body.hub_id,
                InventoryItem.sku_id == body.sku_id,
            )
        )
    ).scalar_one_or_none()
    from app.services.hubs import get_hub

    try:
        await get_hub(session, body.hub_id, require_active=True)
    except HubNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except HubConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    if item is None:
        raise HTTPException(status_code=404, detail=f"Inventory item {body.hub_id}:{body.sku_id} not found")

    if body.multiplier is not None:
        item.demand_multiplier = body.multiplier
    else:
        item.demand_multiplier = 1.0 if item.demand_multiplier > 1.05 else 3.0
    item.updated_at = utc_now()
    await session.commit()

    settings = request.app.state.settings
    run = await run_restock_agent(
        session=session,
        trigger=f"demand_surge:{body.hub_id}:{body.sku_id}:{item.demand_multiplier}x",
        settings=settings,
        simulator=request.app.state.simulator,
        ws_manager=None,
    )
    ws_manager = request.app.state.ws_manager
    if ws_manager.active_count > 0:
        if run.auto_dispatched_count > 0:
            await ws_manager.broadcast_json(await build_state_sync_message(session, settings))
        else:
            await ws_manager.broadcast_json(await build_inventory_updated_message(session, settings))

    return {
        "action": "demand_surge",
        "hub_id": body.hub_id,
        "sku_id": body.sku_id,
        "demand_multiplier": item.demand_multiplier,
    }


@router.post("/api/chaos/supplier-outage/{supplier_id}")
async def chaos_supplier_outage(
    supplier_id: str,
    request: Request,
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, object]:
    sup_status = (
        await session.execute(select(SupplierStatus).where(SupplierStatus.supplier_id == supplier_id))
    ).scalar_one_or_none()
    if sup_status is None:
        raise HTTPException(status_code=404, detail=f"Supplier {supplier_id} not found")

    sup_status.outage_active = not sup_status.outage_active
    sup_status.updated_at = utc_now()
    await session.commit()

    settings = request.app.state.settings
    run = await run_restock_agent(
        session=session,
        trigger=f"supplier_outage:{supplier_id}:{'down' if sup_status.outage_active else 'restored'}",
        settings=settings,
        simulator=request.app.state.simulator,
        ws_manager=None,
    )
    ws_manager = request.app.state.ws_manager
    if ws_manager.active_count > 0:
        if run.auto_dispatched_count > 0:
            await ws_manager.broadcast_json(await build_state_sync_message(session, settings))
        else:
            await ws_manager.broadcast_json(await build_inventory_updated_message(session, settings))

    return {
        "action": "supplier_outage",
        "supplier_id": supplier_id,
        "outage_active": sup_status.outage_active,
    }
