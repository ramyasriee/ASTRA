from datetime import datetime
from typing import Any, Literal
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
    shipment_kind: str = "customer_delivery"
    hub_id: str | None = None
    sku_id: str | None = None
    telemetry_source: str = "simulated"
    device_label: str | None = None
    gps_accuracy_m: float | None = None
    destination_lat: float | None = None
    destination_lng: float | None = None
    route_provider: str = "straight_line_fallback"
    route_distance_km: float | None = None
    route_duration_seconds: float | None = None
    route_calculated_at: datetime | None = None


class ShipmentCreateRequest(BaseModel):
    customer: str = Field(..., min_length=2, max_length=120)
    hub_id: str
    sku_id: str
    quantity: int = Field(..., ge=1, le=50000)
    destination_lat: float = Field(..., ge=-90.0, le=90.0)
    destination_lng: float = Field(..., ge=-180.0, le=180.0)
    destination: str = Field(default="Customer delivery point", min_length=2, max_length=120)
    supplier_id: str | None = None
    promised_in_minutes: int = Field(default=90, ge=10, le=10080)
    product: str | None = Field(default=None, max_length=120)


class PhoneTelemetryRequest(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)
    accuracy: float | None = Field(default=None, ge=0.0, le=100000.0)
    client_time: datetime | None = None
    device_label: str = Field(default="Live phone", min_length=1, max_length=80)


class LiveTrackingResponse(BaseModel):
    shipment: ShipmentSummary
    ingest_status: str | None = None
    remaining_km: float | None = None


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


class HubCreateRequest(BaseModel):
    id: str = Field(..., min_length=3, max_length=64, pattern=r"^HUB-[A-Z0-9][A-Z0-9_-]*$")
    name: str = Field(..., min_length=2, max_length=120)
    region: str = Field(..., min_length=2, max_length=120)
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)
    sku_id: str
    on_hand: float = Field(default=0.0, ge=0.0, le=10000000.0)
    reserved: float = Field(default=0.0, ge=0.0, le=10000000.0)
    daily_burn_baseline: float = Field(default=0.0, ge=0.0, le=1000000.0)


class HubUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    region: str | None = Field(default=None, min_length=2, max_length=120)
    lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    lng: float | None = Field(default=None, ge=-180.0, le=180.0)
    active: bool | None = None


class HubOut(BaseModel):
    id: str
    name: str
    region: str
    lat: float
    lng: float
    worst_risk_tier: str = "healthy"
    at_risk_skus: int = 0
    total_on_hand: float = 0.0
    active: bool = True
    custom: bool = False
    can_delete: bool = False


class SKUOut(BaseModel):
    id: str
    name: str
    category: str
    unit: str
    unit_cost: float
    pack_size: int
    lead_time_hours: float


class SupplierHealthOut(BaseModel):
    supplier_id: str
    name: str
    location: str
    lat: float
    lng: float
    outage_active: bool
    effective_reliability: float
    active_shipments: int
    delayed_shipments: int


class SupplierDeliveryEvidenceOut(BaseModel):
    shipment_id: str
    destination: str
    product: str
    quantity: int
    promised_at: datetime
    delivered_at: datetime
    on_time: bool
    lateness_minutes: float
    had_delay_incident: bool
    silence_incidents: int
    telemetry_source: Literal["phone", "simulated", "mixed", "unknown"]


class SupplierScorecardOut(BaseModel):
    supplier_id: str
    name: str
    location: str
    score: float | None
    on_time_delivery_pct: float | None
    deliveries_without_delay_pct: float | None
    completed_deliveries: int
    delivered_quantity: float
    average_lateness_minutes: float | None
    average_lead_time_minutes: float | None
    delay_incidents: int
    silence_incidents: int
    phone_deliveries: int
    simulated_deliveries: int
    unknown_telemetry_deliveries: int
    active_shipments: int
    current_delayed_shipments: int
    outage_active: bool
    current_dispatch_reliability: float
    recent_deliveries: list[SupplierDeliveryEvidenceOut]
    score_explanation: str


