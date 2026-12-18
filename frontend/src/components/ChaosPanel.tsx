import { Copy, Factory, Flame, Gauge, Pause, Play, RotateCcw, SlidersHorizontal, Zap } from 'lucide-react'
import { STATUS_META } from '../lib/statusMeta'
import type { ShipmentSummary } from '../lib/types'

interface ChaosPanelProps {
  shipments: ShipmentSummary[]
  targetId: string
  onTargetChange: (id: string) => void
  speed: number
  onSpeedChange: (speed: number) => void
  onDelay: (id: string) => void
  onSilence: (id: string) => void
  onResume?: (id: string) => void
  onDuplicate: (id: string) => void
  onDemandSurge?: (hubId: string, skuId: string) => void
  onSupplierOutage?: (supplierId: string) => void
  onReset: () => void
  busy: boolean
}

export function ChaosPanel({ shipments, targetId, onTargetChange, speed, onSpeedChange, onDelay, onSilence, onResume, onDuplicate, onDemandSurge, onSupplierOutage, onReset, busy }: ChaosPanelProps) {
  const target = shipments.find((shipment) => shipment.id === targetId)
  const delivered = target?.status === 'delivered'
  const silent = target?.status === 'silent'
  const livePhone = target?.telemetry_source === 'phone'
  return (
    <details className="scenario-panel surface-card">
      <summary><SlidersHorizontal className="h-4 w-4" /><span>Demo scenarios</span><span className="ml-auto text-xs font-normal text-[var(--muted)]">Test delays, demand changes, and recovery</span></summary>
      <div className="scenario-content">
        <p className="section-description mb-4">These actions change the demonstration, not a real vehicle. Choose a delivery to begin.</p>
        <div className="flex flex-wrap items-center gap-2.5">
          <select id="chaos-target-select" name="chaosTarget" aria-label="Target shipment" value={targetId} onChange={(event) => onTargetChange(event.target.value)} className="select-field max-w-sm">
            {shipments.map((shipment) => <option key={shipment.id} value={shipment.id}>{shipment.customer} · {STATUS_META[shipment.status].label}</option>)}
          </select>
          <button type="button" className="secondary-button" disabled={!targetId || busy || delivered || livePhone} onClick={() => onDelay(targetId)} title={livePhone ? 'A real phone creates delays by stopping or losing connection.' : undefined}><Zap className="h-4 w-4" /> Simulate a delay</button>
          {silent && onResume ? <button type="button" className="primary-button" disabled={busy} onClick={() => onResume(targetId)}><Play className="h-4 w-4" /> Resume movement</button> : <button type="button" className="secondary-button" disabled={!targetId || busy || delivered || livePhone} onClick={() => onSilence(targetId)}><Pause className="h-4 w-4" /> Pause location updates</button>}
          <button type="button" className="secondary-button" disabled={!targetId || busy} onClick={() => onDuplicate(targetId)} title="Check that the same delivery update cannot be counted twice"><Copy className="h-4 w-4" /> Test duplicate protection</button>
          {onDemandSurge && target?.hub_id && target.sku_id ? <button type="button" className="secondary-button" disabled={busy} onClick={() => onDemandSurge(target.hub_id!, target.sku_id!)}><Flame className="h-4 w-4" /> Increase or restore demand</button> : null}
          {onSupplierOutage && target?.supplier_id ? <button type="button" className="secondary-button" disabled={busy} onClick={() => onSupplierOutage(target.supplier_id)}><Factory className="h-4 w-4" /> {target.supplier_name}: toggle availability</button> : null}
          <button type="button" className="danger-button ml-auto" disabled={busy} onClick={onReset}><RotateCcw className="h-4 w-4" /> Reset demo</button>
        </div>
        <label className="mt-4 flex max-w-sm items-center gap-3 text-xs font-medium text-[var(--muted)]"><Gauge className="h-4 w-4" /><span className="whitespace-nowrap">Demo speed <strong className="text-[var(--text)]">{speed.toFixed(1)}×</strong></span><input id="simulator-speed-range" name="simulatorSpeed" aria-label="Demo speed" type="range" min={0.2} max={10} step={0.2} value={speed} onChange={(event) => onSpeedChange(Number(event.target.value))} className="w-full accent-[var(--accent)]" /></label>
      </div>
    </details>
  )
}
