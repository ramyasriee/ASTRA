import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InventoryPredictorView } from '../components/InventoryPredictorView'
import type { InventoryDashboardResponse } from '../lib/types'

const SAMPLE_INVENTORY: InventoryDashboardResponse = {
  simulated: true,
  kpis: {
    total_skus_tracked: 2,
    healthy_count: 1,
    watch_count: 0,
    critical_count: 1,
    stocked_out_count: 0,
    pending_restocks: 1,
    auto_dispatched_count: 0,
    total_at_risk_value: 3840,
  },
  hubs: [
    {
      id: 'HUB-ECITY',
      name: 'Electronic City South Hub',
      region: 'Bengaluru South',
      lat: 12.8452,
      lng: 77.6602,
      worst_risk_tier: 'critical',
      at_risk_skus: 1,
      total_on_hand: 135,
    },
    {
      id: 'HUB-CENTRAL',
      name: 'MG Road & Majestic Central Hub',
      region: 'Bengaluru Central',
      lat: 12.9756,
      lng: 77.6066,
      worst_risk_tier: 'healthy',
      at_risk_skus: 0,
      total_on_hand: 540,
    },
  ],
  skus: [
    {
      id: 'SKU-COPY-20',
      name: '20lb Copy Paper (Standard)',
      category: 'Standard Paper',
      unit: 'cases',
      unit_cost: 48,
      pack_size: 20,
      lead_time_hours: 3,
    },
  ],
  suppliers: [
    {
      supplier_id: 'SUP-01',
      name: 'Peenya Paper & Pulp Hub',
      location: 'Peenya, Bengaluru',
      lat: 13.0285,
      lng: 77.5197,
      outage_active: false,
      effective_reliability: 0.82,
      active_shipments: 1,
      delayed_shipments: 1,
    },
  ],
  items: [
    {
      id: 'HUB-ECITY:SKU-COPY-20',
      hub_id: 'HUB-ECITY',
      hub_name: 'Electronic City South Hub',
      sku_id: 'SKU-COPY-20',
      sku_name: '20lb Copy Paper (Standard)',
      unit: 'cases',
      unit_cost: 48,
      on_hand: 135,
      reserved: 25,
      available: 110,
      safety_stock: 21,
      reorder_point: 36,
      daily_burn_baseline: 120,
      demand_multiplier: 1,
      updated_at: '2026-12-17T08:00:00Z',
      forecast: {
        hub_id: 'HUB-ECITY',
        sku_id: 'SKU-COPY-20',
        hourly_burn_rate: 5.1,
        effective_daily_burn: 122,
        demand_volatility_daily: 16,
        runway_hours: 21.5,
        predicted_stockout_at: '2026-12-18T05:30:00Z',
        stockout_probability: 0.84,
        projected_deficit_units: 80,
        risk_tier: 'critical',
        inbound_units: 180,
        delayed_inbound_units: 180,
        silent_inbound_units: 0,
        linked_shipment_ids: ['SHP-101'],
        risk_drivers: ['SHP-101 is AT RISK (ETA delayed; weighted at 65%)'],
        forecast_curve: [
          {
            hour_offset: 0,
            label: 'Now',
            p50_stock: 110,
            p90_stock: 110,
            safety_stock: 21,
            reorder_point: 36,
            inbound_arrival_units: 0,
          },
          {
            hour_offset: 48,
            label: '+48h',
            p50_stock: 0,
            p90_stock: 0,
            safety_stock: 21,
            reorder_point: 36,
            inbound_arrival_units: 117,
          },
        ],
      },
    },
  ],
  recommendations: [
    {
      id: 'RST-1001',
      hub_id: 'HUB-ECITY',
      hub_name: 'Electronic City South Hub',
      sku_id: 'SKU-COPY-20',
      sku_name: '20lb Copy Paper (Standard)',
      source_type: 'hub_transfer',
      source_id: 'HUB-CENTRAL',
      source_name: 'MG Road & Majestic Central Hub (Transfer)',
      recommended_qty: 140,
      estimated_cost: 5390,
      estimated_eta_minutes: 34,
      confidence_score: 0.89,
      stockout_probability: 0.84,
      urgency: 'critical',
      status: 'pending',
      rationale: 'SHP-101 delay puts Electronic City Copy Paper at 84% stockout risk.',
      alternatives: [
        {
          source_type: 'hub_transfer',
          source_id: 'HUB-CENTRAL',
          source_name: 'MG Road & Majestic Central Hub (Transfer)',
          estimated_cost: 5390,
          estimated_eta_minutes: 34,
          reliability_score: 0.96,
          score: 0.89,
          note: 'Lateral hub transfer',
        },
      ],
      dispatched_shipment_id: null,
      created_at: '2026-12-17T08:00:00Z',
      resolved_at: null,
    },
  ],
  agent_runs: [
    {
      id: 'RUN-ABCDEF12',
      trigger: 'shipment_at_risk:SHP-101',
      summary: '1 critical lane queued.',
      llm_used: false,
      steps: [
        { phase: 'Observe', tool: 'scan_inventory', detail: 'Detected SHP-101 at_risk' },
        { phase: 'Predict', tool: 'holt_forecaster', detail: 'HUB-ECITY stockout risk 84%' },
      ],
      recommendations_created: 1,
      auto_dispatched_count: 0,
      created_at: '2026-12-17T08:00:00Z',
    },
  ],
  autopilot: {
    autopilot_enabled: false,
    autopilot_max_cost: 15000,
    autopilot_min_probability: 0.7,
    llm_provider_configured: null,
  },
}

