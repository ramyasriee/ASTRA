import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { CheckCircle2, TriangleAlert, X } from 'lucide-react'
import { ChaosPanel } from '../components/ChaosPanel'
import { CreateShipmentDialog } from '../components/CreateShipmentDialog'
import { type ControlRoomTab, HeaderKPI } from '../components/HeaderKPI'
const InventoryPredictorView = lazy(() => import('../components/InventoryPredictorView').then((module) => ({ default: module.InventoryPredictorView })))
const ExceptionCenter = lazy(() => import('../components/ExceptionCenter').then((module) => ({ default: module.ExceptionCenter })))
import type { MapFocusRequest } from '../components/LiveMap'
const LiveMap = lazy(() => import('../components/LiveMap'))
import { ManageHubsDialog } from '../components/ManageHubsDialog'
import { ShipmentDrawer } from '../components/ShipmentDrawer'
import { type FilterMode, ShipmentList } from '../components/ShipmentList'
import { useLiveShipments } from '../hooks/useLiveShipments'
import {
  approveRestock,
  askOpsAgent,
  chaosDelay,
  chaosDemandSurge,
  chaosDuplicate,
  chaosReset,
  chaosResume,
  chaosSilence,
  chaosSupplierOutage,
  createHub,
  createShipment,
  deleteHub,
  dismissRestock,
  releasePhone,
  RequestTimeoutError,
  triggerRestockAgent,
  updateHub,
  updateAutopilot,
  updateSimulatorSpeed,
} from '../lib/api'
import { STATUS_META } from '../lib/statusMeta'
import type { AskAgentResponse, ExceptionListResponse, HubCreateRequest, HubUpdateRequest, ShipmentCreateRequest, ShipmentSummary } from '../lib/types'

function findExactOrUniqueMatch(shipments: ShipmentSummary[], query: string): ShipmentSummary | null {
  const q = query.trim().toLowerCase()
  if (!q) return null

  const exactId = shipments.find(
    (s) => s.id.toLowerCase() === q || s.id.toLowerCase() === `shp-${q}`
  )
  if (exactId) return exactId

  const exactOrder = shipments.find((s) => s.order_id.toLowerCase() === q)
  if (exactOrder) return exactOrder

  const matches = shipments.filter(
    (s) =>
      s.id.toLowerCase().includes(q) ||
      s.order_id.toLowerCase().includes(q) ||
      s.customer.toLowerCase().includes(q)
  )
  return matches.length === 1 ? matches[0] : null
}

