from datetime import datetime, timezone
from typing import Any

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, JSON, String, Text, UniqueConstraint, Uuid
from sqlalchemy.dialects.postgresql import JSONB, UUID as PG_UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


PortableJSON = JSON().with_variant(JSONB, "postgresql")


class Supplier(Base):
    __tablename__ = "suppliers"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    location: Mapped[str] = mapped_column(String(120), nullable=False)

    shipments: Mapped[list["Shipment"]] = relationship(back_populates="supplier")


class Order(Base):
    __tablename__ = "orders"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    customer: Mapped[str] = mapped_column(String(120), nullable=False)
    product: Mapped[str] = mapped_column(String(120), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    value: Mapped[float] = mapped_column(Float, nullable=False)

    promise: Mapped["Promise | None"] = relationship(back_populates="order", uselist=False)
    shipment: Mapped["Shipment | None"] = relationship(back_populates="order", uselist=False)


class Promise(Base):
    __tablename__ = "promises"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id"), nullable=False, unique=True)
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="on_time")

    order: Mapped["Order"] = relationship(back_populates="promise")


class Shipment(Base):
    __tablename__ = "shipments"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id"), nullable=False, unique=True)
    supplier_id: Mapped[str] = mapped_column(ForeignKey("suppliers.id"), nullable=False)
    origin: Mapped[str] = mapped_column(String(120), nullable=False)
    destination: Mapped[str] = mapped_column(String(120), nullable=False)
    route: Mapped[list[list[float]]] = mapped_column(PortableJSON, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="on_time")
    last_lat: Mapped[float] = mapped_column(Float, nullable=False)
    last_lng: Mapped[float] = mapped_column(Float, nullable=False)
    eta: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_event_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    order: Mapped["Order"] = relationship(back_populates="shipment")
    supplier: Mapped["Supplier"] = relationship(back_populates="shipments")
    events: Mapped[list["Event"]] = relationship(
        back_populates="shipment",
        order_by="desc(Event.occurred_at)",
    )


class Event(Base):
    __tablename__ = "events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    event_id: Mapped[str] = mapped_column(
        Uuid(as_uuid=False).with_variant(PG_UUID(as_uuid=False), "postgresql"),
        unique=True,
        nullable=False,
        index=True,
    )
    shipment_id: Mapped[str] = mapped_column(ForeignKey("shipments.id"), nullable=False, index=True)
    type: Mapped[str] = mapped_column(String(48), nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(PortableJSON, nullable=False, default=dict)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    shipment: Mapped["Shipment"] = relationship(back_populates="events")


class SupplierStatus(Base):
    """Runtime coordinates and disruption status for CP1 suppliers."""

    __tablename__ = "supplier_statuses"

    supplier_id: Mapped[str] = mapped_column(ForeignKey("suppliers.id"), primary_key=True)
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)
    base_reliability: Mapped[float] = mapped_column(Float, nullable=False, default=0.96)
    outage_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class Hub(Base):
    """Regional PaperTrail distribution hub in Bengaluru & Karnataka."""

    __tablename__ = "hubs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    region: Mapped[str] = mapped_column(String(120), nullable=False)
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)


class HubState(Base):
    """Operational lifecycle kept separately to avoid altering deployed hubs rows."""

    __tablename__ = "hub_states"

    hub_id: Mapped[str] = mapped_column(ForeignKey("hubs.id", ondelete="CASCADE"), primary_key=True)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    custom: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class SKU(Base):
    """Canonical paper SKU tracked across regional hubs."""

    __tablename__ = "skus"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(140), nullable=False)
    category: Mapped[str] = mapped_column(String(80), nullable=False)
    unit: Mapped[str] = mapped_column(String(32), nullable=False)
    unit_cost: Mapped[float] = mapped_column(Float, nullable=False)
    pack_size: Mapped[int] = mapped_column(Integer, nullable=False, default=20)
    lead_time_hours: Mapped[float] = mapped_column(Float, nullable=False, default=3.5)


