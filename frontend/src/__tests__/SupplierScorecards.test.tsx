import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SupplierScorecards } from '../components/SupplierScorecards'
import type { SupplierHealthOut, SupplierScorecardListResponse } from '../lib/types'

const scorecards: SupplierScorecardListResponse = {
  suppliers: [{
    supplier_id: 'SUP-01', name: 'Peenya Paper & Pulp Hub', location: 'Peenya, Bengaluru',
    score: 96, on_time_delivery_pct: 100, deliveries_without_delay_pct: 80,
    completed_deliveries: 5, delivered_quantity: 100, average_lateness_minutes: 0,
    average_lead_time_minutes: 75, delay_incidents: 1, silence_incidents: 1,
    phone_deliveries: 1, simulated_deliveries: 4, unknown_telemetry_deliveries: 0, active_shipments: 2,
    current_delayed_shipments: 1, outage_active: false, current_dispatch_reliability: 0.82,
    score_explanation: 'Observed demo score: 80% on-time delivery rate + 20% completed deliveries without a recorded delay incident.',
    recent_deliveries: [{ shipment_id: 'SHP-101', destination: 'Electronic City', product: 'Copy Paper', quantity: 20, promised_at: '2026-12-17T09:00:00Z', delivered_at: '2026-12-17T09:00:00Z', on_time: true, lateness_minutes: 0, had_delay_incident: false, silence_incidents: 0, telemetry_source: 'phone' }],
  }, {
    supplier_id: 'SUP-02', name: 'Mysuru Paper Mills', location: 'Mysuru', score: null,
    on_time_delivery_pct: null, deliveries_without_delay_pct: null, completed_deliveries: 0,
    delivered_quantity: 0, average_lateness_minutes: null, average_lead_time_minutes: null,
    delay_incidents: 0, silence_incidents: 0, phone_deliveries: 0, simulated_deliveries: 0, unknown_telemetry_deliveries: 0,
    active_shipments: 1, current_delayed_shipments: 0, outage_active: false, current_dispatch_reliability: 0.94,
    score_explanation: 'No completed deliveries are recorded for this supplier yet.', recent_deliveries: [],
  }],
  methodology: '80% on-time delivery rate + 20% completed deliveries without a recorded delay incident.',
  includes_demo_data: true,
}

const supplierHealth: SupplierHealthOut[] = scorecards.suppliers.map((supplier) => ({
  supplier_id: supplier.supplier_id,
  name: supplier.name,
  location: supplier.location,
  lat: 0,
  lng: 0,
  outage_active: supplier.outage_active,
  effective_reliability: supplier.current_dispatch_reliability,
  active_shipments: supplier.active_shipments,
  delayed_shipments: supplier.current_delayed_shipments,
}))

describe('SupplierScorecards', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(scorecards), { status: 200 }))))
  afterEach(() => vi.unstubAllGlobals())

  it('shows historical performance separately from current risk and opens evidence', async () => {
    const user = userEvent.setup()
    const onSupplierOutage = vi.fn()
    render(<SupplierScorecards suppliers={supplierHealth} busy={false} onSupplierOutage={onSupplierOutage} />)
    expect(await screen.findByRole('heading', { name: 'Supplier scorecard' })).toBeInTheDocument()
    expect(screen.getByText('Not enough delivery history')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'View scorecard for Peenya Paper & Pulp Hub' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent('80% on-time delivery rate')
    expect(screen.getByText('Recent delivery evidence')).toBeInTheDocument()
    expect(screen.getByText('Phone GPS')).toBeInTheDocument()
    expect(screen.getByText('Current dispatch reliability')).toBeInTheDocument()
    expect(onSupplierOutage).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Close supplier scorecard' }))
    await user.click(screen.getByRole('button', { name: 'Demo: make Peenya Paper & Pulp Hub unavailable' }))
    expect(onSupplierOutage).toHaveBeenCalledWith('SUP-01')
  })

  it('does not present failed history requests as zero completed deliveries', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Unavailable', { status: 503 })))
    render(<SupplierScorecards suppliers={supplierHealth} busy={false} onSupplierOutage={vi.fn()} />)
    expect(await screen.findByText(/Supplier history could not be refreshed/)).toBeInTheDocument()
    expect(screen.getAllByText('Delivery history unavailable').length).toBeGreaterThan(0)
    expect(screen.queryByText('0 completed')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'View scorecard for Peenya Paper & Pulp Hub' })).toBeDisabled()
  })
})
