import { useMemo, useState } from 'react'
import { Flame, Factory, Package, Truck } from 'lucide-react'
import { ForecastChart } from './ForecastChart'
import { RestockAgentPanel } from './RestockAgentPanel'
import type {
  AskAgentResponse,
  InventoryDashboardResponse,
  RiskTier,
} from '../lib/types'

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

function riskBadge(tier: RiskTier): { label: string; cls: string } {
  if (tier === 'stocked_out') {
    return { label: 'STOCKED OUT', cls: 'stamp-alert' }
  }
  if (tier === 'critical') {
    return { label: 'CRITICAL', cls: 'stamp-alert' }
  }
  if (tier === 'watch') {
    return { label: 'WATCH', cls: 'border border-amber-700 bg-amber-100 text-amber-900' }
  }
  return { label: 'Healthy', cls: 'border border-emerald-700 bg-emerald-100 text-emerald-900' }
}

export function InventoryPredictorView({
  inventory,
  selectedItemId,
  onSelectItem,
  hubFilter,
  onHubFilterChange,
  busy,
  onRunAgent,
  onApproveRestock,
  onDismissRestock,
  onToggleAutopilot,
  onDemandSurge,
  onSupplierOutage,
  onAskAgent,
  onOpenShipment,
}: InventoryPredictorViewProps) {
  const [riskFilter, setRiskFilter] = useState<'all' | 'at_risk' | 'healthy'>('all')

  const filteredItems = useMemo(() => {
    if (!inventory) return []
    return inventory.items.filter((item) => {
      if (hubFilter !== 'all' && item.hub_id !== hubFilter) return false
      if (riskFilter === 'at_risk' && item.forecast.risk_tier === 'healthy') return false
      if (riskFilter === 'healthy' && item.forecast.risk_tier !== 'healthy') return false
      return true
    })
  }, [inventory, hubFilter, riskFilter])

  const activeItem = useMemo(() => {
    if (!inventory || inventory.items.length === 0) return null
    return (
      inventory.items.find((i) => i.id === selectedItemId) ??
      filteredItems[0] ??
      inventory.items[0]
    )
  }, [inventory, selectedItemId, filteredItems])

  if (!inventory) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-sm text-[#5C5248]">
        Loading inventory forecast telemetry...
      </div>
    )
  }

  return (
    <main className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 lg:grid-cols-12 lg:overflow-hidden">
      {/* Left 7 cols: Summary strip + Supplier health + Matrix + Forecast Curve */}
      <div className="flex min-h-0 flex-col gap-3 lg:col-span-7 lg:overflow-y-auto lg:pr-1">
        {/* Inventory KPI & Supplier Disruption Bar */}
        <div className="manila-card rounded-lg p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
              <span className="rounded border border-emerald-700 bg-emerald-100 px-2 py-0.5 text-emerald-900">
                {inventory.kpis.healthy_count} Healthy
              </span>
              <span className="rounded border border-amber-700 bg-amber-100 px-2 py-0.5 text-amber-900">
                {inventory.kpis.watch_count} Watch
              </span>
              <span className="rounded border border-red-800 bg-red-100 px-2 py-0.5 text-red-900">
                {inventory.kpis.critical_count + inventory.kpis.stocked_out_count} Critical
              </span>
              <span className="font-mono text-[11px] text-[#5C5248]">
                At-Risk Exposure: ${inventory.kpis.total_at_risk_value.toLocaleString()}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label="Filter inventory by hub"
                value={hubFilter}
                onChange={(e) => onHubFilterChange(e.target.value)}
                className="rounded border border-[#B99E6B] bg-[#F6F1E7] px-2 py-1 font-mono text-[11px] font-bold text-[#1E1B18]"
              >
                <option value="all">All Active Hubs ({inventory.hubs.filter((h) => h.active !== false).length})</option>
                {inventory.hubs.filter((h) => h.active !== false).map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>

              {(['all', 'at_risk', 'healthy'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setRiskFilter(mode)}
                  className={`cursor-pointer rounded px-2 py-1 text-[11px] font-bold uppercase ${
                    riskFilter === mode
                      ? 'bg-[#1E1B18] text-[#F6F1E7]'
                      : 'bg-[#F6F1E7] text-[#5C5248] hover:bg-[#E7D8B9]'
                  }`}
                >
                  {mode === 'at_risk' ? 'At Risk' : mode}
                </button>
              ))}
            </div>
          </div>

          {/* Supplier Network Reliability Strip */}
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#D4BC8B] pt-2">
            <span className="flex items-center gap-1 font-mono text-[10px] font-bold uppercase text-[#5C5248]">
              <Factory className="h-3 w-3" /> Suppliers:
            </span>
            {inventory.suppliers.map((sup) => (
              <button
                key={sup.supplier_id}
                type="button"
                disabled={busy}
                onClick={() => onSupplierOutage(sup.supplier_id)}
                title="Click to simulate/restore supplier outage"
                className={`cursor-pointer rounded border px-2 py-0.5 font-mono text-[10px] font-bold transition ${
                  sup.outage_active
                    ? 'border-red-800 bg-red-700 text-white'
                    : sup.delayed_shipments > 0
                      ? 'border-amber-700 bg-amber-100 text-amber-900 hover:bg-amber-200'
                      : 'border-[#C7B083] bg-[#F6F1E7] text-[#1E1B18] hover:bg-[#E7D8B9]'
                }`}
              >
                {sup.supplier_id} ({sup.outage_active ? 'OUTAGE' : `${Math.round(sup.effective_reliability * 100)}%`})
              </button>
            ))}
          </div>
        </div>

        {/* Depletion Curve Chart */}
        <ForecastChart item={activeItem} />

        {/* Hub x SKU Stock Health Matrix */}
        <section className="flex flex-col rounded-lg border-2 border-[#D4BC8B] bg-[#EFE5D1]">
          <div className="flex items-center justify-between border-b border-[#D4BC8B] px-3 py-2">
            <h3 className="flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider text-[#3A3128]">
              <Package className="h-3.5 w-3.5" /> Hub × SKU Inventory Matrix ({filteredItems.length})
            </h3>
            <span className="text-[11px] text-[#5C5248]">
              Click row to inspect forecast · Toggle Surge 3x to test demand shocks
            </span>
          </div>

          <div className="divide-y divide-[#DFC99B]">
            {filteredItems.map((item) => {
              const badge = riskBadge(item.forecast.risk_tier)
              const isSelected = activeItem?.id === item.id
              const isSurge = item.demand_multiplier > 1.05
              return (
                <div
                  key={item.id}
                  onClick={() => onSelectItem(item.id)}
                  className={`flex cursor-pointer flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs transition ${
                    isSelected ? 'bg-[#F8EED8] ring-1 ring-inset ring-[#1E1B18]' : 'bg-[#F6F1E7] hover:bg-[#EFE5D1]'
                  }`}
                >
                  <div className="min-w-[180px] flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-black text-[#1E1B18]">
                        {item.hub_id}
                      </span>
                      <span className="font-bold text-[#1E1B18]">{item.sku_name}</span>
                      {item.forecast.cold_start && <span title="Using configured baseline until real demand history is collected" className="rounded border border-sky-700 bg-sky-100 px-1 py-0.5 font-mono text-[9px] font-bold text-sky-900">COLD START</span>}
                      <span className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#5C5248]">
                      <span>{item.hub_name}</span>
                      <span>·</span>
                      <span className="font-mono">
                        Avail: <strong className="text-[#1E1B18]">{item.available.toFixed(0)}</strong> {item.unit}
                      </span>
                      <span>·</span>
                      <span className="font-mono">Burn: {item.forecast.effective_daily_burn.toFixed(0)}/d</span>
                      {item.forecast.inbound_units > 0 && (
                        <span className="flex items-center gap-1 font-mono text-sky-900">
                          <Truck className="h-3 w-3" />+{item.forecast.inbound_units.toFixed(0)} inbound
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5">
                    <div className="text-right font-mono">
                      <div className="text-xs font-black text-[#1E1B18]">
                        {item.forecast.runway_hours.toFixed(1)}h runway
                      </div>
                      <div className="text-[10px] text-[#5C5248]">
                        {Math.round(item.forecast.stockout_probability * 100)}% risk
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={(e) => {
                        e.stopPropagation()
                        onDemandSurge(item.hub_id, item.sku_id)
                      }}
                      className={`flex cursor-pointer items-center gap-1 rounded border px-2 py-1 font-mono text-[10px] font-bold transition ${
                        isSurge
                          ? 'border-red-800 bg-red-700 text-white'
                          : 'border-[#B99E6B] bg-white text-[#3A3128] hover:bg-[#E7D8B9]'
                      }`}
                    >
                      <Flame className="h-3 w-3" /> {isSurge ? `${item.demand_multiplier}x ON` : 'Surge 3x'}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      </div>

      {/* Right 5 cols: Restock Agent Queue + Traces + Ask Ops Agent */}
      <div className="min-h-0 lg:col-span-5">
        <RestockAgentPanel
          recommendations={inventory.recommendations}
          agentRuns={inventory.agent_runs}
          autopilot={inventory.autopilot}
          busy={busy}
          onRunAgent={onRunAgent}
          onApprove={onApproveRestock}
          onDismiss={onDismissRestock}
          onToggleAutopilot={onToggleAutopilot}
          onAskAgent={onAskAgent}
          onOpenShipment={onOpenShipment}
        />
      </div>
    </main>
  )
}
