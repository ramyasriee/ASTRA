import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DashboardPage } from '../pages/DashboardPage'
import type { DashboardResponse, ShipmentDetailResponse, ShipmentSummary } from '../lib/types'

class MockWebSocket {
  static instances: MockWebSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  url: string

  constructor(url: string) {
    this.url = url
    MockWebSocket.instances.push(this)
  }

  close() {
    this.onclose?.()
  }

  emitOpen() {
    this.onopen?.()
  }

  emitMessage(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) })
  }
}

const NOW_ISO = '2026-12-17T08:00:00.000Z'
const DUE_ISO = '2026-12-17T09:30:00.000Z'
const ETA_OK_ISO = '2026-12-17T09:00:00.000Z'
const ETA_LATE_ISO = '2026-12-17T11:00:00.000Z'

function makeShipment(overrides: Partial<ShipmentSummary> = {}): ShipmentSummary {
  return {
    id: 'SHP-101',
    order_id: 'ORD-5001',
    supplier_id: 'SUP-01',
    supplier_name: 'Peenya Paper & Pulp Hub',
    customer: 'Koramangala Tech Press',
    product: '20lb Copy Paper',
    quantity: 180,
    value: 9400,
    origin: 'Peenya, Bengaluru',
    destination: 'Electronic City, Bengaluru',
    route: [
      [13.0285, 77.5197],
      [12.8452, 77.6602],
    ],
    status: 'on_time',
    promise_status: 'on_time',
    due_at: DUE_ISO,
    eta: ETA_OK_ISO,
    last_lat: 13.0285,
    last_lng: 77.5197,
    last_event_at: NOW_ISO,
    ...overrides,
  }
}

const INITIAL_DASHBOARD: DashboardResponse = {
  simulated: true,
  kpis: {
    total_promises: 2,
    on_time: 2,
    at_risk: 0,
    silent: 0,
    delivered: 0,
    promises_on_track_pct: 100.0,
  },
  shipments: [
    makeShipment(),
    makeShipment({
      id: 'SHP-102',
      order_id: 'ORD-5002',
      customer: 'Whitefield IT Park Print Center',
      status: 'delivered',
      promise_status: 'delivered',
    }),
  ],
}

const DETAIL_101: ShipmentDetailResponse = {
  simulated: true,
  shipment: INITIAL_DASHBOARD.shipments[0],
  events: [
    {
      event_id: '11111111-1111-1111-1111-111111111111',
      shipment_id: 'SHP-101',
      type: 'dispatched',
      payload: { lat: 13.0285, lng: 77.5197 },
      occurred_at: NOW_ISO,
      received_at: NOW_ISO,
    },
  ],
}

