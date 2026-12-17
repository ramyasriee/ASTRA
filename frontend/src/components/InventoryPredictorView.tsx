import { useMemo, useState } from 'react'
import { Boxes, CheckCircle2, Factory, Package, TriangleAlert } from 'lucide-react'
import { ForecastChart } from './ForecastChart'
import { RestockAgentPanel } from './RestockAgentPanel'
import { readableRisk, riskLabel } from '../lib/displayText'
import { formatDuration, formatMoney } from '../lib/format'
import type { AskAgentResponse, InventoryDashboardResponse, RiskTier } from '../lib/types'

interface InventoryPredictorViewProps {
  inventory: InventoryDashboardResponse | null
  selectedItemId: string | null
  onSelectItem: (itemId: string) => void
  hubFilter: string
  onHubFilterChange: (hubId: string) => void
  busy: boolean
  onRunAgent: () => void
  onApproveRestock: (recId: string, quantity?: number, sourceId?: string) => void
  onDismissRestock: (recId: string) => void
  onToggleAutopilot: (enabled: boolean, maxCost: number) => void
  onDemandSurge: (hubId: string, skuId: string) => void
  onSupplierOutage: (supplierId: string) => void
  onAskAgent: (question: string) => Promise<AskAgentResponse | null>
  onOpenShipment: (shipmentId: string) => void
}

export function riskBadge(tier: RiskTier): { label: string; cls: string } {
  if (tier === 'stocked_out' || tier === 'critical') return { label: riskLabel(tier), cls: 'status-at_risk' }
  if (tier === 'watch') return { label: riskLabel(tier), cls: 'status-silent' }
  return { label: 'Healthy', cls: 'status-on_time' }
}