class SupplierScorecardListResponse(BaseModel):
    suppliers: list[SupplierScorecardOut]
    methodology: str
    includes_demo_data: bool


class ForecastPoint(BaseModel):
    hour_offset: int
    label: str
    p50_stock: float
    p90_stock: float
    safety_stock: float
    reorder_point: float
    inbound_arrival_units: float = 0.0


class InventoryForecastOut(BaseModel):
    hub_id: str
    sku_id: str
    history_days: int = 30
    cold_start: bool = False
    hourly_burn_rate: float
    effective_daily_burn: float
    demand_volatility_daily: float
    runway_hours: float
    predicted_stockout_at: datetime | None
    stockout_probability: float
    projected_deficit_units: float
    risk_tier: str
    inbound_units: float
    delayed_inbound_units: float
    silent_inbound_units: float
    linked_shipment_ids: list[str]
    risk_drivers: list[str]
    forecast_curve: list[ForecastPoint]


class InventoryItemOut(BaseModel):
    id: str
    hub_id: str
    hub_name: str
    sku_id: str
    sku_name: str
    unit: str
    unit_cost: float
    on_hand: float
    reserved: float
    available: float
    safety_stock: float
    reorder_point: float
    daily_burn_baseline: float
    demand_multiplier: float
    updated_at: datetime
    forecast: InventoryForecastOut


class InventoryKPIs(BaseModel):
    total_skus_tracked: int
    healthy_count: int
    watch_count: int
    critical_count: int
    stocked_out_count: int
    pending_restocks: int
    auto_dispatched_count: int
    total_at_risk_value: float


class SourcingOptionOut(BaseModel):
    source_type: str
    source_id: str
    source_name: str
    estimated_cost: float
    estimated_eta_minutes: int
    reliability_score: float
    score: float
    note: str


class RestockRecommendationOut(BaseModel):
    id: str
    hub_id: str
    hub_name: str
    sku_id: str
    sku_name: str
    source_type: str
    source_id: str
    source_name: str
    recommended_qty: int
    estimated_cost: float
    estimated_eta_minutes: int
    confidence_score: float
    stockout_probability: float
    urgency: str
    status: str
    rationale: str
    alternatives: list[SourcingOptionOut]
    dispatched_shipment_id: str | None = None
    created_at: datetime
    resolved_at: datetime | None = None


class AgentStepOut(BaseModel):
    phase: str
    tool: str
    detail: str


class AgentRunOut(BaseModel):
    id: str
    trigger: str
    summary: str
    llm_used: bool
    steps: list[AgentStepOut]
    recommendations_created: int
    auto_dispatched_count: int
    created_at: datetime


class AutopilotConfigOut(BaseModel):
    autopilot_enabled: bool
    autopilot_max_cost: float
    autopilot_min_probability: float
    llm_provider_configured: str | None = None


class InventoryDashboardResponse(BaseModel):
    simulated: bool = True
    kpis: InventoryKPIs
    hubs: list[HubOut]
    skus: list[SKUOut]
    suppliers: list[SupplierHealthOut]
    items: list[InventoryItemOut]
    recommendations: list[RestockRecommendationOut]
    agent_runs: list[AgentRunOut]
    autopilot: AutopilotConfigOut


class RestockApproveRequest(BaseModel):
    quantity: int | None = Field(default=None, ge=1, le=50000)
    source_id: str | None = None


class AutopilotUpdate(BaseModel):
    autopilot_enabled: bool
    autopilot_max_cost: float | None = Field(default=None, ge=500.0, le=500000.0)


class DemandSurgeRequest(BaseModel):
    hub_id: str
    sku_id: str
    multiplier: float | None = Field(default=None, ge=1.0, le=10.0)


class AskAgentRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=600)


class AskAgentResponse(BaseModel):
    question: str
    answer: str
    llm_used: bool
    provider: str | None = None
    referenced_hubs: list[str]
    referenced_shipments: list[str]
