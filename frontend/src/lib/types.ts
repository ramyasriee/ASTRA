export type ShipmentStatus = 'on_time' | 'at_risk' | 'silent' | 'delivered'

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
