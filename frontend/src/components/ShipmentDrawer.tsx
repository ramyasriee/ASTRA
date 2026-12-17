import { useEffect, useState } from 'react'
import { AlertCircle, ArrowRight, CheckCircle2, Clock, MapPin, RotateCcw, X } from 'lucide-react'
import { fetchShipmentDetail } from '../lib/api'
import { formatUtcTime } from '../lib/format'
import { STATUS_META } from '../lib/statusMeta'
import { ShipmentSourceBadge } from './ShipmentSourceBadge'
import type { InventoryItemOut, ShipmentDetailResponse, ShipmentSummary } from '../lib/types'

interface ShipmentDrawerProps {
  shipmentId: string | null
  liveShipment: ShipmentSummary | undefined
  linkedInventoryItem?: InventoryItemOut
  auditTick: number
  onInspectHubInventory?: (hubId: string, itemId: string) => void
  onReleasePhone?: (shipmentId: string) => void
  onClose: () => void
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
  linkedInventoryItem,
  auditTick,
  onInspectHubInventory,
  onReleasePhone,
  onClose,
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
  }, [shipmentId, lastEventKey, liveStatus, auditTick])

  if (!shipmentId) return null

  const shipment = liveShipment ?? detail?.shipment
  const dueMs = shipment ? new Date(shipment.due_at).getTime() : 0
  const etaMs = shipment ? new Date(shipment.eta).getTime() : 0
  const deltaMin = shipment ? Math.round((etaMs - dueMs) / 60000) : 0

  return (
    <aside className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l-2 border-[#3A3128] bg-[#F6F1E7] shadow-2xl">
      <div className="flex items-center justify-between border-b-2 border-[#D4BC8B] bg-[#EFE5D1] px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm font-black text-[#1E1B18]">{shipmentId}</span>
            {shipment && (
              <span
                className={`${STATUS_META[shipment.status].pillClass} rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase`}
              >
                {STATUS_META[shipment.status].label}
              </span>
            )}
          </div>
          {shipment && <div className="mt-1"><ShipmentSourceBadge source={shipment.telemetry_source} /></div>}
          {shipment && <div className="text-xs font-semibold text-[#5C5248]">{shipment.customer}</div>}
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
        {shipment && (
          <div className="manila-card space-y-2 rounded p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-mono font-bold uppercase text-[#5C5248]">Promise Folder</span>
              <span className="font-mono font-bold text-[#1E1B18]">
                ${shipment.value.toLocaleString()}
              </span>
            </div>
            <div className="text-sm font-bold text-[#1E1B18]">
              {shipment.quantity}x {shipment.product}
            </div>
            <div className="grid grid-cols-2 gap-2 border-t border-[#DFC99B] pt-2">
              <div>
                <div className="text-[10px] uppercase text-[#5C5248]">Route</div>
                <div className="font-semibold">
                  {shipment.origin} → {shipment.destination}
                </div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-[#5C5248]">Supplier</div>
                <div className="font-semibold">{shipment.supplier_name}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-[#5C5248]">Promised By</div>
                <div className="font-mono font-bold">{formatUtcTime(shipment.due_at)}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase text-[#5C5248]">Projected ETA</div>
                <div
                  className={`font-mono font-bold ${
                    deltaMin > 0 ? 'text-red-700' : 'text-emerald-800'
                  }`}
                >
                  {formatUtcTime(shipment.eta)} (
                  {deltaMin > 0 ? `+${deltaMin}m late` : `${Math.abs(deltaMin)}m buffer`})
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 pt-1 font-mono text-[11px] text-[#5C5248]">
              <MapPin className="h-3.5 w-3.5" />
              {shipment.last_lat.toFixed(4)}, {shipment.last_lng.toFixed(4)}
              {shipment.gps_accuracy_m != null && <span className="ml-2">±{Math.round(shipment.gps_accuracy_m)}m GPS</span>}
            </div>
            {shipment.route_provider && (
              <div className="font-mono text-[10px] text-[#5C5248]">
                {shipment.route_provider === 'osrm_road_estimate'
                  ? `OSRM ROAD ESTIMATE · ${shipment.route_distance_km?.toFixed(1) ?? '?'} km · NO LIVE TRAFFIC`
                  : 'STRAIGHT-LINE ETA FALLBACK'}
              </div>
            )}
            {shipment.status !== 'delivered' && (
              <div className="rounded border border-cyan-800 bg-cyan-100 p-2">
                <div className="font-mono text-[10px] font-black uppercase text-cyan-950">Phone driver link</div>
                <a className="block truncate font-mono text-[11px] font-bold text-cyan-950 underline" target="_blank" rel="noreferrer" href={`/driver/${encodeURIComponent(shipment.id)}`}>
                  {window.location.origin}/driver/{shipment.id}
                </a>
                {shipment.telemetry_source === 'phone' && onReleasePhone && (
                  <button type="button" onClick={() => onReleasePhone(shipment.id)} className="mt-1 cursor-pointer text-[11px] font-bold text-[#6E532C] underline">Release phone &amp; resume simulation</button>
                )}
              </div>
            )}
          </div>
        )}

        {linkedInventoryItem && (
          <div className="rounded border border-[#B99E6B] bg-[#EFE5D1] p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-extrabold uppercase text-[#5C5248]">
                Destination Hub Stock Impact
              </span>
              <span className="font-mono text-[10px] font-bold uppercase text-[#1E1B18]">
                {linkedInventoryItem.forecast.risk_tier} ·{' '}
                {Math.round(linkedInventoryItem.forecast.stockout_probability * 100)}% risk
              </span>
            </div>
            <div className="mt-1 font-bold text-[#1E1B18]">
              {linkedInventoryItem.hub_name} · {linkedInventoryItem.sku_name}
            </div>
            <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-[#5C5248]">
              <span>
                Avail: {linkedInventoryItem.available.toFixed(0)} {linkedInventoryItem.unit}
              </span>
              <span>Runway: {linkedInventoryItem.forecast.runway_hours.toFixed(1)}h</span>
            </div>
            {onInspectHubInventory && (
              <button
                type="button"
                onClick={() => onInspectHubInventory(linkedInventoryItem.hub_id, linkedInventoryItem.id)}
                className="mt-2 flex cursor-pointer items-center gap-1 font-mono text-[11px] font-bold text-[#1E1B18] underline hover:text-[#6E532C]"
              >
                Inspect 48h Forecast &amp; Restock Queue <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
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
                    {formatUtcTime(ev.occurred_at)}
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