export function InventoryPredictorView({ inventory, selectedItemId, onSelectItem, hubFilter, onHubFilterChange, busy, onRunAgent, onApproveRestock, onDismissRestock, onToggleAutopilot, onDemandSurge, onSupplierOutage, onAskAgent, onOpenShipment }: InventoryPredictorViewProps) {
  const [riskFilter, setRiskFilter] = useState<'all' | 'at_risk' | 'healthy'>('all')
  const filteredItems = useMemo(() => inventory?.items.filter((item) => {
    if (hubFilter !== 'all' && item.hub_id !== hubFilter) return false
    if (riskFilter === 'at_risk' && item.forecast.risk_tier === 'healthy') return false
    if (riskFilter === 'healthy' && item.forecast.risk_tier !== 'healthy') return false
    return true
  }) ?? [], [inventory, hubFilter, riskFilter])
  const activeItem = inventory?.items.find((item) => item.id === selectedItemId) ?? filteredItems[0] ?? inventory?.items[0] ?? null
  if (!inventory) return <div className="flex flex-1 items-center justify-center p-12 text-sm text-[var(--muted)]">Loading stock levels and forecasts…</div>
  const atRiskCount = inventory.kpis.watch_count + inventory.kpis.critical_count + inventory.kpis.stocked_out_count

  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-6 mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: 'Products tracked', value: inventory.kpis.total_skus_tracked, note: 'Across active warehouses', icon: Boxes },
          { label: 'Healthy stock', value: inventory.kpis.healthy_count, note: 'Enough for expected demand', icon: CheckCircle2 },
          { label: 'Needs attention', value: atRiskCount, note: `${formatMoney(inventory.kpis.total_at_risk_value)} of stock at risk`, icon: TriangleAlert },
          { label: 'Restocks to review', value: inventory.kpis.pending_restocks, note: inventory.autopilot.autopilot_enabled ? 'Automatic restocking is on' : 'Approval is required', icon: Package },
        ].map(({ label, value, note, icon: Icon }) => <div key={label} className="surface-card p-4"><div className="flex items-center justify-between gap-2"><span className="detail-label">{label}</span><Icon className="h-4 w-4 text-[var(--muted)]" /></div><div className="mt-2 text-2xl font-bold">{value}</div><p className="mt-1 text-[11px] text-[var(--muted)]">{note}</p></div>)}
      </div>
      <div className="inventory-grid">
        <div className="flex min-w-0 flex-col gap-4">
          <section className="surface-card p-5" aria-labelledby="supplier-title">
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 id="supplier-title" className="section-title">Suppliers</h2><p className="section-description">Current reliability and demonstration availability.</p></div><Factory className="h-5 w-5 text-[var(--muted)]" /></div>
            <div className="mt-4 flex flex-wrap gap-2">{inventory.suppliers.map((supplier) => <button key={supplier.supplier_id} type="button" disabled={busy} onClick={() => onSupplierOutage(supplier.supplier_id)} className={`secondary-button justify-start text-left ${supplier.outage_active ? 'border-[#f0d4d7] bg-[var(--red-soft)] text-[var(--red)]' : ''}`} title="Toggle this supplier’s availability for the demo"><span className={`h-2 w-2 rounded-full ${supplier.outage_active ? 'bg-[var(--red)]' : 'bg-[var(--green)]'}`} /><span>{supplier.name}</span><span className="text-xs font-normal text-[var(--muted)]">{supplier.outage_active ? 'Unavailable in demo · restore' : `${Math.round(supplier.effective_reliability * 100)}% reliable`}</span></button>)}</div>
          </section>
          <ForecastChart item={activeItem} />
          <section className="surface-card overflow-hidden" aria-labelledby="stock-title">
            <div className="border-b border-[var(--line)] p-5">
              <h2 id="stock-title" className="section-title">Stock by warehouse <span className="font-normal text-[var(--muted)]">{filteredItems.length}</span></h2>
              <p className="section-description">Select a product to see how long its stock should last.</p>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <select aria-label="Filter inventory by hub" value={hubFilter} onChange={(event) => onHubFilterChange(event.target.value)} className="select-field max-w-xs"><option value="all">All warehouses</option>{inventory.hubs.filter((hub) => hub.active !== false).map((hub) => <option key={hub.id} value={hub.id}>{hub.name}</option>)}</select>
                {(['all', 'at_risk', 'healthy'] as const).map((mode) => <button key={mode} type="button" className="delivery-filter !flex-none !px-3 !py-2" aria-pressed={riskFilter === mode} onClick={() => setRiskFilter(mode)}>{mode === 'all' ? 'All products' : mode === 'at_risk' ? 'Needs attention' : 'Healthy'}</button>)}
              </div>
            </div>
            <div>{filteredItems.map((item) => {
              const badge = riskBadge(item.forecast.risk_tier)
              const isSurge = item.demand_multiplier > 1.05
              const availablePercent = Math.min(100, (item.available / Math.max(item.reorder_point * 2, 1)) * 100)
              return <div key={item.id} className={`border-b border-[var(--line)] last:border-0 ${activeItem?.id === item.id ? 'bg-[var(--blue-soft)]' : ''}`}>
                <button type="button" className="inventory-list-row !border-0 !bg-transparent" aria-pressed={activeItem?.id === item.id} onClick={() => onSelectItem(item.id)}>
                  <div className="min-w-[200px] flex-1"><div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">{item.sku_name}</span><span className={`status-pill ${badge.cls}`}>{badge.label}</span>{item.forecast.cold_start ? <span className="source-pill">Estimated demand</span> : null}</div><div className="mt-1.5 text-xs text-[var(--muted)]">{item.hub_name}</div></div>
                  <div className="w-28"><div className="text-sm font-semibold">{item.available.toFixed(0)} <span className="text-xs font-normal text-[var(--muted)]">{item.unit}</span></div><div className="stock-meter mt-2"><span className={item.forecast.risk_tier === 'healthy' ? 'bg-[var(--green)]' : 'bg-[var(--amber)]'} style={{ width: `${availablePercent}%` }} /></div><div className="mt-1 text-[11px] text-[var(--muted)]">available</div></div>
                  <div className="w-32"><div className="text-[13px] font-semibold">{formatDuration(item.forecast.runway_hours * 60)}</div><div className="mt-1 text-[11px] text-[var(--muted)]">{item.forecast.effective_daily_burn.toFixed(0)} {item.unit}/day</div></div>
                </button>
                <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-4 text-xs"><span className="text-[var(--muted)]">{item.forecast.inbound_units > 0 ? `${item.forecast.inbound_units.toFixed(0)} ${item.unit} on the way` : 'No incoming stock yet'}{item.forecast.risk_drivers[0] ? ` · ${readableRisk(item.forecast.risk_drivers[0])}` : ''}</span><button type="button" disabled={busy} onClick={() => onDemandSurge(item.hub_id, item.sku_id)} className="quiet-button !min-h-8 !px-2 !py-1 !text-xs">{isSurge ? 'Return demand to normal' : 'Demo: increase demand'}</button></div>
              </div>
            })}</div>
            {filteredItems.length === 0 ? <p className="p-8 text-center text-sm text-[var(--muted)]">No products match these filters.</p> : null}
          </section>
        </div>
        <RestockAgentPanel recommendations={inventory.recommendations} agentRuns={inventory.agent_runs} autopilot={inventory.autopilot} busy={busy} onRunAgent={onRunAgent} onApprove={onApproveRestock} onDismiss={onDismissRestock} onToggleAutopilot={onToggleAutopilot} onAskAgent={onAskAgent} onOpenShipment={onOpenShipment} />
      </div>
    </main>
  )
}
