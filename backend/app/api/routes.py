from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.schemas import (
    DashboardResponse,
    EventIn,
    EventIngestResult,
    ShipmentDetailResponse,
    SpeedUpdate,
)
from app.services.ingestion import (
    InvalidEventPayloadError,
    ShipmentNotFoundError,
    ensure_shipment_exists,
    get_shipment_detail,
    ingest_event,
    list_shipments_dashboard,
)
from app.services.seed import reset_demo_and_broadcast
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
        return await ingest_event(session, event_in, ws_manager=request.app.state.ws_manager)
    except ShipmentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Shipment {exc} not found") from exc
    except InvalidEventPayloadError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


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


@router.post("/api/chaos/delay/{shipment_id}")
async def chaos_delay(shipment_id: str, request: Request) -> dict[str, object]:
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
    try:
        status = await ensure_shipment_exists(session, shipment_id)
    except ShipmentNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Shipment {shipment_id} not found") from exc
    if status == "delivered":
        raise HTTPException(
            status_code=409,
            detail=f"Shipment {shipment_id} is already delivered and cannot be silenced",
        )
    request.app.state.simulator.silence_shipment(shipment_id)
    return {
        "action": "silence",
        "shipment_id": shipment_id,
        "threshold_seconds": request.app.state.settings.silence_threshold_seconds,
    }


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
    )
    return {"action": "reset", "total_shipments": total}


@router.post("/api/simulator/speed")
async def update_simulator_speed(body: SpeedUpdate, request: Request) -> dict[str, float]:
    simulator = request.app.state.simulator
    simulator.set_speed(body.speed)
    return {"speed": simulator.speed}