describe('InventoryPredictorView', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ suppliers: [{
      supplier_id: 'SUP-01', name: 'Peenya Paper & Pulp Hub', location: 'Peenya, Bengaluru',
      score: null, on_time_delivery_pct: null, deliveries_without_delay_pct: null, completed_deliveries: 0,
      delivered_quantity: 0, average_lateness_minutes: null, average_lead_time_minutes: null,
      delay_incidents: 0, silence_incidents: 0, phone_deliveries: 0, simulated_deliveries: 0,
      active_shipments: 1, current_delayed_shipments: 0, outage_active: false, current_dispatch_reliability: 0.82,
      score_explanation: 'No completed deliveries yet.', recent_deliveries: [],
    }], methodology: '', includes_demo_data: true }), { status: 200 })))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('renders forecast curve, risk drivers, and wires approve/surge/outage/autopilot/ask actions', async () => {
    const user = userEvent.setup()
    const onApproveRestock = vi.fn()
    const onDemandSurge = vi.fn()
    const onSupplierOutage = vi.fn()
    const onToggleAutopilot = vi.fn()
    const onAskAgent = vi.fn(async (question: string) => ({
      question,
      answer: 'Electronic City HUB-ECITY stocks out first in 21.5h.',
      llm_used: false,
      provider: null,
      referenced_hubs: ['HUB-ECITY'],
      referenced_shipments: ['SHP-101'],
    }))

    render(
      <InventoryPredictorView
        inventory={SAMPLE_INVENTORY}
        selectedItemId="HUB-ECITY:SKU-COPY-20"
        onSelectItem={vi.fn()}
        hubFilter="all"
        onHubFilterChange={vi.fn()}
        busy={false}
        onRunAgent={vi.fn()}
        onApproveRestock={onApproveRestock}
        onDismissRestock={vi.fn()}
        onToggleAutopilot={onToggleAutopilot}
        onDemandSurge={onDemandSurge}
        onSupplierOutage={onSupplierOutage}
        onAskAgent={onAskAgent}
        onOpenShipment={vi.fn()}
      />
    )

    expect(screen.getByRole('img', { name: /Stock forecast for 20lb Copy Paper.*Electronic City/i })).toBeInTheDocument()
    expect(screen.getAllByText('An incoming delivery may arrive later than expected.').length).toBeGreaterThan(0)
    expect(screen.getByText('1 suggestions')).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('scan_inventory')
    expect(document.body).not.toHaveTextContent('RUN-ABCDEF12')
    expect(document.body).not.toHaveTextContent('RST-1001')

    await user.click(screen.getByRole('button', { name: /Approve restock/i }))
    expect(onApproveRestock).toHaveBeenCalledWith('RST-1001', 140, 'HUB-CENTRAL')

    await user.click(screen.getByRole('button', { name: /Demo: increase demand/i }))
    expect(onDemandSurge).toHaveBeenCalledWith('HUB-ECITY', 'SKU-COPY-20')

    await user.click(screen.getByRole('button', { name: 'Demo: make unavailable for Peenya Paper & Pulp Hub' }))
    expect(onSupplierOutage).toHaveBeenCalledWith('SUP-01')

    await user.click(screen.getByLabelText('Enable Autopilot'))
    expect(onToggleAutopilot).toHaveBeenCalledWith(true, 15000)

    await user.click(screen.getByRole('button', { name: /Which warehouse runs out first\?/i }))
    expect(await screen.findByText(/Electronic City the warehouse stocks out first/i)).toBeInTheDocument()
  })
})
