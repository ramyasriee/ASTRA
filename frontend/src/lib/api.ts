import type { DashboardResponse, ShipmentDetailResponse } from './types'

export function resolveApiBaseUrl(explicitApiUrl?: string): string {
  const trimmed = explicitApiUrl?.trim()
  if (trimmed) {
    return trimmed.replace(/\/+$/, '')
  }
  if (typeof window !== 'undefined' && window.location?.hostname) {
    return `${window.location.protocol}//${window.location.hostname}:8000`
  }
  return 'http://localhost:8000'
}

export function deriveWsUrl(apiBaseUrl: string, explicitWsUrl?: string): string {
  const trimmedWs = explicitWsUrl?.trim()
  if (trimmedWs) {
    return trimmedWs
  }
  const normalizedApi = apiBaseUrl.replace(/\/+$/, '')
  const wsOrigin = normalizedApi.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:')
  return `${wsOrigin}/ws/live`
}

export function getApiBaseUrl(): string {
  return resolveApiBaseUrl(import.meta.env.VITE_API_URL as string | undefined)
}

export function getWsUrl(): string {
  return deriveWsUrl(getApiBaseUrl(), import.meta.env.VITE_WS_URL as string | undefined)
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getApiBaseUrl()}${path}`, {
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
