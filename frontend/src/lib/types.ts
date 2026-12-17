export type ShipmentStatus = 'on_time' | 'at_risk' | 'hold' | 'delivered'

export interface RawHub {
  id: string
  code: string
  name: string
  city: string
  state: string
  region: string
  map_x: number
  map_y: number
  capacity_units: number
  active_docks: number
  total_docks: number
  manager: string
  status: string
  used_units?: number
  utilization_pct?: number
}

export interface RawCheckpoint {
  label: string
  done: boolean
  time: string
}

export interface RawShipment {
  id: string
  tracking_code: string
  origin_hub_id: string
  dest_hub_id: string
  origin_code: string
  origin_city: string
  dest_code: string
  dest_city: string
  carrier: string
  transport_mode: string
  priority: string
  stage: string
  is_delayed: number
  delay_hours: number
  delay_reason: string
  progress_pct: number
  sku_summary: string
  total_units: number
  weight_kg: number
  dispatched_at: string
  scheduled_eta: string
  projected_eta: string
  checkpoints: RawCheckpoint[]
}

export interface RawAlert {
  id: number
  severity: string
  title: string
  message: string
  shipment_id: string | null
  resolved: number
  created_at: string
}

export interface RawEvent {
  id: number
  level: string
  shipment_id: string | null
  message: string
  created_at: string
}

export interface RawDashboardSummary {
  active_shipments: number
  total_shipments: number
  delivered_shipments: number
  delayed_shipments: number
  on_time_rate_pct: number
  avg_transit_hrs: number
  pending_transfers: number
  low_stock_alerts: number
  total_inventory_value: number
}

export interface RawDashboardResponse {
  summary: RawDashboardSummary
  hubs: RawHub[]
  shipments: RawShipment[]
  alerts: RawAlert[]
  events: RawEvent[]
}

export interface HubLocation extends RawHub {
  lat: number
  lng: number
}

export interface ShipmentSummary {
  id: string
  tracking_code: string
  origin_hub_id: string
  dest_hub_id: string
  origin_code: string
  dest_code: string
  origin: string
  destination: string
  carrier: string
  transport_mode: string
  priority: string
  stage: string
  status: ShipmentStatus
  is_delayed: boolean
  delay_hours: number
  delay_reason: string
  progress_pct: number
  sku_summary: string
  total_units: number
  weight_kg: number
  dispatched_at: string
  due_at: string
  eta: string
  route: [number, number][]
  last_lat: number
  last_lng: number
  checkpoints: RawCheckpoint[]
}

export interface DashboardKPIs {
  total_promises: number
  on_time: number
  at_risk: number
  hold: number
  delivered: number
  promises_on_track_pct: number
}

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting'
