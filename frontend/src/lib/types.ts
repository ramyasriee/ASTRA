export type ShipmentStatus = 'on_time' | 'at_risk' | 'silent' | 'delivered'
export type ShipmentKind = 'customer_delivery' | 'supplier_restock' | 'hub_transfer'
export type TelemetrySource = 'simulated' | 'phone'
export type RiskTier = 'healthy' | 'watch' | 'critical' | 'stocked_out'

export interface ShipmentSummary {
  id: string
  order_id: string
  supplier_id: string
  supplier_name: string
  customer: string
  product: string
  quantity: number
  value: number
  origin: string
  destination: string
  route: [number, number][]
  status: ShipmentStatus
  promise_status: string
  due_at: string
  eta: string
  last_lat: number
  last_lng: number
  last_event_at: string | null
  shipment_kind?: ShipmentKind
  hub_id?: string | null
  sku_id?: string | null
  telemetry_source?: TelemetrySource
  device_label?: string | null
  gps_accuracy_m?: number | null
  destination_lat?: number | null
  destination_lng?: number | null
  route_provider?: 'osrm_road_estimate' | 'straight_line_fallback'
  route_distance_km?: number | null
  route_duration_seconds?: number | null
  route_calculated_at?: string | null
}

export interface ShipmentCreateRequest {
  customer: string
  hub_id: string
  sku_id: string
  quantity: number
  destination_lat: number
  destination_lng: number
  destination: string
  supplier_id?: string
  promised_in_minutes: number
}

export interface LiveTrackingResponse {
  shipment: ShipmentSummary
  ingest_status: string | null
  remaining_km: number | null
}

export interface PhonePosition {
  lat: number
  lng: number
  accuracy: number
  client_time: string
  device_label: string
}

export interface DashboardKPIs {
  total_promises: number
  on_time: number
  at_risk: number
  silent: number
  delivered: number
  promises_on_track_pct: number
}

export interface DashboardResponse {
  simulated: boolean
  kpis: DashboardKPIs
  shipments: ShipmentSummary[]
}

export interface ShipmentEvent {
  event_id: string
  shipment_id: string
  type: string
  payload: Record<string, unknown>
  occurred_at: string
  received_at: string
}

export interface ShipmentDetailResponse {
  simulated: boolean
  shipment: ShipmentSummary
  events: ShipmentEvent[]
}

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting'

export interface HubOut {
  id: string
  name: string
  region: string
  lat: number
  lng: number
  worst_risk_tier: RiskTier
  at_risk_skus: number
  total_on_hand: number
  active?: boolean
  custom?: boolean
  can_delete?: boolean
}

export interface HubCreateRequest {
  id: string
  name: string
  region: string
  lat: number
  lng: number
  sku_id: string
  on_hand: number
  reserved: number
  daily_burn_baseline: number
}

export interface HubUpdateRequest {
  name?: string
  region?: string
  lat?: number
  lng?: number
  active?: boolean
}

export interface SKUOut {
  id: string
  name: string
  category: string
  unit: string
  unit_cost: number
  pack_size: number
  lead_time_hours: number
}

export interface SupplierHealthOut {
  supplier_id: string
  name: string
  location: string
  lat: number
  lng: number
  outage_active: boolean
  effective_reliability: number
  active_shipments: number
  delayed_shipments: number
}

export interface SupplierDeliveryEvidence {
  shipment_id: string
  destination: string
  product: string
  quantity: number
  promised_at: string
  delivered_at: string
  on_time: boolean
  lateness_minutes: number
  had_delay_incident: boolean
  silence_incidents: number
  telemetry_source: 'phone' | 'simulated' | 'mixed' | 'unknown'
}

export interface SupplierScorecard {
  supplier_id: string
  name: string
  location: string
  score: number | null
  on_time_delivery_pct: number | null
  deliveries_without_delay_pct: number | null
  completed_deliveries: number
  delivered_quantity: number
  average_lateness_minutes: number | null
  average_lead_time_minutes: number | null
  delay_incidents: number
  silence_incidents: number
  phone_deliveries: number
  simulated_deliveries: number
  unknown_telemetry_deliveries: number
  active_shipments: number
  current_delayed_shipments: number
  outage_active: boolean
  current_dispatch_reliability: number
  recent_deliveries: SupplierDeliveryEvidence[]
  score_explanation: string
}

export interface SupplierScorecardListResponse {
  suppliers: SupplierScorecard[]
  methodology: string
  includes_demo_data: boolean
}

