import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DashboardPage } from '../pages/DashboardPage'
import type { DashboardResponse, ShipmentDetailResponse, ShipmentSummary } from '../lib/types'

class MockWebSocket {
  static instances: MockWebSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  url: string
  constructor(url: string) { this.url = url; MockWebSocket.instances.push(this) }
  close() { this.onclose?.() }
  emitOpen() { this.onopen?.() }
  emitMessage(payload: unknown) { this.onmessage?.({ data: JSON.stringify(payload) }) }
}

const NOW_ISO = '2026-12-17T08:00:00.000Z'
const DUE_ISO = '2026-12-17T09:30:00.000Z'
const ETA_OK_ISO = '2026-12-17T09:00:00.000Z'
const ETA_LATE_ISO = '2026-12-17T11:00:00.000Z'
function makeShipment(overrides: Partial<ShipmentSummary> = {}): ShipmentSummary {
  return {
    id: 'SHP-101', order_id: 'ORD-5001', supplier_id: 'SUP-01', supplier_name: 'Peenya Paper & Pulp Hub',
    customer: 'Koramangala Tech Press', product: '20lb Copy Paper', quantity: 180, value: 9400,
    origin: 'Peenya, Bengaluru', destination: 'Electronic City, Bengaluru', route: [[13.0285, 77.5197], [12.8452, 77.6602]],
    status: 'on_time', promise_status: 'on_time', due_at: DUE_ISO, eta: ETA_OK_ISO,
    last_lat: 13.0285, last_lng: 77.5197, last_event_at: NOW_ISO, ...overrides,
  }
}
const INITIAL_DASHBOARD: DashboardResponse = {
  simulated: true,
  kpis: { total_promises: 2, on_time: 2, at_risk: 0, silent: 0, delivered: 0, promises_on_track_pct: 100 },
  shipments: [makeShipment(), makeShipment({ id: 'SHP-102', order_id: 'ORD-5002', customer: 'Whitefield IT Park Print Center', status: 'delivered', promise_status: 'delivered' })],
}
const DETAIL_101: ShipmentDetailResponse = {
  simulated: true, shipment: INITIAL_DASHBOARD.shipments[0],
  events: [{ event_id: '11111111-1111-1111-1111-111111111111', shipment_id: 'SHP-101', type: 'dispatched', payload: { lat: 13.0285, lng: 77.5197 }, occurred_at: NOW_ISO, received_at: NOW_ISO }],
}

