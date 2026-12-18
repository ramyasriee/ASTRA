import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ShipmentDrawer } from '../components/ShipmentDrawer'
import type { ShipmentSummary } from '../lib/types'

const shipment: ShipmentSummary = {
  id: 'SHP-101', order_id: 'ORD-5001', supplier_id: 'SUP-01', supplier_name: 'Peenya Paper & Pulp Hub',
  customer: 'Koramangala Tech Press', product: 'Copy Paper', quantity: 180, value: 9400,
  origin: 'Peenya', destination: 'Electronic City', route: [[13.0285, 77.5197], [12.8452, 77.6602]],
  status: 'on_time', promise_status: 'on_time', due_at: '2026-12-17T09:30:00Z', eta: '2026-12-17T09:00:00Z',
  last_lat: 13.0285, last_lng: 77.5197, last_event_at: '2026-12-17T08:00:00Z',
}

describe('ShipmentDrawer', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      shipment,
      simulated: true,
      events: Array.from({ length: 8 }, (_, index) => ({
        event_id: `event-${index}`, shipment_id: shipment.id, type: index === 0 ? 'dispatched' : 'gps_ping',
        payload: { lat: 12.9, lng: 77.5, accuracy_m: 18 }, occurred_at: `2026-12-17T08:0${index}:00Z`, received_at: `2026-12-17T08:0${index}:00Z`,
      })),
    }), { status: 200 })))
  })

  it('shows the accuracy recorded by a real phone GPS event', async () => {
    render(<ShipmentDrawer shipmentId={shipment.id} liveShipment={shipment} auditTick={0} onClose={vi.fn()} />)
    expect(await screen.findByText('Delivery started')).toBeInTheDocument()
    expect(screen.getAllByText(/accurate to about 18 metres/).length).toBeGreaterThan(0)
  })

  it('keeps the beginning of the journey and never displays raw coordinates or event payloads', async () => {
    render(<ShipmentDrawer shipmentId={shipment.id} liveShipment={shipment} auditTick={0} onClose={vi.fn()} />)
    expect(await screen.findByText('Delivery started')).toBeInTheDocument()
    expect(screen.getAllByText(/accurate to about 18 metres/).length).toBeGreaterThan(0)
    expect(document.body).not.toHaveTextContent('event-0')
    expect(document.body).not.toHaveTextContent('12.9000')
    expect(document.querySelector('pre')).not.toBeInTheDocument()
  })
})