describe('DashboardPage Control Room', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    MockWebSocket.instances = []
    ;(globalThis as unknown as { __mapFlyToCalls?: unknown[] }).__mapFlyToCalls = []
    vi.stubGlobal('WebSocket', MockWebSocket)

    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/shipments')) {
        return new Response(JSON.stringify(INITIAL_DASHBOARD), { status: 200 })
      }
      if (url.endsWith('/api/shipments/SHP-101')) {
        return new Response(JSON.stringify(DETAIL_101), { status: 200 })
      }
      if (url.includes('/api/chaos/delay/')) {
        return new Response(
          JSON.stringify({ action: 'delay', ingest_result: { shipment_status: 'at_risk' } }),
          { status: 200 }
        )
      }
      if (url.includes('/api/chaos/duplicate/')) {
        return new Response(
          JSON.stringify({ action: 'duplicate', ingest_result: { status: 'duplicate', applied: false } }),
          { status: 200 }
        )
      }
      if (url.endsWith('/api/chaos/reset')) {
        return new Response(JSON.stringify({ action: 'reset', total_shipments: 2 }), {
          status: 200,
        })
      }
      return new Response('Not Found', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('renders KPI, shipment cards, live WebSocket delay update, and drawer timeline', async () => {
    const user = userEvent.setup()
    render(<DashboardPage />)

    // Initial HTTP load renders header KPI and shipment cards
    expect(await screen.findByText('100.0%')).toBeInTheDocument()
    expect(screen.getByText('Koramangala Tech Press')).toBeInTheDocument()
    expect(screen.getByText('Simulated Feed')).toBeInTheDocument()

    // Connect WebSocket and receive live shipment_updated frame
    const ws = MockWebSocket.instances[0]
    act(() => {
      ws.emitOpen()
      ws.emitMessage({
        type: 'shipment_updated',
        simulated: true,
        shipment: makeShipment({ status: 'at_risk', eta: ETA_LATE_ISO }),
        kpis: {
          total_promises: 2,
          on_time: 1,
          at_risk: 1,
          silent: 0,
          delivered: 0,
          promises_on_track_pct: 50.0,
        },
      })
    })

    expect(await screen.findByText('50.0%')).toBeInTheDocument()
    expect(screen.getAllByText('AT RISK').length).toBeGreaterThanOrEqual(2)

    // Open detail drawer by clicking SHP-101 card
    await user.click(screen.getByText('Koramangala Tech Press'))
    expect(await screen.findByText('Append-Only Event Timeline')).toBeInTheDocument()
    expect(await screen.findByText('dispatched')).toBeInTheDocument()

    // Close drawer
    await user.click(screen.getByLabelText('Close drawer'))
    expect(screen.queryByText('Append-Only Event Timeline')).not.toBeInTheDocument()
  })

  it('triggers Chaos Panel actions, disables delay/silence on delivered shipments, and handles WS reconnect', async () => {
    const user = userEvent.setup()
    render(<DashboardPage />)

    expect(await screen.findByText('100.0%')).toBeInTheDocument()

    // Trigger Duplicate Event & Reset Demo
    await user.click(screen.getByRole('button', { name: /Send Duplicate Event/i }))
    expect(await screen.findByText(/Duplicate sent for SHP-101/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Reset Demo/i }))
    expect(await screen.findByText(/Demo reset:/i)).toBeInTheDocument()

    // Select delivered shipment SHP-102 -> Delay & Silence buttons must disable
    await user.selectOptions(screen.getByLabelText('Target shipment'), 'SHP-102')
    expect(screen.getByRole('button', { name: /Delay Truck/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Silence Truck/i })).toBeDisabled()

    // Simulate backend disconnect -> reconnect refetch
    const ws1 = MockWebSocket.instances[0]
    act(() => {
      ws1.emitOpen()
      ws1.close()
    })
    expect(await screen.findByText('Reconnecting...')).toBeInTheDocument()

    await waitFor(
      () => {
        expect(MockWebSocket.instances.length).toBeGreaterThan(1)
      },
      { timeout: 2500 }
    )
    const callsBeforeReconnect = fetchMock.mock.calls.filter((c) =>
      String(c[0]).endsWith('/api/shipments')
    ).length

    act(() => {
      MockWebSocket.instances[1].emitOpen()
    })

    await waitFor(() => {
      const callsAfterReconnect = fetchMock.mock.calls.filter((c) =>
        String(c[0]).endsWith('/api/shipments')
      ).length
      expect(callsAfterReconnect).toBeGreaterThan(callsBeforeReconnect)
    })
  })

  it('displays error banner when initial dashboard fetch fails', async () => {
    fetchMock.mockImplementationOnce(async () => new Response('Server down', { status: 500 }))
    render(<DashboardPage />)
    expect(await screen.findByText(/Backend unreachable/i)).toBeInTheDocument()
  })

  it('redirects map on shipment search and filters both list and map with toggle buttons', async () => {
    const user = userEvent.setup()
    render(<DashboardPage />)

    expect(await screen.findByText('100.0%')).toBeInTheDocument()
    // Both markers present initially on map
    expect(screen.getByLabelText('Shipment SHP-101')).toBeInTheDocument()
    expect(screen.getByLabelText('Shipment SHP-102')).toBeInTheDocument()

    // Filter toggle buttons show counts and filter both list & map markers
    await user.click(screen.getByRole('button', { name: 'Delivered (1)' }))
    expect(screen.queryByLabelText('Shipment SHP-101')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Shipment SHP-102')).toBeInTheDocument()
    expect(screen.queryByText('Koramangala Tech Press')).not.toBeInTheDocument()
    expect(screen.getByText('Whitefield IT Park Print Center')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'On Time (1)' }))
    expect(screen.getByLabelText('Shipment SHP-101')).toBeInTheDocument()
    expect(screen.queryByLabelText('Shipment SHP-102')).not.toBeInTheDocument()

    // Searching a specific shipment number switches back if needed and flies map to that truck
    const searchInput = screen.getByLabelText('Search shipment')
    await user.type(searchInput, 'SHP-102')
    expect(screen.getByLabelText('Shipment SHP-102')).toBeInTheDocument()
    expect(screen.queryByLabelText('Shipment SHP-101')).not.toBeInTheDocument()

    const flyCalls = (globalThis as unknown as { __mapFlyToCalls: Array<{ center: [number, number]; zoom: number }> }).__mapFlyToCalls
    expect(flyCalls.some((c) => c.center[0] === 77.5197 && c.center[1] === 13.0285 && c.zoom >= 11)).toBe(true)

    // Clearing search restores all markers and resets map view
    await user.click(screen.getByLabelText('Clear search'))
    expect(screen.getByLabelText('Shipment SHP-101')).toBeInTheDocument()
    expect(screen.getByLabelText('Shipment SHP-102')).toBeInTheDocument()
  })
})
