import { ArrowRightCircle, CheckCircle2, Clock, MapPin, ShieldCheck, X, Zap } from 'lucide-react'
import { formatUtcTime } from '../lib/format'
import { STATUS_META } from '../lib/statusMeta'
import type { RawEvent, ShipmentSummary } from '../lib/types'

interface ShipmentDrawerProps {
  shipment: ShipmentSummary | null
  events: RawEvent[]
  busy: boolean
  onClose: () => void
  onDelay: (id: string) => void
  onAdvance: (id: string) => void
  onMitigate: (id: string) => void
}

function eventBadgeClass(level: string): string {
  if (level === 'warning') return 'border-red-700 bg-red-100 text-red-900'
  if (level === 'success') return 'border-sky-700 bg-sky-100 text-sky-900'
  return 'border-emerald-700 bg-emerald-100 text-emerald-900'
}

export function ShipmentDrawer({
  shipment,
  events,
  busy,
  onClose,
  onDelay,
  onAdvance,
  onMitigate,
}: ShipmentDrawerProps) {
  if (!shipment) return null

  const dueMs = new Date(shipment.due_at).getTime()
  const etaMs = new Date(shipment.eta).getTime()
  const deltaHours = ((etaMs - dueMs) / 3600000).toFixed(1)
  const isLate = etaMs > dueMs
  const isDelivered = shipment.status === 'delivered'

  const matchingEvents = events.filter(
    (ev) => ev.shipment_id === shipment.id || ev.shipment_id === null
  )

  return (
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l-2 border-[#3A3128] bg-[#F6F1E7] shadow-2xl">
      <div className="flex items-center justify-between border-b-2 border-[#D4BC8B] bg-[#EFE5D1] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm font-black text-[#1E1B18]">{shipment.id}</span>
            <span
              className={`${STATUS_META[shipment.status].pillClass} rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase`}
            >
              {STATUS_META[shipment.status].label}
            </span>
          </div>
          <div className="text-xs font-semibold text-[#5C5248]">
            {shipment.tracking_code} · {shipment.carrier} ({shipment.transport_mode})
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close drawer"
          className="cursor-pointer rounded border border-[#C7B083] bg-[#F6F1E7] p-1.5 text-[#1E1B18] hover:bg-[#E7D8B9]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div className="manila-card space-y-2 rounded p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-mono font-bold uppercase text-[#5C5248]">Promise Folder</span>
            <span className="font-mono font-bold text-[#1E1B18]">
              {shipment.priority} · {shipment.progress_pct}%
            </span>
          </div>
          <div className="text-sm font-bold text-[#1E1B18]">{shipment.sku_summary}</div>
          <div className="grid grid-cols-2 gap-2 border-t border-[#DFC99B] pt-2">
            <div>
              <div className="text-[10px] uppercase text-[#5C5248]">Route</div>
              <div className="font-semibold">
                {shipment.origin_code} → {shipment.dest_code}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-[#5C5248]">Stage</div>
              <div className="font-semibold">{shipment.stage}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-[#5C5248]">Scheduled ETA</div>
              <div className="font-mono font-bold">{formatUtcTime(shipment.due_at)}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-[#5C5248]">Projected ETA</div>
              <div className={`font-mono font-bold ${isLate ? 'text-red-700' : 'text-emerald-800'}`}>
                {formatUtcTime(shipment.eta)} ({isLate ? `+${deltaHours}h` : 'On track'})
              </div>
            </div>
          </div>

          {shipment.delay_reason && (
            <div className="rounded border border-red-300 bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-900">
              Delay Reason: {shipment.delay_reason} (+{shipment.delay_hours}h)
            </div>
          )}

          <div className="flex items-center gap-1 pt-1 font-mono text-[11px] text-[#5C5248]">
            <MapPin className="h-3.5 w-3.5" />
            {shipment.last_lat.toFixed(4)}, {shipment.last_lng.toFixed(4)}
          </div>

          {!isDelivered && (
            <div className="flex flex-wrap gap-2 border-t border-[#DFC99B] pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => onAdvance(shipment.id)}
                className="flex cursor-pointer items-center gap-1 rounded border border-[#1E1B18] bg-[#1E1B18] px-2.5 py-1 text-[11px] font-bold text-[#F6F1E7] hover:bg-[#3A3128] disabled:opacity-50"
              >
                <ArrowRightCircle className="h-3.5 w-3.5" /> Advance Stage
              </button>
              {shipment.is_delayed && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onMitigate(shipment.id)}
                  className="flex cursor-pointer items-center gap-1 rounded border border-emerald-800 bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5" /> Mitigate Delay
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => onDelay(shipment.id)}
                className="flex cursor-pointer items-center gap-1 rounded border border-red-800 bg-red-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-800 disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5" /> +4.5h Delay
              </button>
            </div>
          )}
        </div>

        <div>
          <h3 className="mb-2 font-mono text-xs font-extrabold uppercase tracking-wider text-[#3A3128]">
            Route Checkpoints
          </h3>
          <div className="space-y-1.5">
            {shipment.checkpoints.map((cp, idx) => (
              <div
                key={`${cp.label}-${idx}`}
                className={`flex items-center justify-between rounded border px-2.5 py-1.5 text-xs ${
                  cp.done
                    ? 'border-emerald-700/40 bg-emerald-50 text-emerald-950'
                    : 'border-[#D4BC8B] bg-white/70 text-[#5C5248]'
                }`}
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <CheckCircle2
                    className={`h-3.5 w-3.5 ${cp.done ? 'text-emerald-700' : 'text-[#C7B083]'}`}
                  />
                  {cp.label}
                </span>
                <span className="font-mono text-[10px]">{formatUtcTime(cp.time)}</span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h3 className="mb-2 font-mono text-xs font-extrabold uppercase tracking-wider text-[#3A3128]">
            Corridor Event Stream
          </h3>
          <div className="space-y-2">
            {matchingEvents.map((ev) => (
              <div
                key={ev.id}
                className="rounded border border-[#D4BC8B] bg-white/80 p-2.5 text-xs shadow-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${eventBadgeClass(
                      ev.level
                    )}`}
                  >
                    {ev.shipment_id ?? 'NETWORK'} · {ev.level}
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[10px] text-[#5C5248]">
                    <Clock className="h-3 w-3" />
                    {formatUtcTime(ev.created_at)}
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-medium text-[#1E1B18]">{ev.message}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </aside>
  )
}
