import { useEffect, useState } from 'react'
import { ArrowRight, Check, CheckCircle2, Clock3, Copy, ExternalLink, LoaderCircle, MapPin, Package, Smartphone, Warehouse, X } from 'lucide-react'
import { fetchShipmentDetail } from '../lib/api'
import { eventDescription, eventTitle, readableRisk } from '../lib/displayText'
import { formatDateTime, formatDuration, formatMoney, formatTime } from '../lib/format'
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

export function ShipmentDrawer({ shipmentId, liveShipment, linkedInventoryItem, auditTick, onInspectHubInventory, onReleasePhone, onClose }: ShipmentDrawerProps) {
  const [detail, setDetail] = useState<ShipmentDetailResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [copied, setCopied] = useState(false)
  const lastEventKey = liveShipment?.last_event_at ?? ''
  const liveStatus = liveShipment?.status ?? ''

  useEffect(() => {
    setCopied(false)
    if (!shipmentId) {
      setDetail(null)
      return
    }
    if (detail?.shipment.id === shipmentId && !liveShipment?.last_event_at) return
    let cancelled = false
    setLoading(true)
    fetchShipmentDetail(shipmentId).then((result) => {
      if (!cancelled) { setDetail(result); setError(false) }
    }).catch(() => {
      if (!cancelled) setError(true)
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => { cancelled = true }
  }, [shipmentId, lastEventKey, liveStatus, auditTick])

  const shipment = liveShipment ?? detail?.shipment
  if (!shipmentId || !shipment) return null
  const deltaMin = Math.round((new Date(shipment.eta).getTime() - new Date(shipment.due_at).getTime()) / 60000)
  const chronologicalEvents = [...(detail?.events ?? [])].sort((a, b) => a.occurred_at.localeCompare(b.occurred_at))
  const events = chronologicalEvents.length > 6
    ? [chronologicalEvents[0], ...chronologicalEvents.slice(-5)]
    : chronologicalEvents
  const meta = STATUS_META[shipment.status]
  const driverUrl = `${window.location.origin}/driver/${encodeURIComponent(shipment.id)}`
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(driverUrl); setCopied(true) } catch { window.open(driverUrl, '_blank', 'noopener,noreferrer') }
  }

  return (
    <aside className="shipment-detail-panel surface-card" aria-label={`Delivery details for ${shipment.customer}`}>
      <div className="detail-section">
        <div className="flex items-start justify-between gap-3">
          <div><p className="detail-label">Delivery overview</p><h2 className="mt-1.5 text-[17px] font-bold leading-snug">{shipment.customer}</h2></div>
          <button type="button" className="icon-button shipment-detail-close" aria-label="Close delivery details" onClick={onClose}><X className="h-4 w-4" /></button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2"><span className={`status-pill ${meta.pillClass}`}>{meta.label}</span><ShipmentSourceBadge source={shipment.telemetry_source} /></div>
      </div>

      <div className="detail-section">
        <h3 className="section-title">Delivery details</h3>
        <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-5">
          <div><div className="detail-label">Products</div><div className="detail-value">{shipment.quantity} × {shipment.product}</div></div>
          <div><div className="detail-label">Order value</div><div className="detail-value">{formatMoney(shipment.value)}</div></div>
          <div><div className="detail-label">Promised arrival</div><div className="detail-value">{formatTime(shipment.due_at)}</div></div>
          <div><div className="detail-label">{shipment.status === 'delivered' ? 'Arrived' : 'Expected arrival'}</div><div className={`detail-value ${deltaMin > 0 ? 'text-[var(--red)]' : 'text-[var(--green)]'}`}>{formatTime(shipment.eta)}{shipment.status !== 'delivered' ? <span className="mt-1 block text-[11px] font-normal">{deltaMin > 0 ? `${formatDuration(deltaMin)} later than promised` : `${formatDuration(deltaMin)} before the promise`}</span> : null}</div></div>
          <div className="col-span-2"><div className="detail-label">Supplier</div><div className="detail-value">{shipment.supplier_name}</div></div>
          {shipment.route_distance_km ? <div><div className="detail-label">Route distance</div><div className="detail-value">{shipment.route_distance_km.toFixed(1)} km</div></div> : null}
          {shipment.gps_accuracy_m != null ? <div><div className="detail-label">Location accuracy</div><div className="detail-value">Within {Math.round(shipment.gps_accuracy_m)} metres</div></div> : null}
        </div>
        <p className="mt-4 text-[11px] leading-relaxed text-[var(--muted)]">{shipment.route_provider === 'osrm_road_estimate' ? 'Arrival and distance use an estimated road route, not live traffic.' : 'A direct-line estimate is being used because a road route is unavailable.'}</p>
      </div>

      {linkedInventoryItem ? <div className="detail-section">
        <div className="flex items-center gap-2"><Warehouse className="h-4 w-4 text-[var(--muted)]" /><h3 className="section-title">Destination stock</h3></div>
        <p className="mt-3 text-[13px] font-semibold">{linkedInventoryItem.hub_name}</p>
        <p className="mt-1 text-xs text-[var(--muted)]">{linkedInventoryItem.sku_name}</p>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="soft-card p-3"><div className="detail-label">Available now</div><div className="detail-value">{linkedInventoryItem.available.toFixed(0)} {linkedInventoryItem.unit}</div></div>
          <div className="soft-card p-3"><div className="detail-label">Stock lasts about</div><div className="detail-value">{formatDuration(linkedInventoryItem.forecast.runway_hours * 60)}</div></div>
        </div>
        {onInspectHubInventory ? <button type="button" className="text-link mt-4 flex items-center gap-1.5 text-xs" onClick={() => onInspectHubInventory(linkedInventoryItem.hub_id, linkedInventoryItem.id)}>View stock forecast <ArrowRight className="h-3.5 w-3.5" /></button> : null}
      </div> : null}

      {shipment.status !== 'delivered' ? <div className="detail-section">
        <div className="flex items-center gap-2"><Smartphone className="h-4 w-4 text-[var(--muted)]" /><h3 className="section-title">Driver’s phone</h3></div>
        <p className="section-description">Open the delivery link on a phone to share its real location.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={driverUrl} target="_blank" rel="noreferrer" className="primary-button">Open driver page <ExternalLink className="h-3.5 w-3.5" /></a>
          <button type="button" className="secondary-button" onClick={() => void copyLink()}>{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copied ? 'Link copied' : 'Copy link'}</button>
        </div>
        {shipment.telemetry_source === 'phone' && onReleasePhone ? <button type="button" className="text-link mt-3 text-xs" onClick={() => onReleasePhone(shipment.id)}>Disconnect phone and return to demo movement</button> : null}
      </div> : null}

      <div className="detail-section">
        <div className="flex items-center justify-between gap-2"><h3 className="section-title">Delivery journey</h3>{loading ? <LoaderCircle className="h-4 w-4 animate-spin text-[var(--muted)]" aria-label="Updating journey" /> : null}</div>
        {error ? <p className="mt-3 text-xs text-[var(--red)]">The journey could not be refreshed. The latest delivery details are still shown.</p> : null}
        <div className="journey mt-5">
          <div className="journey-step is-complete"><span className="journey-dot" /><div><div className="text-[13px] font-semibold">Leaving {shipment.origin}</div><div className="mt-1 text-xs leading-relaxed text-[var(--muted)]">{shipment.supplier_name}</div></div></div>
          {events.map((event) => <div key={event.event_id} className={`journey-step ${event.type === 'delivered' ? 'is-complete' : 'is-current'}`}><span className="journey-dot" /><div><div className="text-[13px] font-semibold">{eventTitle(event)}</div><div className="mt-1 text-xs leading-relaxed text-[var(--muted)]">{eventDescription(event)}</div><div className="mt-1.5 flex items-center gap-1 text-[11px] text-[var(--muted)]"><Clock3 className="h-3 w-3" />{formatDateTime(event.occurred_at)}</div></div></div>)}
          {events.length === 0 ? <div className="journey-step is-current"><span className="journey-dot" /><div><div className="text-[13px] font-semibold">{shipment.status === 'delivered' ? 'Delivered' : 'On the way to destination'}</div><div className="mt-1 flex items-start gap-1 text-xs text-[var(--muted)]"><MapPin className="mt-0.5 h-3 w-3 shrink-0" />{shipment.destination}</div></div></div> : null}
          {shipment.status === 'delivered' && !events.some((event) => event.type === 'delivered') ? <div className="journey-step is-complete"><span className="journey-dot" /><div className="flex items-center gap-1.5 text-[13px] font-semibold"><CheckCircle2 className="h-4 w-4 text-[var(--green)]" />Delivered successfully</div></div> : null}
        </div>
        {linkedInventoryItem?.forecast.risk_drivers.length ? <p className="mt-5 border border-[var(--amber)] bg-[var(--amber-soft)] p-3 text-xs leading-relaxed text-[var(--amber)]"><Package className="mr-1 inline h-3.5 w-3.5" />{readableRisk(linkedInventoryItem.forecast.risk_drivers[0])}</p> : null}
      </div>
    </aside>
  )
}
