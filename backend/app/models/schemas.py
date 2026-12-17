from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field


class EventIn(BaseModel):
    event_id: UUID
    shipment_id: str
    type: str = Field(..., min_length=1, max_length=48)
    payload: dict[str, Any] = Field(default_factory=dict)
    occurred_at: datetime


class EventIngestResult(BaseModel):
    status: str
    applied: bool
    shipment_id: str
    shipment_status: str | None = None


class EventOut(BaseModel):
    event_id: str
    shipment_id: str
    type: str
    payload: dict[str, Any]
    occurred_at: datetime
    received_at: datetime


class ShipmentSummary(BaseModel):
    id: str
    order_id: str
    supplier_id: str
    supplier_name: str
    customer: str
    product: str
    quantity: int
    value: float
    origin: str
    destination: str
    route: list[list[float]]
    status: str
    promise_status: str
    due_at: datetime
    eta: datetime
    last_lat: float
    last_lng: float
    last_event_at: datetime | None


class DashboardKPIs(BaseModel):
    total_promises: int
    on_time: int
    at_risk: int
    silent: int
    delivered: int
    promises_on_track_pct: float


class DashboardResponse(BaseModel):
    simulated: bool = True
    kpis: DashboardKPIs
    shipments: list[ShipmentSummary]


class ShipmentDetailResponse(BaseModel):
    simulated: bool = True
    shipment: ShipmentSummary
    events: list[EventOut]


class SpeedUpdate(BaseModel):
    speed: float = Field(..., ge=0.2, le=10.0)
