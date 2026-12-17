import { useState } from 'react'
import { ArrowRight, Clock, Package } from 'lucide-react'
import { formatUtcShort } from '../lib/format'
import { STATUS_META } from '../lib/statusMeta'
import type { ShipmentSummary } from '../lib/types'

interface ShipmentListProps {
  shipments: ShipmentSummary[]
  selectedId: string | null
  onSelect: (id: string) => void
}

type FilterMode = 'all' | 'alerts' | 'on_time' | 'delivered'

export function ShipmentList({ shipments, selectedId, onSelect }: ShipmentListProps) {
  const [filter, setFilter] = useState<FilterMode>('all')

  const filtered = shipments.filter((shipment) => {
    if (filter === 'alerts') return STATUS_META[shipment.status].isAlert
    if (filter === 'on_time') return shipment.status === 'on_time'
    if (filter === 'delivered') return shipment.status === 'delivered'
    return true
  })

  // Surface alerts first so operators spot broken promises immediately
  const sorted = [...filtered].sort((a, b) => {
    return (
      STATUS_META[a.status].sortRank - STATUS_META[b.status].sortRank || a.id.localeCompare(b.id)
    )
  })

  const alertCount = shipments.filter((shipment) => STATUS_META[shipment.status].isAlert).length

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
        <div className="mt-2 flex flex-wrap gap-1">
          {(
            [
              ['all', 'All'],
              ['alerts', `Alerts (${alertCount})`],
              ['on_time', 'On Time'],
              ['delivered', 'Delivered'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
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
          const isSelected = shipment.id === selectedId
          const meta = STATUS_META[shipment.status]
          return (
            <button
              key={shipment.id}
              type="button"
              onClick={() => onSelect(shipment.id)}
              className={`manila-card w-full cursor-pointer rounded p-3 text-left transition hover:-translate-y-0.5 ${
                isSelected ? 'ring-2 ring-[#1E1B18]' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-black text-[#1E1B18]">
                      {shipment.id}
                    </span>
                    <span className="text-[11px] text-[#6E532C]">· {shipment.order_id}</span>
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
