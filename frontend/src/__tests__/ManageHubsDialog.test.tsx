import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ManageHubsDialog } from '../components/ManageHubsDialog'
import type { HubOut, InventoryDashboardResponse } from '../lib/types'

const seededHub: HubOut = {
  id: 'HUB-ECITY', name: 'Electronic City South Hub', region: 'Bengaluru South',
  lat: 12.8452, lng: 77.6602, worst_risk_tier: 'healthy', at_risk_skus: 0,
  total_on_hand: 155, active: true, custom: false,
}

const customHub: HubOut = {
  ...seededHub, id: 'HUB-CUSTOM-01', name: 'Custom Hub', active: false, custom: true, can_delete: true,
}

const inventory: InventoryDashboardResponse = {
  simulated: true,
  kpis: { total_skus_tracked: 0, healthy_count: 0, watch_count: 0, critical_count: 0, stocked_out_count: 0, pending_restocks: 0, auto_dispatched_count: 0, total_at_risk_value: 0 },
  hubs: [seededHub, customHub],
  skus: [{ id: 'SKU-COPY-20', name: 'Copy Paper', category: 'Paper', unit: 'cases', unit_cost: 48, pack_size: 20, lead_time_hours: 3 }],
  suppliers: [], items: [], recommendations: [], agent_runs: [],
  autopilot: { autopilot_enabled: false, autopilot_max_cost: 15000, autopilot_min_probability: 0.7, llm_provider_configured: null },
}

describe('ManageHubsDialog', () => {
  afterEach(() => vi.restoreAllMocks())

  it('creates a custom hub with explicit initial inventory and no fabricated history', async () => {
    const user = userEvent.setup()
    const onCreate = vi.fn().mockResolvedValue(undefined)
    render(<ManageHubsDialog inventory={inventory} busy={false} onClose={vi.fn()} onCreate={onCreate} onUpdate={vi.fn()} onDelete={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: /Add warehouse/i }))
    await user.type(screen.getByLabelText('Warehouse name'), 'RVCE Hub')
    await user.type(screen.getByLabelText('Estimated daily demand'), '12')
    expect(screen.getByText(/No history is invented/i)).toBeInTheDocument()
    expect(screen.queryByLabelText('Hub ID')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save warehouse' }))
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ id: expect.stringMatching(/^HUB-RVCE-HUB-/), name: 'RVCE Hub', sku_id: 'SKU-COPY-20', daily_burn_baseline: 12 }))
  })

  it('edits coordinates and deactivates a seeded hub instead of deleting it', async () => {
    const user = userEvent.setup()
    const onUpdate = vi.fn().mockResolvedValue(undefined)
    render(<ManageHubsDialog inventory={inventory} busy={false} onClose={vi.fn()} onCreate={vi.fn()} onUpdate={onUpdate} onDelete={vi.fn()} />)
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    const latitude = screen.getByLabelText('Latitude')
    await user.clear(latitude)
    await user.type(latitude, '12.95')
    await user.click(screen.getByRole('button', { name: 'Save warehouse' }))
    expect(onUpdate).toHaveBeenCalledWith('HUB-ECITY', expect.objectContaining({ lat: 12.95 }))
    await user.click(screen.getAllByRole('button', { name: 'Pause' })[0])
    expect(onUpdate).toHaveBeenCalledWith('HUB-ECITY', { active: false })
  })

  it('requires confirmation before permanently deleting an unused custom hub', async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn().mockResolvedValue(undefined)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(<ManageHubsDialog inventory={inventory} busy={false} onClose={vi.fn()} onCreate={vi.fn()} onUpdate={vi.fn()} onDelete={onDelete} />)
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onDelete).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(onDelete).toHaveBeenCalledWith('HUB-CUSTOM-01')
  })

  it('offers reactivation for a referenced custom hub instead of permanent deletion', async () => {
    const user = userEvent.setup()
    const onUpdate = vi.fn().mockResolvedValue(undefined)
    render(<ManageHubsDialog inventory={{ ...inventory, hubs: [{ ...customHub, can_delete: false }] }} busy={false} onClose={vi.fn()} onCreate={vi.fn()} onUpdate={onUpdate} onDelete={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Resume' }))
    expect(onUpdate).toHaveBeenCalledWith('HUB-CUSTOM-01', { active: true })
  })
})
