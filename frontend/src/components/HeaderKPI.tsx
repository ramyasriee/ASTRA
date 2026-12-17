import {
  Activity,
  AlertTriangle,
  Bot,
  Boxes,
  Building2,
  CheckCircle2,
  Map as MapIcon,
  PackagePlus,
  Radio,
  Smartphone,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { formatUtcTime } from '../lib/format'
import type { ConnectionState, DashboardKPIs, InventoryKPIs } from '../lib/types'

export type ControlRoomTab = 'dispatch' | 'inventory'

interface HeaderKPIProps {
  kpis: DashboardKPIs
  inventoryKpis?: InventoryKPIs | null
  autopilotEnabled?: boolean
  activeTab?: ControlRoomTab
  onTabChange?: (tab: ControlRoomTab) => void
  simulated: boolean
  connectionState: ConnectionState
  lastUpdatedAt: string | null
  livePhoneCount?: number
  onCreateShipment?: () => void
  onManageHubs?: () => void
}

export function HeaderKPI({
  kpis,
  inventoryKpis,
  autopilotEnabled = false,
  activeTab = 'dispatch',
  onTabChange,
  simulated,
  connectionState,
  lastUpdatedAt,
  livePhoneCount = 0,
  onCreateShipment,
  onManageHubs,
}: HeaderKPIProps) {
  const isConnected = connectionState === 'connected'
  const atRiskSkuCount = inventoryKpis
    ? inventoryKpis.critical_count + inventoryKpis.stocked_out_count + inventoryKpis.watch_count
    : 0
  const pendingRestocks = inventoryKpis?.pending_restocks ?? 0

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
                Live + Demo Feed
              </span>
            )}
          </div>
          <p className="text-xs text-[#5C5248]">
            Dunder Mifflin Supply Chain (Bengaluru &amp; Karnataka) — Tracking delivery promises, not just trucks
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {onManageHubs && (
          <button type="button" onClick={onManageHubs} className="flex cursor-pointer items-center gap-1.5 rounded border border-[#B99E6B] bg-[#F6F1E7] px-3 py-1.5 text-xs font-bold text-[#1E1B18] hover:bg-[#E7D8B9]">
            <Building2 className="h-4 w-4" /> Manage Hubs
          </button>
        )}
        {onCreateShipment && (
          <button type="button" onClick={onCreateShipment} className="flex cursor-pointer items-center gap-1.5 rounded border-2 border-[#1E1B18] bg-[#1E1B18] px-3 py-1.5 text-xs font-bold text-[#F6F1E7] hover:bg-[#3A3128]">
            <PackagePlus className="h-4 w-4" /> New Shipment
          </button>
        )}
        <div title="Shipments receiving real phone GPS" className={`flex items-center gap-1.5 rounded border px-3 py-1.5 font-mono text-xs font-black uppercase ${livePhoneCount > 0 ? 'border-cyan-800 bg-cyan-100 text-cyan-950' : 'border-[#D4BC8B] bg-[#F6F1E7] text-[#5C5248]'}`}>
          <Smartphone className="h-4 w-4" /> {livePhoneCount} Live Phone{livePhoneCount === 1 ? '' : 's'}
        </div>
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

        {onTabChange && (
          <nav
            aria-label="Control Room Views"
            className="flex items-center gap-1 rounded border-2 border-[#1E1B18] bg-[#F6F1E7] p-0.5"
          >
            <button
              type="button"
              onClick={() => onTabChange('dispatch')}
              className={`flex cursor-pointer items-center gap-1.5 rounded px-2.5 py-1 text-xs font-bold transition ${
                activeTab === 'dispatch'
                  ? 'bg-[#1E1B18] text-[#F6F1E7]'
                  : 'text-[#3A3128] hover:bg-[#EFE5D1]'
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" />
              Dispatch &amp; Map
            </button>
            <button
              type="button"
              onClick={() => onTabChange('inventory')}
              className={`flex cursor-pointer items-center gap-1.5 rounded px-2.5 py-1 text-xs font-bold transition ${
                activeTab === 'inventory'
                  ? 'bg-[#1E1B18] text-[#F6F1E7]'
                  : 'text-[#3A3128] hover:bg-[#EFE5D1]'
              }`}
            >
              <Boxes className="h-3.5 w-3.5" />
              Inventory &amp; Agent
              {(atRiskSkuCount > 0 || pendingRestocks > 0) && (
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-black ${
                    inventoryKpis && inventoryKpis.critical_count + inventoryKpis.stocked_out_count > 0
                      ? 'bg-red-700 text-white'
                      : 'bg-amber-600 text-white'
                  }`}
                >
                  {pendingRestocks > 0 ? pendingRestocks : atRiskSkuCount}
                </span>
              )}
              {autopilotEnabled && (
                <span
                  title="Autopilot Enabled"
                  className="flex items-center gap-0.5 rounded bg-emerald-700 px-1 py-0.5 font-mono text-[9px] font-bold uppercase text-white"
                >
                  <Bot className="h-2.5 w-2.5" /> Auto
                </span>
              )}
            </button>
          </nav>
        )}
      </div>
    </header>
  )
}
