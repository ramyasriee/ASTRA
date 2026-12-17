import { ArrowRight, Clock, Package, Search, X } from 'lucide-react'
import { formatUtcShort } from '../lib/format'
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

export function ShipmentList({
  allShipments,
  filteredShipments,
  focusedId,
  filter,
  searchQuery,
  onFilterChange,
  onSearchChange,
  onSearchSubmit,
  onSelect,
}: ShipmentListProps) {
  // Surface alerts first so operators spot broken promises immediately
  const sorted = [...filteredShipments].sort((a, b) => {
    return (
      STATUS_META[a.status].sortRank - STATUS_META[b.status].sortRank || a.id.localeCompare(b.id)
    )
  })

  const totalCount = allShipments.length
  const alertCount = allShipments.filter((s) => STATUS_META[s.status].isAlert).length
  const onTimeCount = allShipments.filter((s) => s.status === 'on_time').length
  const deliveredCount = allShipments.filter((s) => s.status === 'delivered').length

  return (
    <section className="flex h-full flex-col overflow-hidden rounded-lg border-2 border-[#D4BC8B] bg-[#EFE5D1]">
      <div className="border-b border-[#D4BC8B] px-3 py-2.5">
        <div className="flex items-center justify-between">
          <h2 className="font-mono text-xs font-extrabold uppercase tracking-wider text-[#3A3128]">
            Active Promises ({sorted.length})
          </h2>
          {alertCount > 0 && (
            <span className="stamp-alert rounded px-1.5 py-0.5 font-mono text-[10px]">
              {alertCount} Alert{alertCount > 1 ? 's' : ''}
            </span>
          )}
        </div>

        <form
          className="mt-2 flex items-center gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            onSearchSubmit()
          }}
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E532C]" />
            <input
              id="shipment-search"
              name="shipmentSearch"
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search SHP-101, order, customer..."
              aria-label="Search shipment"
              className="w-full rounded border border-[#B99E6B] bg-[#F6F1E7] py-1.5 pl-8 pr-7 font-mono text-xs font-semibold text-[#1E1B18] placeholder:text-[#8A7B68] focus:border-[#1E1B18] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => onSearchChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-[#6E532C] hover:text-[#1E1B18]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            className="cursor-pointer rounded border border-[#3A3128] bg-[#1E1B18] px-2.5 py-1.5 text-[11px] font-bold text-[#F6F1E7] hover:bg-[#3A3128]"
          >
            Locate
          </button>
        </form>

        <div className="mt-2 flex flex-wrap gap-1">
          {(
            [
              ['all', `All (${totalCount})`],
              ['alerts', `Alerts (${alertCount})`],
              ['on_time', `On Time (${onTimeCount})`],
              ['delivered', `Delivered (${deliveredCount})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => onFilterChange(key)}
              className={`cursor-pointer rounded px-2 py-1 text-[11px] font-bold transition ${
                filter === key
                  ? 'bg-[#1E1B18] text-[#F6F1E7]'
                  : 'bg-[#F6F1E7] text-[#5C5248] hover:bg-[#E7D8B9]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        {sorted.map((shipment) => {
          const isFocused = shipment.id === focusedId
          const meta = STATUS_META[shipment.status]
          return (
            <button
              key={shipment.id}
              type="button"
              onClick={() => onSelect(shipment.id)}
              className={`manila-card w-full cursor-pointer rounded p-3 text-left transition hover:-translate-y-0.5 ${
                isFocused ? 'ring-2 ring-[#1E1B18]' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-black text-[#1E1B18]">
                      {shipment.id}
                    </span>
                    <span className="text-[11px] text-[#6E532C]">· {shipment.order_id}</span>
                    {shipment.shipment_kind === 'supplier_restock' && (
                      <span className="rounded border border-sky-700 bg-sky-100 px-1 py-0.2 font-mono text-[9px] font-bold uppercase text-sky-900">
                        Restock
                      </span>
                    )}
                    {shipment.shipment_kind === 'hub_transfer' && (
                      <span className="rounded border border-violet-700 bg-violet-100 px-1 py-0.2 font-mono text-[9px] font-bold uppercase text-violet-900">
                        Transfer
                      </span>
                    )}
                    <ShipmentSourceBadge source={shipment.telemetry_source} />
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-[#1E1B18]">
                    {shipment.customer}
                  </div>
                </div>
                <span
                  className={`${meta.pillClass} rounded px-2 py-0.5 font-mono text-[10px] font-bold uppercase`}
                >
                  {meta.label}
                </span>
              </div>

              <div className="mt-2 flex items-center gap-1.5 text-xs font-medium text-[#4A3A22]">
                <span>{shipment.origin}</span>
                <ArrowRight className="h-3 w-3 shrink-0" />
                <span>{shipment.destination}</span>
              </div>

              <div className="mt-2 flex items-center justify-between border-t border-[#DFC99B] pt-2 text-[11px] text-[#5C5248]">
                <span className="flex items-center gap-1 truncate">
                  <Package className="h-3 w-3 shrink-0" />
                  <span className="truncate">{shipment.product}</span>
                </span>
                <span className="ml-2 flex shrink-0 items-center gap-1 font-mono font-semibold">
                  <Clock className="h-3 w-3" />
                  ETA {formatUtcShort(shipment.eta)} / Due {formatUtcShort(shipment.due_at)}
                </span>
              </div>
            </button>
          )
        })}
        {sorted.length === 0 && (
          <div className="rounded border border-dashed border-[#C7B083] p-6 text-center text-xs text-[#5C5248]">
            No shipments match this filter.
          </div>
        )}
      </div>
    </section>
  )
}