export type ExceptionKind = 'shipment' | 'inventory' | 'supplier'
export type ExceptionStatus = 'open' | 'in_progress' | 'resolved'
export type ExceptionSeverity = 'critical' | 'high' | 'medium'

export interface ExceptionActivity {
  id: number
  type: string
  note: string | null
  assignee: string | null
  from_status: ExceptionStatus | null
  to_status: ExceptionStatus | null
  created_at: string
}

export interface ExceptionCase {
  id: string
  kind: ExceptionKind
  subject_id: string
  title: string
  summary: string
  evidence: Record<string, string | number | string[]>
  severity: ExceptionSeverity
  status: ExceptionStatus
  assignee: string | null
  version: number
  signal_active: boolean
  first_seen_at: string
  last_signal_at: string
  signal_cleared_at: string | null
  updated_at: string
  resolved_at: string | null
  shipment_id: string | null
  hub_id: string | null
  sku_id: string | null
  supplier_id: string | null
  activities: ExceptionActivity[]
}

export interface ExceptionListResponse {
  exceptions: ExceptionCase[]
  summary: { open: number; in_progress: number; resolved: number; critical: number }
  generated_at: string
}

export interface ExceptionUpdateRequest {
  expected_version: number
  status?: ExceptionStatus
  assignee?: string
  note?: string
}

export interface ForecastPoint {
  hour_offset: number
  label: string
  p50_stock: number
  p90_stock: number
  safety_stock: number
  reorder_point: number
  inbound_arrival_units: number
}

export interface InventoryForecastOut {
  hub_id: string
  sku_id: string
  history_days?: number
  cold_start?: boolean
  hourly_burn_rate: number
  effective_daily_burn: number
  demand_volatility_daily: number
  runway_hours: number
  predicted_stockout_at: string | null
  stockout_probability: number
  projected_deficit_units: number
  risk_tier: RiskTier
  inbound_units: number
  delayed_inbound_units: number
  silent_inbound_units: number
  linked_shipment_ids: string[]
  risk_drivers: string[]
  forecast_curve: ForecastPoint[]
}

export interface InventoryItemOut {
  id: string
  hub_id: string
  hub_name: string
  sku_id: string
  sku_name: string
  unit: string
  unit_cost: number
  on_hand: number
  reserved: number
  available: number
  safety_stock: number
  reorder_point: number
  daily_burn_baseline: number
  demand_multiplier: number
  updated_at: string
  forecast: InventoryForecastOut
}

export interface InventoryKPIs {
  total_skus_tracked: number
  healthy_count: number
  watch_count: number
  critical_count: number
  stocked_out_count: number
  pending_restocks: number
  auto_dispatched_count: number
  total_at_risk_value: number
}

export interface SourcingOptionOut {
  source_type: 'supplier' | 'hub_transfer' | string
  source_id: string
  source_name: string
  estimated_cost: number
  estimated_eta_minutes: number
  reliability_score: number
  score: number
  note: string
}

export interface RestockRecommendationOut {
  id: string
  hub_id: string
  hub_name: string
  sku_id: string
  sku_name: string
  source_type: 'supplier' | 'hub_transfer' | string
  source_id: string
  source_name: string
  recommended_qty: number
  estimated_cost: number
  estimated_eta_minutes: number
  confidence_score: number
  stockout_probability: number
  urgency: 'critical' | 'high' | 'medium' | string
  status: 'pending' | 'approved' | 'auto_dispatched' | 'dismissed' | 'fulfilled' | 'resolved' | string
  rationale: string
  alternatives: SourcingOptionOut[]
  dispatched_shipment_id: string | null
  created_at: string
  resolved_at: string | null
}

export interface AgentStepOut {
  phase: string
  tool: string
  detail: string
}

export interface AgentRunOut {
  id: string
  trigger: string
  summary: string
  llm_used: boolean
  steps: AgentStepOut[]
  recommendations_created: number
  auto_dispatched_count: number
  created_at: string
}

export interface AutopilotConfigOut {
  autopilot_enabled: boolean
  autopilot_max_cost: number
  autopilot_min_probability: number
  llm_provider_configured: string | null
}

export interface InventoryDashboardResponse {
  simulated: boolean
  kpis: InventoryKPIs
  hubs: HubOut[]
  skus: SKUOut[]
  suppliers: SupplierHealthOut[]
  items: InventoryItemOut[]
  recommendations: RestockRecommendationOut[]
  agent_runs: AgentRunOut[]
  autopilot: AutopilotConfigOut
}

export interface AskAgentResponse {
  question: string
  answer: string
  llm_used: boolean
  provider: string | null
  referenced_hubs: string[]
  referenced_shipments: string[]
}
