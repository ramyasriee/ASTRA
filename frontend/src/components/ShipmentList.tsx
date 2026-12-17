import { useState } from 'react'
import { ArrowRight, Clock, Package } from 'lucide-react'
import type { ShipmentStatus, ShipmentSummary } from '../lib/types'

interface ShipmentListProps {
  shipments: ShipmentSummary[]
  selectedId: string | null
  onSelect: (id: string) => void
}

type FilterMode = 'all' | 'alerts' | 'on_time' | 'delivered'

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function StatusStamp({ status }: { status: ShipmentStatus }) {
  if (status === 'at_risk') {
    return (
      <span className="stamp-alert rounded px-2 py-0.5 font-mono text-[10px]">
        AT RISK
      </span>
    )
  }
  if (status === 'silent') {
    return (
      <span className="stamp-alert rounded px-2 py-0.5 font-mono text-[10px]">
        SILENT
      </span>
    )
  }
  if (status === 'delivered') {
    return (
      <span className="rounded border border-sky-700 bg-sky-100 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-sky-900">
        Delivered
      </span>
    )
  }
  return (
    <span className="rounded border border-emerald-700 bg-emerald-100 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-emerald-900">
      On Time
    </span>
  )
}

export function ShipmentList({ shipments, selectedId, onSelect }: ShipmentListProps) {
  const [filter, setFilter] = useState<FilterMode>('all')

  const filtered = shipments.filter((s) => {
    if (filter === 'alerts') return s.status === 'at_risk' || s.status === 'silent'
    if (filter === 'on_time') return s.status === 'on_time'
    if (filter === 'delivered') return s.status === 'delivered'
    return true
  })

  // Surface alerts first so operators spot broken promises immediately
  const sorted = [...filtered].sort((a, b) => {
    const rank: Record<ShipmentStatus, number> = {
      silent: 0,
      at_risk: 1,
      on_time: 2,
      delivered: 3,
    }
    return rank[a.status] - rank[b.status] || a.id.localeCompare(b.id)
  })

  const alertCount = shipments.filter((s) => s.status === 'at_risk' || s.status === 'silent').length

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
        {sorted.map((s) => {
          const isSelected = s.id === selectedId
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelect(s.id)}
              className={`manila-card w-full cursor-pointer rounded p-3 text-left transition hover:-translate-y-0.5 ${
                isSelected ? 'ring-2 ring-[#1E1B18]' : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-black text-[#1E1B18]">{s.id}</span>
                    <span className="text-[11px] text-[#6E532C]">· {s.order_id}</span>
                  </div>
                  <div className="mt-0.5 text-sm font-bold text-[#1E1B18]">{s.customer}</div>
                </div>
                <StatusStamp status={s.status} />
              </div>

              <div className="mt-2 flex items-center gap-1.5 text-xs font-medium text-[#4A3A22]">
                <span>{s.origin}</span>
                <ArrowRight className="h-3 w-3 shrink-0" />
                <span>{s.destination}</span>
              </div>

              <div className="mt-2 flex items-center justify-between border-t border-[#DFC99B] pt-2 text-[11px] text-[#5C5248]">
                <span className="flex items-center gap-1 truncate">
                  <Package className="h-3 w-3 shrink-0" />
                  <span className="truncate">{s.product}</span>
                </span>
                <span className="ml-2 flex shrink-0 items-center gap-1 font-mono font-semibold">
                  <Clock className="h-3 w-3" />
                  ETA {formatTime(s.eta)} / Due {formatTime(s.due_at)}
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
