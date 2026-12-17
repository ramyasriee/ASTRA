import { Activity, AlertTriangle, ArrowLeft, CheckCircle2, PauseCircle, Wifi, WifiOff } from 'lucide-react'
import { formatUtcTime } from '../lib/format'
import type { ConnectionState, DashboardKPIs } from '../lib/types'

interface HeaderKPIProps {
  kpis: DashboardKPIs
  connectionState: ConnectionState
  lastUpdatedAt: string | null
  onNewDispatch: () => void
}

export function HeaderKPI({
  kpis,
  connectionState,
  lastUpdatedAt,
  onNewDispatch,
}: HeaderKPIProps) {
  const isConnected = connectionState === 'connected'

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[#D4BC8B] bg-[#EFE5D1] px-5 py-3">
      <div className="flex items-center gap-3">
        <a
          href="/"
          className="flex items-center gap-1 rounded border-2 border-[#1E1B18] bg-[#F6F1E7] px-2.5 py-1.5 font-mono text-[11px] font-black uppercase tracking-wider text-[#1E1B18] shadow-[2px_2px_0px_#1E1B18] transition hover:bg-[#E7D8B9]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Main Screen
        </a>
        <div className="flex h-10 w-10 items-center justify-center rounded border-2 border-[#1E1B18] bg-[#F2E4C6] font-mono text-lg font-black text-[#1E1B18] shadow-[2px_2px_0px_#1E1B18]">
          PT
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-black tracking-tight text-[#1E1B18]">
              PAPERTRAIL CONTROL ROOM
            </h1>
            <span className="rounded border border-[#8C6D3F] bg-[#F8EED8] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#6E532C]">
              SSE Live Telemetry
            </span>
          </div>
          <p className="text-xs text-[#5C5248]">
            Dunder Mifflin Supply Chain — Real-time branch corridors &amp; delivery promises
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2 rounded border border-[#D4BC8B] bg-[#F6F1E7] px-3 py-1.5 text-xs">
          {isConnected ? (
            <Wifi className="h-3.5 w-3.5 text-emerald-700" />
          ) : (
            <WifiOff className="h-3.5 w-3.5 animate-pulse text-amber-700" />
          )}
          <span className="font-mono font-bold uppercase tracking-wider text-[#1E1B18]">
            {connectionState === 'connected'
              ? 'SSE Live'
              : connectionState === 'reconnecting'
                ? 'Reconnecting...'
                : 'Connecting...'}
          </span>
          {lastUpdatedAt && (
            <span className="hidden text-[11px] text-[#786B5D] sm:inline">
              · {formatUtcTime(lastUpdatedAt)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 rounded border border-[#D4BC8B] bg-[#F6F1E7] px-3 py-1.5 text-xs font-semibold">
          <span className="flex items-center gap-1 text-emerald-800">
            <CheckCircle2 className="h-3.5 w-3.5" /> {kpis.on_time} On Time
          </span>
          <span className="flex items-center gap-1 text-red-800">
            <AlertTriangle className="h-3.5 w-3.5" /> {kpis.at_risk} At Risk
          </span>
          <span className="flex items-center gap-1 text-amber-800">
            <PauseCircle className="h-3.5 w-3.5" /> {kpis.hold} Hold
          </span>
          <span className="flex items-center gap-1 text-sky-800">
            <Activity className="h-3.5 w-3.5" /> {kpis.delivered} Delivered
          </span>
        </div>

        <button
          type="button"
          onClick={onNewDispatch}
          className="cursor-pointer rounded border-2 border-[#1E1B18] bg-[#B91C1C] px-3 py-1.5 font-mono text-xs font-black uppercase tracking-wider text-white shadow-[2px_2px_0px_#1E1B18] transition hover:bg-red-800"
        >
          + New Dispatch
        </button>

        <div className="manila-card rounded px-4 py-1.5 text-right">
          <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#5C5248]">
            Promises on Track
          </div>
          <div className="font-mono text-xl font-black leading-tight text-[#1E1B18]">
            {kpis.promises_on_track_pct.toFixed(1)}%
          </div>
        </div>
      </div>
    </header>
  )
}
