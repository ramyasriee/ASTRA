import type { DashboardResponse, ShipmentDetailResponse } from './types'

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:8000'
const WS_BASE = (import.meta.env.VITE_WS_URL as string | undefined) || 'ws://localhost:8000/ws/live'

export function getWsUrl(): string {
  return WS_BASE
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json() as Promise<T>
}

export function fetchDashboard(): Promise<DashboardResponse> {
  return requestJson<DashboardResponse>('/api/shipments')
}

export function fetchShipmentDetail(id: string): Promise<ShipmentDetailResponse> {
  return requestJson<ShipmentDetailResponse>(`/api/shipments/${encodeURIComponent(id)}`)
}

export function chaosDelay(id: string): Promise<Record<string, unknown>> {
  return requestJson(`/api/chaos/delay/${encodeURIComponent(id)}`, { method: 'POST' })
}

export function chaosSilence(id: string): Promise<Record<string, unknown>> {
  return requestJson(`/api/chaos/silence/${encodeURIComponent(id)}`, { method: 'POST' })
}

export function chaosDuplicate(id: string): Promise<Record<string, unknown>> {
  return requestJson(`/api/chaos/duplicate/${encodeURIComponent(id)}`, { method: 'POST' })
}

export function chaosReset(): Promise<Record<string, unknown>> {
  return requestJson('/api/chaos/reset', { method: 'POST' })
}

export function updateSimulatorSpeed(speed: number): Promise<{ speed: number }> {
  return requestJson('/api/simulator/speed', {
    method: 'POST',
    body: JSON.stringify({ speed }),
  })
}