class InventoryItem(Base):
    """Live stock posture and demand parameters for a (hub, sku) pair."""

    __tablename__ = "inventory_items"
    __table_args__ = (UniqueConstraint("hub_id", "sku_id", name="uq_inventory_hub_sku"),)

    id: Mapped[str] = mapped_column(String(128), primary_key=True)
    hub_id: Mapped[str] = mapped_column(ForeignKey("hubs.id"), nullable=False, index=True)
    sku_id: Mapped[str] = mapped_column(ForeignKey("skus.id"), nullable=False, index=True)
    on_hand: Mapped[float] = mapped_column(Float, nullable=False)
    reserved: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    safety_stock: Mapped[float] = mapped_column(Float, nullable=False)
    reorder_point: Mapped[float] = mapped_column(Float, nullable=False)
    daily_burn_baseline: Mapped[float] = mapped_column(Float, nullable=False)
    demand_multiplier: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class DemandHistory(Base):
    """30-day historical daily consumption series for Holt demand forecasting."""

    __tablename__ = "demand_history"
    __table_args__ = (UniqueConstraint("hub_id", "sku_id", "day_index", name="uq_demand_hub_sku_day"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    hub_id: Mapped[str] = mapped_column(ForeignKey("hubs.id"), nullable=False, index=True)
    sku_id: Mapped[str] = mapped_column(ForeignKey("skus.id"), nullable=False, index=True)
    day_index: Mapped[int] = mapped_column(Integer, nullable=False)
    recorded_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    units_consumed: Mapped[float] = mapped_column(Float, nullable=False)


class ShipmentInventoryLink(Base):
    """Links CP1/CP2 shipments to destination (and optional source) hub-SKU inventory."""

    __tablename__ = "shipment_inventory_links"

    shipment_id: Mapped[str] = mapped_column(ForeignKey("shipments.id"), primary_key=True)
    hub_id: Mapped[str] = mapped_column(ForeignKey("hubs.id"), nullable=False, index=True)
    sku_id: Mapped[str] = mapped_column(ForeignKey("skus.id"), nullable=False, index=True)
    source_hub_id: Mapped[str | None] = mapped_column(ForeignKey("hubs.id"), nullable=True)
    shipment_kind: Mapped[str] = mapped_column(String(32), nullable=False, default="customer_delivery")
    quantity: Mapped[float] = mapped_column(Float, nullable=False)
    credited: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class ShipmentRoutePlan(Base):
    """Routing provenance and metrics kept separate for zero-downtime additive deployment."""

    __tablename__ = "shipment_route_plans"

    shipment_id: Mapped[str] = mapped_column(
        ForeignKey("shipments.id", ondelete="CASCADE"), primary_key=True
    )
    provider: Mapped[str] = mapped_column(String(48), nullable=False)
    distance_km: Mapped[float] = mapped_column(Float, nullable=False)
    duration_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    calculated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class LiveTracking(Base):
    """Phone ownership and destination telemetry for real-driver shipments."""

    __tablename__ = "live_tracking"

    shipment_id: Mapped[str] = mapped_column(
        ForeignKey("shipments.id", ondelete="CASCADE"), primary_key=True
    )
    destination_lat: Mapped[float] = mapped_column(Float, nullable=False)
    destination_lng: Mapped[float] = mapped_column(Float, nullable=False)
    origin_lat: Mapped[float] = mapped_column(Float, nullable=False)
    origin_lng: Mapped[float] = mapped_column(Float, nullable=False)
    device_label: Mapped[str] = mapped_column(String(80), nullable=False, default="Live phone")
    accuracy_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    last_ping_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_lat: Mapped[float] = mapped_column(Float, nullable=False)
    last_lng: Mapped[float] = mapped_column(Float, nullable=False)
    last_movement_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class RestockRecommendation(Base):
    """Agent-generated restock recommendation comparing supplier vs inter-hub transfer."""

    __tablename__ = "restock_recommendations"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    hub_id: Mapped[str] = mapped_column(ForeignKey("hubs.id"), nullable=False, index=True)
    sku_id: Mapped[str] = mapped_column(ForeignKey("skus.id"), nullable=False, index=True)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False)  # supplier | hub_transfer
    source_id: Mapped[str] = mapped_column(String(64), nullable=False)
    source_name: Mapped[str] = mapped_column(String(140), nullable=False)
    recommended_qty: Mapped[int] = mapped_column(Integer, nullable=False)
    estimated_cost: Mapped[float] = mapped_column(Float, nullable=False)
    estimated_eta_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    confidence_score: Mapped[float] = mapped_column(Float, nullable=False)
    stockout_probability: Mapped[float] = mapped_column(Float, nullable=False)
    urgency: Mapped[str] = mapped_column(String(24), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending")
    rationale: Mapped[str] = mapped_column(Text, nullable=False)
    alternatives: Mapped[list[dict[str, Any]]] = mapped_column(PortableJSON, nullable=False, default=list)
    dispatched_shipment_id: Mapped[str | None] = mapped_column(
        ForeignKey("shipments.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class AgentRun(Base):
    """Recorded Observe->Predict->Optimize->Act execution trace."""

    __tablename__ = "agent_runs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    trigger: Mapped[str] = mapped_column(String(64), nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    llm_used: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    steps: Mapped[list[dict[str, Any]]] = mapped_column(PortableJSON, nullable=False, default=list)
    recommendations_created: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    auto_dispatched_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)


class ExceptionCase(Base):
    """Operator-owned workflow for a live operational exception."""

    __tablename__ = "exception_cases"

    id: Mapped[str] = mapped_column(String(160), primary_key=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    subject_id: Mapped[str] = mapped_column(String(160), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(180), nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    evidence: Mapped[dict[str, Any]] = mapped_column(PortableJSON, nullable=False, default=dict)
    severity: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="open")
    assignee: Mapped[str | None] = mapped_column(String(80), nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    signal_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    last_signal_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    signal_cleared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    activities: Mapped[list["ExceptionActivity"]] = relationship(
        back_populates="case", order_by="ExceptionActivity.created_at", cascade="all, delete-orphan", lazy="selectin"
    )


class ExceptionActivity(Base):
    """Append-only record of an operator decision or explanatory note."""

    __tablename__ = "exception_activities"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    case_id: Mapped[str] = mapped_column(ForeignKey("exception_cases.id", ondelete="CASCADE"), nullable=False, index=True)
    type: Mapped[str] = mapped_column(String(32), nullable=False)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    assignee: Mapped[str | None] = mapped_column(String(80), nullable=True)
    from_status: Mapped[str | None] = mapped_column(String(24), nullable=True)
    to_status: Mapped[str | None] = mapped_column(String(24), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    case: Mapped[ExceptionCase] = relationship(back_populates="activities")


class AgentControlState(Base):
    """Persisted autopilot policy settings for the hybrid restock agent."""

    __tablename__ = "agent_control_state"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default="default")
    autopilot_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    autopilot_max_cost: Mapped[float] = mapped_column(Float, nullable=False, default=15000.0)
    autopilot_min_probability: Mapped[float] = mapped_column(Float, nullable=False, default=0.70)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
