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
  const dispatch = activeTab === 'dispatch'
  const exceptions = activeTab === 'exceptions'
  const headlineValue = dispatch ? `${kpis.promises_on_track_pct.toFixed(0)}%` : exceptions ? openExceptions : inventoryKpis?.total_skus_tracked ?? '—'
  const secondaryValue = dispatch ? kpis.on_time + kpis.at_risk + kpis.silent : exceptions ? kpis.at_risk + kpis.silent : pendingRestocks
  const workspaceTitle = dispatch ? 'Shipment tracking' : exceptions ? 'Exception resolution' : 'Inventory monitoring'
  return (
    <header className="app-header">
      <div className="header-main">
        <a href="/" className="brand-lockup" aria-label="PaperTrail home">
          <BrandMark />
          <span className="brand-wordmark">
            <span className="brand-name">ASTRA</span>
            <span className="brand-product">PaperTrail</span>
          </span>
          <span className="brand-subtitle">Supply chain control<br />Bengaluru & Karnataka</span>
        </a>
        <nav className="view-tabs" aria-label="Workspace">
          <button type="button" role="tab" aria-selected={activeTab === 'dispatch'} className="view-tab" onClick={() => onTabChange?.('dispatch')}>
            <Map className="h-4 w-4" aria-hidden="true" /> Shipment tracking
          </button>
          <button type="button" role="tab" aria-selected={activeTab === 'inventory'} className="view-tab" onClick={() => onTabChange?.('inventory')}>
            <Boxes className="h-4 w-4" aria-hidden="true" /> Stock & restocking
            {pendingRestocks > 0 ? <span className="tab-count">{pendingRestocks}</span> : null}
            {autopilotEnabled ? <span className="autopilot-note">Auto</span> : null}
          </button>
          <button type="button" role="tab" aria-selected={activeTab === 'exceptions'} className="view-tab" onClick={() => onTabChange?.('exceptions')}>
            <ClipboardCheck className="h-4 w-4" aria-hidden="true" /> Exceptions
            {openExceptions > 0 ? <span className="tab-count">{openExceptions}</span> : null}
          </button>
        </nav>
        <div className="header-actions ml-auto flex items-center gap-2">
          {onManageHubs ? <button type="button" className="secondary-button" onClick={onManageHubs}><Building2 className="h-4 w-4" aria-hidden="true" /> Warehouses</button> : null}
          {onCreateShipment ? <button type="button" className="primary-button" onClick={onCreateShipment}><PackagePlus className="h-4 w-4" aria-hidden="true" /> New delivery</button> : null}
        </div>
      </div>

      <div className={`workspace-heading ${dispatch ? 'is-dispatch' : exceptions ? 'is-exceptions' : 'is-inventory'}`}>
        <div className="heading-copy">
          <p className="heading-kicker"><span aria-hidden="true" />{dispatch ? 'Real-time shipment visibility' : exceptions ? 'Evidence, ownership, and decisions' : 'Predictive stock intelligence'}</p>
          <h1 className="display-title" aria-label={workspaceTitle}>
            <span>{dispatch ? 'SHIPMENT' : exceptions ? 'EXCEPTION' : 'INVENTORY'}</span>
            <span>{dispatch ? 'TRACKING' : exceptions ? 'RESOLUTION' : 'MONITORING'}</span>
          </h1>
        </div>
        <div className="heading-stats" aria-label="Workspace highlights">
          <div className="headline-stat"><strong>{headlineValue}{dispatch || exceptions ? '' : <small> SKUs</small>}</strong><span>{dispatch ? `${kpis.promises_on_track_pct.toFixed(0)}% on track` : exceptions ? 'Cases needing action' : 'Products in view'}</span></div>
          <div className="headline-stat"><strong>{secondaryValue}</strong><span>{dispatch ? 'Active shipments' : exceptions ? 'Delivery signals' : 'Restocks to review'}</span></div>
        </div>
      </div>

      <div className="header-summary">
        <div className="summary-item"><span className="summary-dot bg-[var(--green)]" /><span><strong>{kpis.on_time}</strong><span className="summary-label">On the way</span></span></div>
        <div className="summary-item"><span className="summary-dot bg-[var(--red)]" /><span><strong>{kpis.at_risk}</strong><span className="summary-label">May arrive late</span></span></div>
        <div className="summary-item"><span className="summary-dot bg-[var(--amber)]" /><span><strong>{kpis.silent}</strong><span className="summary-label">Without location</span></span></div>
        <div className="summary-item"><span className="summary-dot bg-[var(--ink)]" /><span><strong>{kpis.delivered}</strong><span className="summary-label">Delivered</span></span></div>
        <div className="header-connections ml-auto flex flex-wrap items-center gap-x-5 gap-y-2">
          {simulated ? <span className="source-pill" title="Unassigned deliveries use demonstration movement"><Radio className="h-3.5 w-3.5" /> Demo fleet</span> : null}
          <span className="connection-note"><Smartphone className="h-3.5 w-3.5" /> {livePhoneCount === 0 ? 'No phones connected' : `${livePhoneCount} ${livePhoneCount === 1 ? 'phone' : 'phones'} connected`}</span>
          <span className="connection-note" role="status">
            <Wifi className={`h-3.5 w-3.5 ${connectionState === 'connected' ? 'text-[var(--green)]' : 'text-[var(--red)]'}`} />
            {connectionState === 'connected' ? 'Live updates' : connectionState === 'reconnecting' ? 'Reconnecting…' : 'Connecting…'}
            {lastUpdatedAt && connectionState === 'connected' ? <span className="hidden sm:inline"> / {formatTime(lastUpdatedAt)}</span> : null}
          </span>
          {needsAttention === 0 ? <span className="all-clear">All clear</span> : null}
        </div>
      </div>
    </header>
  )
}
