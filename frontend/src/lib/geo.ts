import type {
  DashboardKPIs,
  HubLocation,
  RawDashboardResponse,
  RawHub,
  RawShipment,
  ShipmentStatus,
  ShipmentSummary,
} from './types'

const HUB_COORDS: Record<string, [number, number]> = {
  'HUB-SCR': [41.409, -75.6624], // Scranton, PA
  'HUB-NYC': [40.7128, -74.006], // New York, NY
  'HUB-STM': [41.0534, -73.5387], // Stamford, CT
  'HUB-UTC': [43.1009, -75.2327], // Utica, NY
  'HUB-BUF': [42.8864, -78.8784], // Buffalo, NY
}

function getHubCoords(hub: RawHub | undefined, fallbackId: string): [number, number] {
  if (hub && HUB_COORDS[hub.id]) return HUB_COORDS[hub.id]
  if (HUB_COORDS[fallbackId]) return HUB_COORDS[fallbackId]
  // Fallback projection from SVG map_x/map_y if unknown hub is ever added
  const x = hub?.map_x ?? 465
  const y = hub?.map_y ?? 255
  const lat = 44.2 - (y / 400) * 4.2
  const lng = -80.2 + (x / 940) * 7.6
  return [lat, lng]
}

function buildRouteWaypoints(start: [number, number], end: [number, number]): [number, number][] {
  const [lat1, lng1] = start
  const [lat2, lng2] = end
  const dLat = lat2 - lat1
  const dLng = lng2 - lng1
  // Add gentle corridor arc waypoints so routes follow clean curved corridors
  const mid1: [number, number] = [
    lat1 + dLat * 0.35 + dLng * 0.04,
    lng1 + dLng * 0.35 - dLat * 0.04,
  ]
  const mid2: [number, number] = [
    lat1 + dLat * 0.7 + dLng * 0.03,
    lng1 + dLng * 0.7 - dLat * 0.03,
  ]
  return [start, mid1, mid2, end]
}

function interpolateAlongRoute(
  route: [number, number][],
  progressPct: number
): [number, number] {
  if (route.length === 0) return [41.409, -75.6624]
  if (route.length === 1) return route[0]
  const ratio = Math.max(0, Math.min(1, progressPct / 100))
  const totalSegments = route.length - 1
  const scaled = ratio * totalSegments
  const idx = Math.min(totalSegments - 1, Math.floor(scaled))
  const localT = scaled - idx
  const [latA, lngA] = route[idx]
  const [latB, lngB] = route[idx + 1]
  return [latA + (latB - latA) * localT, lngA + (lngB - lngA) * localT]
}

function deriveStatus(raw: RawShipment): ShipmentStatus {
  if (raw.stage === 'Delivered') return 'delivered'
  if (raw.is_delayed === 1) return 'at_risk'
  if (raw.stage === 'Inspection / Hold') return 'hold'
  return 'on_time'
}

export function adaptDashboard(raw: RawDashboardResponse): {
  hubs: HubLocation[]
  shipments: ShipmentSummary[]
  kpis: DashboardKPIs
} {
  const hubMap = new Map<string, RawHub>(raw.hubs.map((h) => [h.id, h]))

  const hubs: HubLocation[] = raw.hubs.map((h) => {
    const [lat, lng] = getHubCoords(h, h.id)
    return { ...h, lat, lng }
  })

  const shipments: ShipmentSummary[] = raw.shipments.map((s) => {
    const originCoords = getHubCoords(hubMap.get(s.origin_hub_id), s.origin_hub_id)
    const destCoords = getHubCoords(hubMap.get(s.dest_hub_id), s.dest_hub_id)
    const route = buildRouteWaypoints(originCoords, destCoords)
    const [last_lat, last_lng] = interpolateAlongRoute(route, s.progress_pct)
    const status = deriveStatus(s)

    return {
      id: s.id,
      tracking_code: s.tracking_code,
      origin_hub_id: s.origin_hub_id,
      dest_hub_id: s.dest_hub_id,
      origin_code: s.origin_code,
      dest_code: s.dest_code,
      origin: `${s.origin_code} (${s.origin_city})`,
      destination: `${s.dest_code} (${s.dest_city})`,
      carrier: s.carrier,
      transport_mode: s.transport_mode,
      priority: s.priority,
      stage: s.stage,
      status,
      is_delayed: s.is_delayed === 1,
      delay_hours: s.delay_hours,
      delay_reason: s.delay_reason,
      progress_pct: s.progress_pct,
      sku_summary: s.sku_summary,
      total_units: s.total_units,
      weight_kg: s.weight_kg,
      dispatched_at: s.dispatched_at,
      due_at: s.scheduled_eta,
      eta: s.projected_eta,
      route,
      last_lat,
      last_lng,
      checkpoints: s.checkpoints ?? [],
    }
  })

  const total_promises = shipments.length
  const on_time = shipments.filter((s) => s.status === 'on_time').length
  const at_risk = shipments.filter((s) => s.status === 'at_risk').length
  const hold = shipments.filter((s) => s.status === 'hold').length
  const delivered = shipments.filter((s) => s.status === 'delivered').length

  return {
    hubs,
    shipments,
    kpis: {
      total_promises,
      on_time,
      at_risk,
      hold,
      delivered,
      promises_on_track_pct: raw.summary.on_time_rate_pct,
    },
  }
}
