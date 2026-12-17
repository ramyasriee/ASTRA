import { Radio, Smartphone } from 'lucide-react'
import type { TelemetrySource } from '../lib/types'

export function ShipmentSourceBadge({ source }: { source?: TelemetrySource }) {
  if (source === 'phone') {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-cyan-700 bg-cyan-100 px-1.5 py-0.5 font-mono text-[9px] font-black uppercase text-cyan-950">
        <Smartphone className="h-2.5 w-2.5" /> Live GPS
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded border border-[#8C6D3F] bg-[#F8EED8] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-[#6E532C]">
      <Radio className="h-2.5 w-2.5" /> Demo sim
    </span>
  )
}
