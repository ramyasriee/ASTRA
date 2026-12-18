import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DriverPage, driverShipmentId } from '../pages/DriverPage'
import type { LiveTrackingResponse, ShipmentDetailResponse, ShipmentSummary } from '../lib/types'

const shipment: ShipmentSummary = {
  id: 'SHP-301', order_id: 'ORD-LIVE-1', supplier_id: 'SUP-03', supplier_name: 'Test Supplier',
  customer: 'RVCE Live Demo Customer', product: 'Copy Paper', quantity: 25, value: 1200,
  origin: 'Bommasandra', destination: 'RVCE, Bengaluru', route: [[12.817, 77.6904], [12.9237, 77.4987]],
  status: 'on_time', promise_status: 'on_time', due_at: '2026-12-17T20:00:00Z', eta: '2026-12-17T19:00:00Z',
  last_lat: 12.817, last_lng: 77.6904, last_event_at: '2026-12-17T17:00:00Z', telemetry_source: 'simulated',
}

function response(shipmentData = shipment): LiveTrackingResponse {
  return { shipment: shipmentData, ingest_status: 'accepted', remaining_km: 18.4 }
}

const fix: GeolocationPosition = {
  coords: {
    latitude: 12.9, longitude: 77.5, accuracy: 12, altitude: null, altitudeAccuracy: null,
    heading: null, speed: null, toJSON: () => ({}),
  },
  timestamp: 1781810000000, toJSON: () => ({}),
}

