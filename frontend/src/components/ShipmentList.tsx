import { memo, useDeferredValue } from 'react'
import { ArrowRight, Clock3, Package, Search, Truck, X } from 'lucide-react'
import { formatPlace, formatTimeShort } from '../lib/format'
import { STATUS_META } from '../lib/statusMeta'
import { ShipmentSourceBadge } from './ShipmentSourceBadge'
import type { ShipmentSummary } from '../lib/types'

export type FilterMode = 'all' | 'alerts' | 'on_time' | 'delivered'

interface ShipmentListProps {
  allShipments: ShipmentSummary[]
  filteredShipments: ShipmentSummary[]
  focusedId: string | null
  filter: FilterMode
  searchQuery: string
  onFilterChange: (mode: FilterMode) => void
  onSearchChange: (query: string) => void
  onSearchSubmit: () => void
  onSelect: (id: string) => void
}

const DeliveryCard = memo(function DeliveryCard({ shipment, selected, onSelect }: { shipment: ShipmentSummary; selected: boolean; onSelect: (id: string) => void }) {
  const meta = STATUS_META[shipment.status]
  const kind = shipment.shipment_kind === 'supplier_restock' ? 'Stock delivery' : shipment.shipment_kind === 'hub_transfer' ? 'Warehouse transfer' : null
  return (
    <button type="button" className="delivery-card" aria-pressed={selected} aria-label={`View delivery for ${shipment.customer}`} onClick={() => onSelect(shipment.id)}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="package-icon"><Package className="h-4 w-4" aria-hidden="true" /></span>
          <div className="min-w-0">
            <div className="text-[11px] text-[var(--muted)]">{kind ?? 'Customer delivery'}</div>
            <div className="mt-0.5 truncate text-sm font-semibold text-[var(--text)]">{shipment.customer}</div>
          </div>
        </div>
        <span className={`status-pill ${meta.pillClass}`}>{meta.label}</span>
      </div>
      <div className="delivery-route">
        <div><div className="detail-label">From</div><div className="mt-1 text-[13px] font-semibold">{formatPlace(shipment.origin)}</div></div>
        <span className="route-connector"><Truck className="h-3.5 w-3.5" aria-hidden="true" /></span>
        <div><div className="detail-label">To</div><div className="mt-1 text-[13px] font-semibold">{formatPlace(shipment.destination)}</div></div>
      </div>
      <div className="mb-3 flex items-center gap-2 text-xs text-[var(--muted)]"><Package className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{shipment.quantity} × {shipment.product}</span></div>
      <div className="delivery-meta">
        <ShipmentSourceBadge source={shipment.telemetry_source} />
        <span className="ml-auto flex items-center gap-1 whitespace-nowrap"><Clock3 className="h-3.5 w-3.5" />{shipment.status === 'delivered' ? 'Completed' : 'Arrives'} {formatTimeShort(shipment.eta)}<ArrowRight className="h-3 w-3" /></span>
      </div>
    </button>
  )
})

export function ShipmentList(props: ShipmentListProps) {
  const { allShipments, filteredShipments, focusedId, filter, searchQuery, onFilterChange, onSearchChange, onSearchSubmit, onSelect } = props
  const deferredShipments = useDeferredValue(filteredShipments)
  const sorted = [...deferredShipments].sort((a, b) => STATUS_META[a.status].sortRank - STATUS_META[b.status].sortRank || a.id.localeCompare(b.id))
  const alertCount = allShipments.filter((s) => STATUS_META[s.status].isAlert).length
  const onTimeCount = allShipments.filter((s) => s.status === 'on_time').length
  const deliveredCount = allShipments.filter((s) => s.status === 'delivered').length
  return (
    <section className="deliveries-panel surface-card" aria-labelledby="deliveries-title">
      <div className="deliveries-header">
        <div className="flex items-center justify-between gap-3">
          <div><h2 id="deliveries-title" className="section-title">Deliveries <span className="font-normal text-[var(--muted)]">{allShipments.length}</span></h2><p className="section-description">Choose a delivery to see its progress.</p></div>
          {alertCount > 0 ? <span className="status-pill status-at_risk">{alertCount} need attention</span> : null}
        </div>
        <form className="relative mt-4" onSubmit={(event) => { event.preventDefault(); onSearchSubmit() }}>
          <Search className="pointer-events-none absolute left-3 top-3 z-10 h-4 w-4 text-[var(--muted)]" />
          <input id="shipment-search" name="shipmentSearch" value={searchQuery} onChange={(event) => onSearchChange(event.target.value)} aria-label="Search shipment" placeholder="Search customer or destination" className="text-field search-field" />
          {searchQuery ? <button type="button" aria-label="Clear search" onClick={() => onSearchChange('')} className="absolute right-9 top-2 flex h-7 w-7 items-center justify-center text-[var(--muted)]"><X className="h-4 w-4" /></button> : null}
          <button type="submit" aria-label="Find on map" className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-md text-[var(--blue)] hover:bg-[var(--blue-soft)]"><ArrowRight className="h-4 w-4" /></button>
        </form>
        <div className="delivery-filters" aria-label="Filter deliveries">
          {([['all', `All ${allShipments.length}`], ['alerts', `Attention ${alertCount}`], ['on_time', `On the way ${onTimeCount}`], ['delivered', `Delivered ${deliveredCount}`]] as const).map(([key, label]) => (
            <button key={key} type="button" className="delivery-filter" aria-pressed={filter === key} onClick={() => onFilterChange(key)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="delivery-list">
        {sorted.map((shipment) => <DeliveryCard key={shipment.id} shipment={shipment} selected={shipment.id === focusedId} onSelect={onSelect} />)}
        {sorted.length === 0 ? <div className="p-8 text-center text-sm text-[var(--muted)]">No deliveries match your search.<br /><span className="text-xs">Try another customer or choose “All”.</span></div> : null}
      </div>
    </section>
  )
}