describe('DashboardPage delivery workspace', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  beforeEach(() => {
    MockWebSocket.instances = []
    ;(globalThis as unknown as { __mapFlyToCalls?: unknown[] }).__mapFlyToCalls = []
    vi.stubGlobal('WebSocket', MockWebSocket)
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches: query === '(min-width: 1280px)', addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/shipments')) return new Response(JSON.stringify(INITIAL_DASHBOARD), { status: 200 })
      if (url.endsWith('/api/shipments/SHP-101')) return new Response(JSON.stringify(DETAIL_101), { status: 200 })
      if (url.includes('/api/chaos/duplicate/')) return new Response(JSON.stringify({ applied: false }), { status: 200 })
      if (url.endsWith('/api/chaos/reset')) return new Response(JSON.stringify({ action: 'reset' }), { status: 200 })
      return new Response('Not Found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('shows plain-language live updates and a journey without raw logs or internal identifiers', async () => {
    const user = userEvent.setup()
    render(<DashboardPage />)
    expect(await screen.findByText(/100% on track/)).toBeInTheDocument()
    expect(await screen.findByText('Koramangala Tech Press')).toBeInTheDocument()
    expect(screen.getByText('Demo fleet')).toBeInTheDocument()
    expect(document.querySelector('.dashboard-grid')).not.toHaveClass('has-details')
    expect(document.querySelector('.brand-mark img')).toHaveAttribute('src', '/papertrail-mark.svg')
    const socket = MockWebSocket.instances[0]
    act(() => {
      socket.emitOpen()
      socket.emitMessage({ type: 'shipment_updated', simulated: true, shipment: makeShipment({ status: 'at_risk', eta: ETA_LATE_ISO }), kpis: { total_promises: 2, on_time: 1, at_risk: 1, silent: 0, delivered: 0, promises_on_track_pct: 50 } })
    })
    expect(await screen.findByText(/50% on track/)).toBeInTheDocument()
    await waitFor(() => expect(screen.getAllByText('May arrive late').length).toBeGreaterThanOrEqual(2))
    await user.click(screen.getByRole('button', { name: 'View delivery for Koramangala Tech Press' }))
    expect(await screen.findByText('Delivery journey')).toBeInTheDocument()
    expect(document.querySelector('.dashboard-grid')).toHaveClass('has-details')
    expect(await screen.findByText('Delivery started')).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('11111111-1111')
    expect(document.body).not.toHaveTextContent('"lat"')
    expect(document.body).not.toHaveTextContent('Append-Only')
    await user.click(screen.getByRole('button', { name: 'Close delivery details' }))
    await waitFor(() => expect(document.querySelector('.shipment-detail-backdrop')).not.toBeInTheDocument())
    expect(document.querySelector('.dashboard-grid')).not.toHaveClass('has-details')
  })

  it('keeps scenario actions behind the collapsed panel and preserves reconnect behavior', async () => {
    const user = userEvent.setup()
    render(<DashboardPage />)
    await screen.findByRole('button', { name: 'View delivery for Koramangala Tech Press' })
    expect(document.querySelector('details')?.open).toBe(false)
    await user.click(screen.getByText('Demo scenarios'))
    await user.click(screen.getByRole('button', { name: /Test duplicate protection/i }))
    expect(await screen.findByText(/Duplicate protection checked/i)).toBeInTheDocument()
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: /Reset demo/i }))
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('added warehouses'))
    expect(await screen.findByText(/Demo reset. Your added warehouses were kept./i)).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Target shipment'), 'SHP-102')
    expect(screen.getByRole('button', { name: /Simulate a delay/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Pause location updates/i })).toBeDisabled()
    const socket = MockWebSocket.instances[0]
    act(() => { socket.emitOpen(); socket.close() })
    expect(await screen.findByText('Reconnecting…')).toBeInTheDocument()
    await waitFor(() => expect(MockWebSocket.instances.length).toBeGreaterThan(1), { timeout: 2500 })
    const before = fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/api/shipments')).length
    act(() => MockWebSocket.instances[1].emitOpen())
    await waitFor(() => expect(fetchMock.mock.calls.filter((call) => String(call[0]).endsWith('/api/shipments')).length).toBeGreaterThan(before))
  })

  it('opens the exception workspace and follows a case back to delivery evidence', async () => {
    const user = userEvent.setup()
    const exception = {
      id: 'EXC-SHIPMENT-SHP-101', kind: 'shipment', subject_id: 'SHP-101', title: 'Koramangala Tech Press: delivery at risk', summary: 'SHP-101 may miss its promised arrival.', evidence: { Shipment: 'SHP-101' },
      severity: 'high', status: 'open', assignee: null, version: 1, signal_active: true, first_seen_at: NOW_ISO, last_signal_at: NOW_ISO, signal_cleared_at: null, updated_at: NOW_ISO, resolved_at: null,
      shipment_id: 'SHP-101', hub_id: null, sku_id: null, supplier_id: null, activities: [],
    }
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/shipments')) return new Response(JSON.stringify(INITIAL_DASHBOARD), { status: 200 })
      if (url.endsWith('/api/shipments/SHP-101')) return new Response(JSON.stringify(DETAIL_101), { status: 200 })
      if (url.startsWith('http://localhost:8000/api/exceptions')) return new Response(JSON.stringify({ exceptions: [exception], summary: { open: 1, in_progress: 0, resolved: 0, critical: 0 }, generated_at: NOW_ISO }), { status: 200 })
      return new Response('Not Found', { status: 404 })
    })
    render(<DashboardPage />)
    await user.click(await screen.findByRole('tab', { name: /Exceptions/ }))
    expect(await screen.findByRole('heading', { name: 'Exception resolution' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Exceptions/ })).toHaveTextContent('1')
    await user.click(screen.getByRole('button', { name: 'View delivery evidence' }))
    expect(await screen.findByText('Delivery journey')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Shipment tracking' })).toHaveAttribute('aria-selected', 'true')
  })

  it('shows a useful connection message without a server error dump', async () => {
    fetchMock.mockImplementationOnce(async () => new Response('Server down', { status: 500 }))
    render(<DashboardPage />)
    expect(await screen.findByText(/can’t reach the delivery service/i)).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('Server down')
  })

  it('filters delivery cards and map markers together', async () => {
    const user = userEvent.setup()
    render(<DashboardPage />)
    await screen.findByLabelText('Delivery for Koramangala Tech Press')
    await user.click(screen.getByRole('button', { name: 'Delivered 1' }))
    expect(screen.queryByLabelText('Delivery for Koramangala Tech Press')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Delivery for Whitefield IT Park Print Center')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'On the way 1' }))
    expect(screen.getByLabelText('Delivery for Koramangala Tech Press')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Search shipment'), 'SHP-102')
    expect(screen.getByLabelText('Delivery for Whitefield IT Park Print Center')).toBeInTheDocument()
    const calls = (globalThis as unknown as { __mapFlyToCalls: Array<{ center: [number, number]; zoom: number }> }).__mapFlyToCalls
    expect(calls.some((call) => call.center[0] === 77.5197 && call.center[1] === 13.0285)).toBe(true)
    await user.click(screen.getByLabelText('Clear search'))
    expect(screen.getByLabelText('Delivery for Koramangala Tech Press')).toBeInTheDocument()
  })

  it('opens the stock workspace and supports resuming a silent delivery', async () => {
    const user = userEvent.setup()
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/shipments')) return new Response(JSON.stringify({ ...INITIAL_DASHBOARD, shipments: [makeShipment({ status: 'silent', hub_id: 'HUB-ECITY', sku_id: 'SKU-COPY-20' }), INITIAL_DASHBOARD.shipments[1]] }), { status: 200 })
      if (url.endsWith('/api/inventory')) return new Response(JSON.stringify({
        simulated: true, kpis: { total_skus_tracked: 1, healthy_count: 0, watch_count: 0, critical_count: 1, stocked_out_count: 0, pending_restocks: 1, auto_dispatched_count: 0, total_at_risk_value: 2400 },
        hubs: [{ id: 'HUB-ECITY', name: 'Electronic City South Hub', region: 'Bengaluru South', lat: 12.8452, lng: 77.6602, worst_risk_tier: 'critical', at_risk_skus: 1, total_on_hand: 100 }], skus: [], suppliers: [], items: [], recommendations: [], agent_runs: [],
        autopilot: { autopilot_enabled: false, autopilot_max_cost: 15000, autopilot_min_probability: 0.7, llm_provider_configured: null },
      }), { status: 200 })
      if (url.includes('/api/chaos/resume/')) return new Response(JSON.stringify({ action: 'resume' }), { status: 200 })
      return new Response('Not Found', { status: 404 })
    })
    render(<DashboardPage />)
    await screen.findByLabelText('Warehouse Electronic City South Hub')
    await user.click(screen.getByText('Demo scenarios'))
    await user.click(screen.getByRole('button', { name: /Resume movement/i }))
    expect(await screen.findByText(/Movement resumed for Koramangala Tech Press/i)).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: /Stock & restocking/i }))
    expect(await screen.findByText('Stock by warehouse')).toBeInTheDocument()
  })
})