export function DashboardPage() {
  const {
    shipments,
    kpis,
    addShipment,
    updateShipment,
    inventory,
    setInventory,
    simulated,
    connectionState,
    error,
    lastUpdatedAt,
    auditTickByShipment,
    refreshFullState,
  } = useLiveShipments()
  const [activeTab, setActiveTab] = useState<ControlRoomTab>('dispatch')
  const [exceptionCount, setExceptionCount] = useState(0)
  const [selectedInventoryId, setSelectedInventoryId] = useState<string | null>(null)
  const [hubFilter, setHubFilter] = useState<string>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState<MapFocusRequest | null>(null)
  const [resetViewSeq, setResetViewSeq] = useState(0)
  const [filter, setFilter] = useState<FilterMode>('all')
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [chaosTargetId, setChaosTargetId] = useState<string>('SHP-101')
  const [speed, setSpeed] = useState<number>(1.0)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [showCreateShipment, setShowCreateShipment] = useState(false)
  const [showManageHubs, setShowManageHubs] = useState(false)
  const focusSeqRef = useRef(0)

  const focusMapOnShipment = (id: string) => {
    focusSeqRef.current += 1
    setFocusedId(id)
    setChaosTargetId(id)
    setFocusRequest({ id, seq: focusSeqRef.current })
  }

  // Keep Chaos target valid when shipments load or reset
  useEffect(() => {
    if (shipments.length === 0) return
    if (!shipments.some((s) => s.id === chaosTargetId)) {
      const firstActive = shipments.find((s) => s.status !== 'delivered') ?? shipments[0]
      setChaosTargetId(firstActive.id)
    }
  }, [shipments, chaosTargetId])

  const deliveryHistoryKey = shipments
    .filter((shipment) => shipment.status === 'delivered')
    .map((shipment) => `${shipment.id}:${shipment.last_event_at ?? ''}`)
    .join('|')
  const query = searchQuery.trim().toLowerCase()
  const filteredShipments = shipments.filter((shipment) => {
    if (filter === 'alerts' && !STATUS_META[shipment.status].isAlert) return false
    if (filter === 'on_time' && shipment.status !== 'on_time') return false
    if (filter === 'delivered' && shipment.status !== 'delivered') return false
    if (!query) return true
    return shipment.id.toLowerCase().includes(query) || shipment.order_id.toLowerCase().includes(query) || shipment.customer.toLowerCase().includes(query) || shipment.origin.toLowerCase().includes(query) || shipment.destination.toLowerCase().includes(query)
  })

  const handleSelectShipment = (id: string) => {
    setSelectedId(id)
    setDetailsOpen(true)
    focusMapOnShipment(id)
  }

  const handleChaosTargetChange = (id: string) => {
    focusMapOnShipment(id)
  }

  const handleSearchChange = (nextQuery: string) => {
    setSearchQuery(nextQuery)
    if (!nextQuery.trim()) {
      setFocusedId(null)
      setResetViewSeq((n) => n + 1)
      return
    }
    const match = findExactOrUniqueMatch(shipments, nextQuery)
    if (match) {
      // If user searched a specific shipment hidden by a status filter, switch filter to 'all'
      if (
        (filter === 'alerts' && !STATUS_META[match.status].isAlert) ||
        (filter === 'on_time' && match.status !== 'on_time') ||
        (filter === 'delivered' && match.status !== 'delivered')
      ) {
        setFilter('all')
      }
      focusMapOnShipment(match.id)
    }
  }

  const handleSearchSubmit = () => {
    const match =
      findExactOrUniqueMatch(shipments, searchQuery) ?? filteredShipments[0] ?? null
    if (match) {
      if (filter !== 'all' && !filteredShipments.some((s) => s.id === match.id)) {
        setFilter('all')
      }
      focusMapOnShipment(match.id)
    }
  }

  const handleFilterChange = (nextFilter: FilterMode) => {
    setFilter(nextFilter)
    if (focusedId) {
      const stillVisible = shipments.find((s) => {
        if (s.id !== focusedId) return false
        if (nextFilter === 'alerts') return STATUS_META[s.status].isAlert
        if (nextFilter === 'on_time') return s.status === 'on_time'
        if (nextFilter === 'delivered') return s.status === 'delivered'
        return true
      })
      if (!stillVisible) {
        setFocusedId(null)
      }
    }
  }

  const handleResetView = () => {
    setFocusedId(null)
    setResetViewSeq((n) => n + 1)
  }

  const runAction = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
      setFeedback(label)
    } catch (error) {
      setFeedback(error instanceof RequestTimeoutError ? error.message : 'That action didn’t complete. Check the connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const customerFor = (id: string) => shipments.find((shipment) => shipment.id === id)?.customer ?? 'The delivery'
  const handleDelay = (id: string) =>
    void runAction(`Delay added for ${customerFor(id)}.`, () => chaosDelay(id))

  const handleCreateShipment = async (body: ShipmentCreateRequest) => {
    setBusy(true)
    try {
      const shipment = await createShipment(body)
      addShipment(shipment)
      handleSelectShipment(shipment.id)
      setFeedback(`Delivery created for ${shipment.customer}.`)
      // The order is already saved. Reconcile the rest of the fleet in the
      // background instead of holding the success dialog behind another refresh.
      void refreshFullState()
      return shipment
    } finally {
      setBusy(false)
    }
  }

  const handleReleasePhone = (id: string) =>
    void runAction('Phone disconnected. Demo movement has resumed.', async () => {
      const released = await releasePhone(id)
      updateShipment(released)
    })

  const handleSilence = (id: string) =>
    void runAction(`Location updates paused for ${customerFor(id)}.`, () => chaosSilence(id))

  const handleResume = (id: string) =>
    void runAction(`Movement resumed for ${customerFor(id)}.`, async () => {
      await chaosResume(id)
      await refreshFullState()
    })

  const handleDuplicate = (id: string) =>
    void runAction('Duplicate protection checked. The delivery was only counted once.', () => chaosDuplicate(id))

  const handleHubAction = async (action: () => Promise<unknown>, label: string) => {
    setBusy(true)
    try {
      await action()
      await refreshFullState()
      setFeedback(label)
    } finally {
      setBusy(false)
    }
  }

  const handleCreateHub = (body: HubCreateRequest) => handleHubAction(() => createHub(body), `${body.name} was added.`)
  const handleUpdateHub = (hubId: string, body: HubUpdateRequest) => handleHubAction(() => updateHub(hubId, body), 'Warehouse changes saved.')
  const handleDeleteHub = (hubId: string) => handleHubAction(() => deleteHub(hubId), 'Warehouse removed.')

  const handleReset = () => {
    if (!window.confirm('Reset the demo deliveries, restocks, and starting stock? Your added warehouses and their history will be kept.')) return
    void runAction('Demo reset. Your added warehouses were kept.', async () => {
      await chaosReset()
      setExceptionCount(0)
      await refreshFullState()
      setChaosTargetId('SHP-101')
      setFocusedId(null)
      setFilter('all')
      setSearchQuery('')
      setHubFilter('all')
      setSelectedInventoryId(null)
      setResetViewSeq((n) => n + 1)
    })
  }

  const handleSpeedChange = (nextSpeed: number) => {
    setSpeed(nextSpeed)
    void updateSimulatorSpeed(nextSpeed).catch(() => {
      // Ignore transient speed update errors
    })
  }

  const handleRunAgent = () =>
    void runAction('Stock check complete. Suggestions are ready to review.', async () => {
      const res = await triggerRestockAgent()
      setInventory(res.inventory)
    })

  const handleApproveRestock = (recId: string, quantity?: number, sourceId?: string) =>
    void runAction('Restock approved. The delivery is on its way.', async () => {
      await approveRestock(recId, { quantity, source_id: sourceId })
      await refreshFullState()
    })

  const handleDismissRestock = (recId: string) =>
    void runAction('Restock marked as not needed.', async () => {
      await dismissRestock(recId)
      await refreshFullState()
    })

  const handleToggleAutopilot = (enabled: boolean, maxCost: number) =>
    void runAction(`Automatic restocking ${enabled ? 'turned on' : 'turned off'}.`, async () => {
      const res = await updateAutopilot(enabled, maxCost)
      setInventory(res.inventory)
      if (res.auto_dispatched_count > 0) await refreshFullState()
    })

  const handleDemandSurge = (hubId: string, skuId: string) =>
    void runAction('Demand updated. Stock forecasts will refresh.', async () => {
      await chaosDemandSurge(hubId, skuId)
      await refreshFullState()
    })

  const handleSupplierOutage = (supplierId: string) =>
    void runAction('Supplier availability updated.', async () => {
      await chaosSupplierOutage(supplierId)
      await refreshFullState()
    })

  const handleAskAgent = async (question: string): Promise<AskAgentResponse | null> => {
    try {
      return await askOpsAgent(question)
    } catch {
      setFeedback('Your stock question couldn’t be answered. Please try again.')
      return null
    }
  }

  const handleSelectHubFromMap = (hubId: string) => {
    setHubFilter(hubId)
    const hubTopItem = inventory?.items.find((i) => i.hub_id === hubId)
    if (hubTopItem) {
      setSelectedInventoryId(hubTopItem.id)
    }
    setActiveTab('inventory')
  }

  const handleInspectHubInventory = (hubId: string, itemId: string) => {
    setHubFilter(hubId)
    setSelectedInventoryId(itemId)
    setSelectedId(null)
    setDetailsOpen(false)
    setActiveTab('inventory')
  }

  const handleOpenShipmentFromAgent = (shipmentId: string) => {
    setActiveTab('dispatch')
    handleSelectShipment(shipmentId)
  }

  const handleExceptionSummary = (summary: ExceptionListResponse['summary']) => {
    setExceptionCount(summary.open + summary.in_progress)
  }

  const wideScreen = useMediaQuery('(min-width: 1280px)')
  const detailId = detailsOpen ? selectedId : null
  const visibleDetailId = detailId
  const liveSelectedShipment = shipments.find((shipment) => shipment.id === visibleDetailId)
  const linkedInventoryItem = liveSelectedShipment?.hub_id && liveSelectedShipment.sku_id
    ? inventory?.items.find((item) => item.hub_id === liveSelectedShipment.hub_id && item.sku_id === liveSelectedShipment.sku_id)
    : undefined
  const mapSelectedId = selectedId ?? focusedId
  const desktopDetailsOpen = wideScreen && detailId !== null && liveSelectedShipment !== undefined
  const livePhoneCount = shipments.filter((shipment) => shipment.telemetry_source === 'phone' && shipment.status !== 'delivered').length
  const closeDetails = () => { setSelectedId(null); setDetailsOpen(false); setFocusedId(null) }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--canvas)] text-[var(--text)] lg:h-screen lg:overflow-hidden">
      <HeaderKPI
        kpis={kpis}
        inventoryKpis={inventory?.kpis ?? null}
        openExceptions={exceptionCount}
        autopilotEnabled={inventory?.autopilot.autopilot_enabled ?? false}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        simulated={simulated}
        connectionState={connectionState}
        lastUpdatedAt={lastUpdatedAt}
        livePhoneCount={livePhoneCount}
        onCreateShipment={inventory ? () => setShowCreateShipment(true) : undefined}
        onManageHubs={inventory ? () => setShowManageHubs(true) : undefined}
      />

      {error ? <div className="mx-6 mb-3" role="alert"><div className="inline-alert"><TriangleAlert className="h-4 w-4 shrink-0" />We can’t reach the delivery service. We’ll keep trying to reconnect.</div></div> : null}
      <div key={activeTab} className="workspace-view flex min-h-0 flex-1 flex-col">
      {activeTab === 'dispatch' ? <main className="min-h-0 flex-1 lg:flex lg:flex-col lg:overflow-y-auto">
        <ChaosPanel shipments={shipments} targetId={chaosTargetId} onTargetChange={handleChaosTargetChange} speed={speed} onSpeedChange={handleSpeedChange} onDelay={handleDelay} onSilence={handleSilence} onResume={handleResume} onDuplicate={handleDuplicate} onDemandSurge={inventory ? handleDemandSurge : undefined} onSupplierOutage={inventory ? handleSupplierOutage : undefined} onReset={handleReset} busy={busy} />
        <div className={`dashboard-grid flex-1${desktopDetailsOpen ? ' has-details' : ''}`}>
          <ShipmentList allShipments={shipments} filteredShipments={filteredShipments} focusedId={mapSelectedId} filter={filter} searchQuery={searchQuery} onFilterChange={handleFilterChange} onSearchChange={handleSearchChange} onSearchSubmit={handleSearchSubmit} onSelect={handleSelectShipment} />
          <div className="map-column">
            <Suspense fallback={<div className="map-shell flex flex-1 items-center justify-center text-sm text-[var(--muted)]">Loading the delivery map…</div>}>
              <LiveMap shipments={filteredShipments} hubs={inventory?.hubs.filter((hub) => hub.active !== false) ?? []} selectedId={mapSelectedId} focusRequest={focusRequest} resetViewSeq={resetViewSeq} onSelect={handleSelectShipment} onSelectHub={handleSelectHubFromMap} onResetView={handleResetView} />
            </Suspense>
          </div>
          {detailId ? <div className="shipment-detail-backdrop" onClick={closeDetails} aria-hidden="true" /> : null}
          <div className="shipment-detail-slot">
            <ShipmentDrawer shipmentId={visibleDetailId} liveShipment={liveSelectedShipment} linkedInventoryItem={linkedInventoryItem} auditTick={detailId ? (auditTickByShipment[detailId] ?? 0) : 0} onInspectHubInventory={handleInspectHubInventory} onReleasePhone={handleReleasePhone} onClose={closeDetails} />
          </div>
        </div>
      </main> : <Suspense fallback={<div className="flex flex-1 items-center justify-center p-12 text-sm text-[var(--muted)]">Loading workspace…</div>}>
        {activeTab === 'inventory' ? <InventoryPredictorView inventory={inventory} selectedItemId={selectedInventoryId} onSelectItem={setSelectedInventoryId} hubFilter={hubFilter} onHubFilterChange={setHubFilter} busy={busy} onRunAgent={handleRunAgent} onApproveRestock={handleApproveRestock} onDismissRestock={handleDismissRestock} onToggleAutopilot={handleToggleAutopilot} onDemandSurge={handleDemandSurge} onSupplierOutage={handleSupplierOutage} deliveryHistoryKey={deliveryHistoryKey} onAskAgent={handleAskAgent} onOpenShipment={handleOpenShipmentFromAgent} /> : <ExceptionCenter onChanged={handleExceptionSummary} onOpenShipment={handleOpenShipmentFromAgent} onOpenInventory={handleInspectHubInventory} />}
      </Suspense>}
      </div>

      {showCreateShipment && inventory && (
        <CreateShipmentDialog
          inventory={{ ...inventory, items: inventory.items.filter((item) => inventory.hubs.find((hub) => hub.id === item.hub_id)?.active !== false) }}
          busy={busy}
          onClose={() => setShowCreateShipment(false)}
          onCreate={handleCreateShipment}
        />
      )}

      {showManageHubs && inventory && (
        <ManageHubsDialog
          inventory={inventory}
          busy={busy}
          onClose={() => setShowManageHubs(false)}
          onCreate={handleCreateHub}
          onUpdate={handleUpdateHub}
          onDelete={handleDeleteHub}
        />
      )}

      {feedback ? <div className="action-feedback" role="status"><CheckCircle2 className="h-4 w-4 shrink-0" /><span>{feedback}</span><button type="button" aria-label="Dismiss message" className="ml-auto text-[var(--muted)]" onClick={() => setFeedback(null)}><X className="h-4 w-4" /></button></div> : null}
    </div>
  )
}
