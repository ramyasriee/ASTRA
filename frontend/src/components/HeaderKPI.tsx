import { Boxes, Building2, ClipboardCheck, Map, PackagePlus, Radio, Smartphone, Wifi } from 'lucide-react'
import { BrandMark } from './BrandMark'
import { formatTime } from '../lib/format'
import type { ConnectionState, DashboardKPIs, InventoryKPIs } from '../lib/types'

export type ControlRoomTab = 'dispatch' | 'inventory' | 'exceptions'

interface HeaderKPIProps {
  kpis: DashboardKPIs
  inventoryKpis?: InventoryKPIs | null
  openExceptions?: number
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
  openExceptions = 0,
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
  const needsAttention = kpis.at_risk + kpis.silent
  const pendingRestocks = inventoryKpis?.pending_restocks ?? 0
  return (
    <header className="app-header">
      <div className="header-main">
        <a href="/" className="flex items-center gap-3 text-[var(--text)] no-underline" aria-label="PaperTrail home">
          <BrandMark />
          <span>
            <h1 className="brand-name">PaperTrail</h1>
            <p className="brand-subtitle">Dunder Mifflin · Bengaluru and Karnataka</p>
          </span>
        </a>
        <nav className="view-tabs" aria-label="Workspace">
          <button type="button" role="tab" aria-selected={activeTab === 'dispatch'} className="view-tab" onClick={() => onTabChange?.('dispatch')}>
            <Map className="h-4 w-4" aria-hidden="true" /> Deliveries
          </button>
          <button type="button" role="tab" aria-selected={activeTab === 'inventory'} className="view-tab" onClick={() => onTabChange?.('inventory')}>
            <Boxes className="h-4 w-4" aria-hidden="true" /> Stock & restocking
            {pendingRestocks > 0 ? <span className="rounded-full bg-[var(--amber-soft)] px-1.5 py-0.5 text-[11px] text-[var(--amber)]">{pendingRestocks}</span> : null}
            {autopilotEnabled ? <span className="text-[11px] font-normal text-[var(--green)]">Auto</span> : null}
          </button>
          <button type="button" role="tab" aria-selected={activeTab === 'exceptions'} className="view-tab" onClick={() => onTabChange?.('exceptions')}>
            <ClipboardCheck className="h-4 w-4" aria-hidden="true" /> Exceptions
            {openExceptions > 0 ? <span className="rounded-full bg-[var(--red-soft)] px-1.5 py-0.5 text-[11px] text-[var(--red)]">{openExceptions}</span> : null}
          </button>
        </nav>
        <div className="header-actions ml-auto flex items-center gap-2">
          {onManageHubs ? <button type="button" className="secondary-button" onClick={onManageHubs}><Building2 className="h-4 w-4" aria-hidden="true" /> Warehouses</button> : null}
          {onCreateShipment ? <button type="button" className="primary-button" onClick={onCreateShipment}><PackagePlus className="h-4 w-4" aria-hidden="true" /> New delivery</button> : null}
        </div>
      </div>
      <div className="header-summary">
        <div className="summary-item"><span className="summary-dot bg-[#36956e]" /><span><strong>{kpis.on_time}</strong> on the way</span></div>
        <div className="summary-item"><span className="summary-dot bg-[#d65c64]" /><span><strong>{kpis.at_risk}</strong> may arrive late</span></div>
        <div className="summary-item"><span className="summary-dot bg-[#d99a35]" /><span><strong>{kpis.silent}</strong> without location</span></div>
        <div className="summary-item"><span className="summary-dot bg-[#4b83d7]" /><span><strong>{kpis.delivered}</strong> delivered</span></div>
        <div className="ml-auto flex flex-wrap items-center gap-x-5 gap-y-2">
          {simulated ? <span className="source-pill" title="Unassigned deliveries use demonstration movement"><Radio className="h-3.5 w-3.5" /> Demo fleet</span> : null}
          <span className="connection-note"><Smartphone className="h-3.5 w-3.5" /> {livePhoneCount === 0 ? 'No phones connected' : `${livePhoneCount} ${livePhoneCount === 1 ? 'phone' : 'phones'} connected`}</span>
          <span className="connection-note" role="status">
            <Wifi className={`h-3.5 w-3.5 ${connectionState === 'connected' ? 'text-[var(--green)]' : 'text-[var(--amber)]'}`} />
            {connectionState === 'connected' ? 'Updates on' : connectionState === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'}
            {lastUpdatedAt && connectionState === 'connected' ? <span className="hidden sm:inline"> · {formatTime(lastUpdatedAt)}</span> : null}
          </span>
          <span className="text-xs font-semibold text-[var(--text)]" title="Deliveries that are on time or completed">{kpis.promises_on_track_pct.toFixed(0)}% on track{needsAttention ? '' : ' · all clear'}</span>
        </div>
      </div>
    </header>
  )
}
