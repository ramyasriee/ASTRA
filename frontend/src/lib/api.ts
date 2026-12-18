import type {
  AskAgentResponse,
  DashboardResponse,
  ExceptionCase,
  ExceptionKind,
  ExceptionListResponse,
  ExceptionSeverity,
  ExceptionStatus,
  ExceptionUpdateRequest,
  HubCreateRequest,
  HubOut,
  HubUpdateRequest,
  InventoryDashboardResponse,
  LiveTrackingResponse,
  PhonePosition,
  ShipmentCreateRequest,
  ShipmentDetailResponse,
  ShipmentSummary,
  SupplierScorecardListResponse,
} from './types'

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

export class RequestTimeoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RequestTimeoutError'
  }
}

async function requestJson<T>(
  path: string,
  init?: RequestInit,
  { timeoutMs = 60000, timeoutMessage = 'The delivery service took too long to respond. Check whether the delivery appears in the list before trying again.' }: { timeoutMs?: number; timeoutMessage?: string } = {},
): Promise<T> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = () => controller.abort()
  if (init?.signal) {
    if (init.signal.aborted) controller.abort()
    else init.signal.addEventListener('abort', onAbort, { once: true })
  }
  let res: Response
  try {
    res = await fetch(`${getApiBaseUrl()}${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...init,
      signal: controller.signal,
    })
  } catch (error) {
    if (controller.signal.aborted) {
      if (init?.signal?.aborted) throw new DOMException('The request was cancelled.', 'AbortError')
      throw new RequestTimeoutError(timeoutMessage)
    }
    throw error
  } finally {
    window.clearTimeout(timeout)
    init?.signal?.removeEventListener('abort', onAbort)
  }
  if (!res.ok) {
    const text = await res.text()
    let message = text || `HTTP ${res.status}`
    try {
      const detail = JSON.parse(text).detail
      if (typeof detail === 'string') message = detail
    } catch { /* Non-JSON proxy/server error: retain the original response text. */ }
    throw new Error(message)
  }
  return res.json() as Promise<T>
}

export function fetchDashboard(): Promise<DashboardResponse> {
  return requestJson<DashboardResponse>('/api/shipments')
}

export function createShipment(body: ShipmentCreateRequest): Promise<ShipmentSummary> {
  return requestJson<ShipmentSummary>('/api/shipments', { method: 'POST', body: JSON.stringify(body) })
}

export function connectPhone(shipmentId: string, position: PhonePosition, signal?: AbortSignal): Promise<LiveTrackingResponse> {
  return requestJson(`/api/live/${encodeURIComponent(shipmentId)}/connect`, {
    method: 'POST', body: JSON.stringify(position), signal,
  })
}

export function sendPhonePing(shipmentId: string, position: PhonePosition, signal?: AbortSignal): Promise<LiveTrackingResponse> {
  return requestJson(`/api/live/${encodeURIComponent(shipmentId)}/ping`, {
    method: 'POST', body: JSON.stringify(position), signal,
  })
}

export function deliverPhoneShipment(shipmentId: string, position: PhonePosition): Promise<LiveTrackingResponse> {
  return requestJson(`/api/live/${encodeURIComponent(shipmentId)}/deliver`, {
    method: 'POST', body: JSON.stringify(position),
  })
}

export function releasePhone(shipmentId: string): Promise<ShipmentSummary> {
  return requestJson(`/api/live/${encodeURIComponent(shipmentId)}/release`, { method: 'POST' })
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

export function fetchSupplierScorecards(): Promise<SupplierScorecardListResponse> {
  return requestJson<SupplierScorecardListResponse>('/api/suppliers/scorecards', { cache: 'no-store' })
}

export function fetchExceptions(filters: { includeResolved?: boolean; kind?: ExceptionKind; severity?: ExceptionSeverity; status?: ExceptionStatus } = {}, signal?: AbortSignal): Promise<ExceptionListResponse> {
  const params = new URLSearchParams()
  if (filters.includeResolved) params.set('include_resolved', 'true')
  if (filters.kind) params.set('kind', filters.kind)
  if (filters.severity) params.set('severity', filters.severity)
  if (filters.status) params.set('status', filters.status)
  return requestJson<ExceptionListResponse>(`/api/exceptions${params.size ? `?${params}` : ''}`, { signal })
}

export function updateException(id: string, body: ExceptionUpdateRequest): Promise<ExceptionCase> {
  return requestJson<ExceptionCase>(`/api/exceptions/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) })
}

export function fetchInventoryDashboard(): Promise<InventoryDashboardResponse> {
  return requestJson<InventoryDashboardResponse>('/api/inventory')
}

export function createHub(body: HubCreateRequest): Promise<HubOut> {
  return requestJson<HubOut>('/api/hubs', { method: 'POST', body: JSON.stringify(body) })
}

export function updateHub(hubId: string, body: HubUpdateRequest): Promise<HubOut> {
  return requestJson<HubOut>(`/api/hubs/${encodeURIComponent(hubId)}`, { method: 'PATCH', body: JSON.stringify(body) })
}

export function deleteHub(hubId: string): Promise<HubOut> {
  return requestJson<HubOut>(`/api/hubs/${encodeURIComponent(hubId)}?cascade=true`, { method: 'DELETE' })
}

export function triggerRestockAgent(): Promise<{
  action: string
  run_id: string
  summary: string
  inventory: InventoryDashboardResponse
}> {
  return requestJson('/api/restocks/run', { method: 'POST' }, {
    timeoutMs: 90000,
    timeoutMessage: 'The stock check is taking longer than expected. Please try again in a moment; your inventory has not been reset.',
  })
}

export function approveRestock(
  recId: string,
  body?: { quantity?: number; source_id?: string }
): Promise<Record<string, unknown>> {
  return requestJson(`/api/restocks/${encodeURIComponent(recId)}/approve`, {
    method: 'POST',
    body: body ? JSON.stringify(body) : undefined,
  })
}

export function dismissRestock(recId: string): Promise<Record<string, unknown>> {
  return requestJson(`/api/restocks/${encodeURIComponent(recId)}/dismiss`, { method: 'POST' })
}

export function updateAutopilot(
  autopilot_enabled: boolean,
  autopilot_max_cost?: number
): Promise<{
  action: string
  autopilot_enabled: boolean
  autopilot_max_cost: number
  auto_dispatched_count: number
  inventory: InventoryDashboardResponse
}> {
  return requestJson('/api/agent/autopilot', {
    method: 'POST',
    body: JSON.stringify({ autopilot_enabled, autopilot_max_cost }),
  })
}

export function askOpsAgent(question: string): Promise<AskAgentResponse> {
  return requestJson<AskAgentResponse>('/api/agent/ask', {
    method: 'POST',
    body: JSON.stringify({ question }),
  })
}

export function chaosResume(id: string): Promise<Record<string, unknown>> {
  return requestJson(`/api/chaos/resume/${encodeURIComponent(id)}`, { method: 'POST' })
}

export function chaosDemandSurge(
  hub_id: string,
  sku_id: string,
  multiplier?: number
): Promise<Record<string, unknown>> {
  return requestJson('/api/chaos/demand-surge', {
    method: 'POST',
    body: JSON.stringify({ hub_id, sku_id, multiplier }),
  })
}

export function chaosSupplierOutage(supplier_id: string): Promise<Record<string, unknown>> {
  return requestJson(`/api/chaos/supplier-outage/${encodeURIComponent(supplier_id)}`, {
    method: 'POST',
  })
}
