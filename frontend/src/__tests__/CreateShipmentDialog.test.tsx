import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreateShipmentDialog } from '../components/CreateShipmentDialog'
import { BrandMark } from '../components/BrandMark'
import type { InventoryDashboardResponse } from '../lib/types'

afterEach(() => cleanup())

const inventory: InventoryDashboardResponse = {
  simulated: true,
  kpis: { total_skus_tracked: 1, healthy_count: 1, watch_count: 0, critical_count: 0, stocked_out_count: 0, pending_restocks: 0, auto_dispatched_count: 0, total_at_risk_value: 0 },
  hubs: [{ id: 'HUB-ECITY', name: 'Electronic City South Hub', region: 'Bengaluru South', lat: 12.8452, lng: 77.6602, worst_risk_tier: 'healthy', at_risk_skus: 0, total_on_hand: 100 }],
  skus: [],
  suppliers: [{ supplier_id: 'SUP-01', name: 'Peenya Paper & Pulp Hub', location: 'Peenya', lat: 13.0285, lng: 77.5197, outage_active: false, effective_reliability: 1, active_shipments: 0, delayed_shipments: 0 }],
  items: [{ id: 'HUB-ECITY:SKU-COPY-20', hub_id: 'HUB-ECITY', hub_name: 'Electronic City South Hub', sku_id: 'SKU-COPY-20', sku_name: 'Copy Paper', unit: 'cases', unit_cost: 48, on_hand: 100, reserved: 0, available: 100, safety_stock: 10, reorder_point: 20, daily_burn_baseline: 10, demand_multiplier: 1, updated_at: '2026-12-17T08:00:00Z', forecast: { hub_id: 'HUB-ECITY', sku_id: 'SKU-COPY-20', hourly_burn_rate: 1, effective_daily_burn: 10, demand_volatility_daily: 1, runway_hours: 100, predicted_stockout_at: null, stockout_probability: 0, projected_deficit_units: 0, risk_tier: 'healthy', inbound_units: 0, delayed_inbound_units: 0, silent_inbound_units: 0, linked_shipment_ids: [], risk_drivers: [], forecast_curve: [] } }],
  recommendations: [], agent_runs: [], autopilot: { autopilot_enabled: false, autopilot_max_cost: 15000, autopilot_min_probability: 0.7, llm_provider_configured: null },
}

describe('New delivery dialog', () => {
  it('shows the driver link as soon as the order is created', async () => {
    const user = userEvent.setup()
    const onCreate = vi.fn(async () => ({ id: 'SHP-301', customer: 'RVCE', destination: 'RVCE, Bengaluru', product: 'Copy Paper', quantity: 25 }) as never)
    render(<CreateShipmentDialog inventory={inventory} busy={false} onClose={vi.fn()} onCreate={onCreate} />)
    await user.click(screen.getByRole('button', { name: 'Create delivery' }))
    expect(await screen.findByText('Delivery is ready')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open driver page' })).toHaveAttribute('href', `${window.location.origin}/driver/SHP-301`)
    expect(onCreate).toHaveBeenCalledOnce()
  })

  it('uses the supplied orange brand asset', () => {
    const { container } = render(<BrandMark />)
    expect(container.querySelector('img')).toHaveAttribute('src', '/papertrail-mark.svg')
  })
})
