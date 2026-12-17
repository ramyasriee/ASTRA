import { useEffect, useState } from 'react'
import { AlertCircle, CheckCircle2, Clock, Copy, MapPin, Radio, RotateCcw, X, Zap } from 'lucide-react'
import { fetchShipmentDetail } from '../lib/api'
import type { ShipmentDetailResponse, ShipmentSummary } from '../lib/types'

interface ShipmentDrawerProps {
  shipmentId: string | null
  liveShipment: ShipmentSummary | undefined
  onClose: () => void
  onDelay: (id: string) => void
  onSilence: (id: string) => void
  onDuplicate: (id: string) => void
}

function formatUtcAndLocal(iso: string): string {
  const d = new Date(iso)
  return `${d.toLocaleTimeString()} (${d.toISOString().slice(11, 19)} UTC)`
}

function eventBadgeClass(type: string): string {
  if (type === 'eta_delayed') return 'border-red-700 bg-red-100 text-red-900'
  if (type === 'silence_detected') return 'border-amber-700 bg-amber-100 text-amber-900'
  if (type === 'delivered') return 'border-sky-700 bg-sky-100 text-sky-900'
  if (type === 'dispatched') return 'border-stone-600 bg-stone-200 text-stone-900'
  return 'border-emerald-700 bg-emerald-100 text-emerald-900'
}

export function ShipmentDrawer({
  shipmentId,
  liveShipment,
  onClose,
  onDelay,
  onSilence,
  onDuplicate,
}: ShipmentDrawerProps) {
  const [detail, setDetail] = useState<ShipmentDetailResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const lastEventKey = liveShipment?.last_event_at ?? ''
  const liveStatus = liveShipment?.status ?? ''

  useEffect(() => {
    if (!shipmentId) {
      setDetail(null)
      return
    }
    let cancelled = false
    setLoading(true)
    fetchShipmentDetail(shipmentId)
      .then((res) => {
        if (!cancelled) {
          setDetail(res)
          setError(null)
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load timeline')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [shipmentId, lastEventKey, liveStatus])

  if (!shipmentId) return null

  const s = liveShipment ?? detail?.shipment
  const dueMs = s ? new Date(s.due_at).getTime() : 0
  const etaMs = s ? new Date(s.eta).getTime() : 0
  const deltaMin = s ? Math.round((etaMs - dueMs) / 60000) : 0

  return (
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l-2 border-[#3A3128] bg-[#F6F1E7] shadow-2xl">
      <div className="flex items-center justify-between border-b-2 border-[#D4BC8B] bg-[#EFE5D1] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm font-black text-[#1E1B18]">{shipmentId}</span>
            {s && (
              <span
                className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                  s.status === 'at_risk' || s.status === 'silent'
                    ? 'stamp-alert'
                    : s.status === 'delivered'
                      ? 'border border-sky-700 bg-sky-100 text-sky-900'
                      : 'border border-emerald-700 bg-emerald-100 text-emerald-900'
                }`}
              >
                {s.status.replace('_', ' ')}
              </span>
            )}
          </div>
          {s && <div className="text-xs font-semibold text-[#5C5248]">{s.customer}</div>}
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
        {s && (
          <>
            <div className="manila-card space-y-2 rounded p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold uppercase text-[#5C5248]">Promise Folder</span>
                <span className="font-mono font-bold text-[#1E1B18]">
                  ${s.value.toLocaleString()}
                </span>
              </div>
              <div className="text-sm font-bold text-[#1E1B18]">
                {s.quantity}x {s.product}
              </div>
              <div className="grid grid-cols-2 gap-2 border-t border-[#DFC99B] pt-2">
                <div>
                  <div className="text-[10px] uppercase text-[#5C5248]">Route</div>
                  <div className="font-semibold">
                    {s.origin} → {s.destination}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-[#5C5248]">Supplier</div>
                  <div className="font-semibold">{s.supplier_name}</div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-[#5C5248]">Promised By</div>
                  <div className="font-mono font-bold">
                    {new Date(s.due_at).toLocaleTimeString()}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-[#5C5248]">Projected ETA</div>
                  <div
                    className={`font-mono font-bold ${
                      deltaMin > 0 ? 'text-red-700' : 'text-emerald-800'
                    }`}
                  >
                    {new Date(s.eta).toLocaleTimeString()} (
                    {deltaMin > 0 ? `+${deltaMin}m late` : `${Math.abs(deltaMin)}m buffer`})
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1 pt-1 font-mono text-[11px] text-[#5C5248]">
                <MapPin className="h-3.5 w-3.5" />
                {s.last_lat.toFixed(4)}, {s.last_lng.toFixed(4)}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onDelay(s.id)}
                className="flex cursor-pointer items-center gap-1 rounded border border-red-800 bg-red-700 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-red-800"
              >
                <Zap className="h-3.5 w-3.5" /> Delay Truck
              </button>
              <button
                type="button"
                onClick={() => onSilence(s.id)}
                className="flex cursor-pointer items-center gap-1 rounded border border-amber-800 bg-amber-600 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
              >
                <Radio className="h-3.5 w-3.5" /> Silence Truck
              </button>
              <button
                type="button"
                onClick={() => onDuplicate(s.id)}
                className="flex cursor-pointer items-center gap-1 rounded border border-[#3A3128] bg-[#F2E4C6] px-2.5 py-1.5 text-xs font-bold text-[#1E1B18] hover:bg-[#E7D8B9]"
              >
                <Copy className="h-3.5 w-3.5" /> Send Duplicate
              </button>
            </div>
          </>
        )}

        <div>
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-mono text-xs font-extrabold uppercase tracking-wider text-[#3A3128]">
              Append-Only Event Timeline
            </h3>
            {loading && <RotateCcw className="h-3.5 w-3.5 animate-spin text-[#5C5248]" />}
          </div>

          {error && (
            <div className="rounded border border-red-400 bg-red-50 p-2 text-xs text-red-800">
              {error}
            </div>
          )}

          <div className="space-y-2">
            {(detail?.events ?? []).map((ev) => (
              <div
                key={ev.event_id}
                className="rounded border border-[#D4BC8B] bg-white/80 p-2.5 text-xs shadow-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${eventBadgeClass(
                      ev.type
                    )}`}
                  >
                    {ev.type}
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[10px] text-[#5C5248]">
                    <Clock className="h-3 w-3" />
                    {formatUtcAndLocal(ev.occurred_at)}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-[#6E532C]">
                  {ev.type === 'eta_delayed' ? (
                    <AlertCircle className="h-3 w-3 text-red-700" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3 text-emerald-700" />
                  )}
                  <span className="truncate">id: {ev.event_id}</span>
                </div>
                <pre className="mt-1 overflow-x-auto rounded bg-[#F6F1E7] p-1.5 font-mono text-[10px] text-[#3A3128]">
                  {JSON.stringify(ev.payload)}
                </pre>
              </div>
            ))}
          </div>
        </div>
      </div>
    </aside>
  )
}