describe('DriverPage real phone telemetry', () => {
  const watchPosition = vi.fn(() => 42)
  const getCurrentPosition = vi.fn()
  const clearWatch = vi.fn()
  let fetchMock: ReturnType<typeof vi.fn>
  let fixSequence = 0

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('navigator', {
      geolocation: { getCurrentPosition, watchPosition, clearWatch },
    })
    fixSequence = 0
    getCurrentPosition.mockImplementation((success: PositionCallback) => success({
      ...fix, timestamp: Date.now() + (fixSequence++) * 5000,
    }))
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/api/shipments/SHP-301')) {
        const detail: ShipmentDetailResponse = { simulated: true, shipment, events: [] }
        return new Response(JSON.stringify(detail), { status: 200 })
      }
      if (url.endsWith('/connect')) {
        expect(init?.method).toBe('POST')
        expect(JSON.parse(String(init?.body))).toMatchObject({ lat: 12.9, lng: 77.5, accuracy: 12 })
        return new Response(JSON.stringify(response({ ...shipment, telemetry_source: 'phone', device_label: 'Judge phone' })), { status: 200 })
      }
      if (url.endsWith('/deliver')) {
        return new Response(JSON.stringify(response({ ...shipment, telemetry_source: 'phone', status: 'delivered' })), { status: 200 })
      }
      return new Response(JSON.stringify(response({ ...shipment, telemetry_source: 'phone' })), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('connects a real GPS fix to the direct shipment URL and starts watching location', async () => {
    const user = userEvent.setup()
    render(<DriverPage shipmentId="SHP-301" />)
    await user.type(await screen.findByLabelText('Your name or phone name'), 'Judge phone')
    await user.click(screen.getByRole('button', { name: /Start delivery/i }))

    expect(await screen.findByText('Location sharing is on')).toBeInTheDocument()
    expect(watchPosition).toHaveBeenCalled()
    expect(fetchMock.mock.calls.some((call) => String(call[0]).endsWith('/connect'))).toBe(true)
    expect(screen.getByText(/18.4 km remaining/)).toBeInTheDocument()
    expect(screen.getByText(/accurate to about 12 metres/)).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('12.90000, 77.50000')
    expect(document.body).not.toHaveTextContent('OSRM')

    await user.click(screen.getByRole('button', { name: /Pause location sharing/i }))
    expect(clearWatch).toHaveBeenCalledWith(42)
  })

  it('confirms delivery and credits stock using the existing backend flow', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(<DriverPage shipmentId="SHP-301" />)
    await user.click(await screen.findByRole('button', { name: /Start delivery/i }))
    await user.click(await screen.findByRole('button', { name: /Confirm delivery/i }))
    expect(await screen.findByText('Delivery complete')).toBeInTheDocument()
    expect(screen.getByText(/destination stock has been updated/i)).toBeInTheDocument()
    expect(fetchMock.mock.calls.some((call) => String(call[0]).endsWith('/deliver'))).toBe(true)
  })

  it('shows actionable guidance when location permission is denied', async () => {
    getCurrentPosition.mockImplementation((_success: PositionCallback, failure: PositionErrorCallback) => failure({
      code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3,
    }))
    const user = userEvent.setup()
    render(<DriverPage shipmentId="SHP-301" />)
    await user.click(await screen.findByRole('button', { name: /Start delivery/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Location permission is needed/i)
    expect(watchPosition).not.toHaveBeenCalled()
  })

  it('stops retrying after an operator disconnect and requires explicit reconnection', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    let disconnected = false
    let connectCount = 0
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/api/shipments/SHP-301')) {
        return new Response(JSON.stringify({ simulated: true, shipment, events: [] }), { status: 200 })
      }
      if (url.endsWith('/connect')) {
        connectCount += 1
        disconnected = false
        return new Response(JSON.stringify(response({ ...shipment, telemetry_source: 'phone' })), { status: 200 })
      }
      if (url.endsWith('/ping')) {
        if (disconnected) return new Response(JSON.stringify({ detail: 'Shipment SHP-301 has no connected phone' }), { status: 409 })
        return new Response(JSON.stringify(response({ ...shipment, telemetry_source: 'phone' })), { status: 200 })
      }
      return new Response('Not Found', { status: 404 })
    })
    render(<DriverPage shipmentId="SHP-301" />)
    await user.click(await screen.findByRole('button', { name: /Start delivery/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Pause location sharing/i })).toBeEnabled())
    expect(connectCount).toBe(1)
    disconnected = true

    await vi.advanceTimersByTimeAsync(10500)
    await screen.findByRole('button', { name: /Reconnect my phone/i })
    expect(screen.getByRole('alert')).toHaveTextContent(/disconnected by the delivery team/i)
    expect(connectCount).toBe(1)

    await vi.advanceTimersByTimeAsync(20000)
    expect(connectCount).toBe(1)
    await user.click(screen.getByRole('button', { name: /Reconnect my phone/i }))
    await waitFor(() => expect(connectCount).toBe(2))
    vi.useRealTimers()
  })

  it('uploads a new GPS fix instead of resending the last location', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const nextFix: GeolocationPosition = {
      ...fix,
      coords: { ...fix.coords, latitude: 12.901, longitude: 77.501, toJSON: () => ({}) },
      timestamp: Date.now() + 5000,
    }
    render(<DriverPage shipmentId="SHP-301" />)
    await user.click(await screen.findByRole('button', { name: /Start delivery/i }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Pause location sharing/i })).toBeEnabled())
    await vi.advanceTimersByTimeAsync(5000)
    expect(getCurrentPosition).toHaveBeenCalledTimes(2)
    getCurrentPosition.mock.calls[1][0](nextFix)
    await waitFor(() => expect(fetchMock.mock.calls.some((call) =>
      String(call[0]).endsWith('/ping') && JSON.parse(String(call[1]?.body)).lat === 12.901
    )).toBe(true))
    vi.useRealTimers()
  })

  it('parses only direct driver URLs', () => {
    expect(driverShipmentId('/driver/SHP-301')).toBe('SHP-301')
    expect(driverShipmentId('/driver/SHP-301/')).toBe('SHP-301')
    expect(driverShipmentId('/driver')).toBeNull()
    expect(driverShipmentId('/')).toBeNull()
  })

  it('retains the shipment and shows retry guidance if the backend is waking', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/shipments/SHP-301')) {
        return new Response(JSON.stringify({ simulated: true, shipment, events: [] }), { status: 200 })
      }
      return new Response('cold start', { status: 503 })
    })
    const user = userEvent.setup()
    render(<DriverPage shipmentId="SHP-301" />)
    await user.click(await screen.findByRole('button', { name: /Start delivery/i }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/keep trying/i))
    expect(screen.getByRole('alert')).not.toHaveTextContent('cold start')
  })
})
