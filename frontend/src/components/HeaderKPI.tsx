import { Activity, AlertTriangle, CheckCircle2, Radio, Wifi, WifiOff } from 'lucide-react'
import { formatUtcTime } from '../lib/format'
import type { ConnectionState, DashboardKPIs } from '../lib/types'

interface HeaderKPIProps {
  kpis: DashboardKPIs
  simulated: boolean
  connectionState: ConnectionState
  lastUpdatedAt: string | null
}

export function HeaderKPI({ kpis, simulated, connectionState, lastUpdatedAt }: HeaderKPIProps) {
  const isConnected = connectionState === 'connected'

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[#D4BC8B] bg-[#EFE5D1] px-5 py-3">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded border-2 border-[#1E1B18] bg-[#F2E4C6] font-mono text-lg font-black text-[#1E1B18] shadow-[2px_2px_0px_#1E1B18]">
          PT
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-black tracking-tight text-[#1E1B18]">
              PAPERTRAIL CONTROL ROOM
            </h1>
            {simulated && (
              <span className="rounded border border-[#8C6D3F] bg-[#F8EED8] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#6E532C]">
                Simulated Feed
              </span>
            )}
          </div>
          <p className="text-xs text-[#5C5248]">
            Dunder Mifflin Supply Chain (Bengaluru &amp; Karnataka) — Tracking delivery promises, not just trucks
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
              ? 'WS Live'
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
            <Radio className="h-3.5 w-3.5" /> {kpis.silent} Silent
          </span>
          <span className="flex items-center gap-1 text-sky-800">
            <Activity className="h-3.5 w-3.5" /> {kpis.delivered} Delivered
          </span>
        </div>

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
