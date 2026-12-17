import { ArrowRightCircle, Gauge, Radio, RotateCcw, ShieldCheck, Zap } from 'lucide-react'
import type { ShipmentSummary } from '../lib/types'

interface ChaosPanelProps {
  shipments: ShipmentSummary[]
  targetId: string
  onTargetChange: (id: string) => void
  autoPulse: boolean
  onToggleAutoPulse: () => void
  speed: number
  onSpeedChange: (speed: number) => void
  onPulse: () => void
  onDelay: (id: string) => void
  onAdvanceOrMitigate: (shipment: ShipmentSummary) => void
  onDisruption: () => void
  onReset: () => void
  feedback: string | null
  busy: boolean
}

export function ChaosPanel({
  shipments,
  targetId,
  onTargetChange,
  autoPulse,
  onToggleAutoPulse,
  speed,
  onSpeedChange,
  onPulse,
  onDelay,
  onAdvanceOrMitigate,
  onDisruption,
  onReset,
  feedback,
  busy,
}: ChaosPanelProps) {
  const targetShipment = shipments.find((s) => s.id === targetId)
  const isTargetDelivered = targetShipment?.status === 'delivered'
  const isTargetDelayed = targetShipment?.is_delayed ?? false

  return (
    <section className="manila-card rounded-lg p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="stamp-alert rounded px-2 py-0.5 font-mono text-[10px]">
            Chaos Controls
          </span>

          <select
            id="chaos-target-select"
            name="chaosTarget"
            aria-label="Target shipment"
            value={targetId}
            onChange={(e) => onTargetChange(e.target.value)}
            className="rounded border border-[#B99E6B] bg-[#F6F1E7] px-2.5 py-1.5 font-mono text-xs font-bold text-[#1E1B18]"
          >
            {shipments.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} — {s.origin_code}→{s.dest_code} ({s.progress_pct}% · {s.status})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={!targetId || busy || isTargetDelivered}
            onClick={() => onDelay(targetId)}
            title={isTargetDelivered ? 'Delivered shipments cannot be delayed' : undefined}
            className="flex cursor-pointer items-center gap-1.5 rounded border border-red-800 bg-red-700 px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5" /> Delay Truck
          </button>

          {targetShipment && !isTargetDelivered && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onAdvanceOrMitigate(targetShipment)}
              className="flex cursor-pointer items-center gap-1.5 rounded border border-emerald-800 bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50"
            >
              {isTargetDelayed ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5" /> Expedite / Mitigate
                </>
              ) : (
                <>
                  <ArrowRightCircle className="h-3.5 w-3.5" /> Advance Stage
                </>
              )}
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={onPulse}
            className="flex cursor-pointer items-center gap-1.5 rounded border border-sky-800 bg-sky-700 px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-sky-800 disabled:opacity-50"
          >
            <Radio className="h-3.5 w-3.5" /> Live GPS Pulse
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onDisruption}
            className="flex cursor-pointer items-center gap-1.5 rounded border border-amber-800 bg-amber-600 px-2.5 py-1.5 text-xs font-bold text-white transition hover:bg-amber-700 disabled:opacity-50"
          >
            <Zap className="h-3.5 w-3.5" /> Corridor Disruption
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={onReset}
            className="flex cursor-pointer items-center gap-1.5 rounded border border-[#1E1B18] bg-[#1E1B18] px-2.5 py-1.5 text-xs font-bold text-[#F6F1E7] transition hover:bg-[#3A3128] disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Demo
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={autoPulse}
            onClick={onToggleAutoPulse}
            className={`cursor-pointer rounded border px-2.5 py-1 font-mono text-[11px] font-bold transition ${
              autoPulse
                ? 'border-emerald-800 bg-emerald-100 text-emerald-900'
                : 'border-[#B99E6B] bg-[#F6F1E7] text-[#5C5248]'
            }`}
          >
            Auto-Pulse: {autoPulse ? 'ON' : 'OFF'}
          </button>

          <label className="flex items-center gap-2 rounded border border-[#D4BC8B] bg-[#F6F1E7] px-2.5 py-1 text-xs font-bold text-[#3A3128]">
            <Gauge className="h-3.5 w-3.5" />
            <span className="font-mono">{speed.toFixed(1)}x</span>
            <input
              id="simulator-speed-range"
              name="simulatorSpeed"
              type="range"
              min={0.5}
              max={4}
              step={0.5}
              value={speed}
              onChange={(e) => onSpeedChange(parseFloat(e.target.value))}
              className="w-16 accent-[#1E1B18]"
            />
          </label>
        </div>
      </div>

      {feedback && (
        <div className="mt-2 rounded border border-[#C7B083] bg-[#F6F1E7] px-2.5 py-1.5 font-mono text-[11px] font-semibold text-[#1E1B18]">
          {feedback}
        </div>
      )}
    </section>
  )
}
