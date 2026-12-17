import type { RawDashboardResponse } from './types'

export interface NewShipmentPayload {
  origin_hub_id: string
  dest_hub_id: string
  carrier: string
  transport_mode: string
  priority: string
  sku_summary: string
  total_units: number
  eta_hours: number
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string' ? payload.error : `HTTP ${res.status}`
    )
  }
  return payload as T
}

export function fetchDashboard(): Promise<RawDashboardResponse> {
  return requestJson<RawDashboardResponse>('/api/dashboard')
}

export function pulseTelemetry(): Promise<Record<string, unknown>> {
  return requestJson('/api/pulse', { method: 'POST', body: '{}' })
}

export function simulateDisruption(): Promise<Record<string, unknown>> {
  return requestJson('/api/simulate-disruption', { method: 'POST', body: '{}' })
}

export function resetDemo(): Promise<Record<string, unknown>> {
  return requestJson('/api/reset-demo', { method: 'POST', body: '{}' })
}

export function mutateShipment(
  id: string,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  return requestJson(`/api/shipments/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function createShipment(
  payload: NewShipmentPayload
): Promise<Record<string, unknown>> {
  return requestJson('/api/shipments', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function resolveAlert(alertId: number): Promise<Record<string, unknown>> {
  return requestJson(`/api/alerts/${alertId}/resolve`, {
    method: 'POST',
    body: '{}',
  })
}
