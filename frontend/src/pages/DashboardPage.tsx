import { useEffect, useMemo, useRef, useState } from 'react'
import { ChaosPanel } from '../components/ChaosPanel'
import { CreateShipmentDialog } from '../components/CreateShipmentDialog'
import { type ControlRoomTab, HeaderKPI } from '../components/HeaderKPI'
import { InventoryPredictorView } from '../components/InventoryPredictorView'
import { LiveMap, type MapFocusRequest } from '../components/LiveMap'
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
  triggerRestockAgent,
  updateHub,
  updateAutopilot,
  updateSimulatorSpeed,
} from '../lib/api'
import { STATUS_META } from '../lib/statusMeta'
import type { AskAgentResponse, HubCreateRequest, HubUpdateRequest, ShipmentCreateRequest, ShipmentSummary } from '../lib/types'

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
  const [selectedInventoryId, setSelectedInventoryId] = useState<string | null>(null)
  const [hubFilter, setHubFilter] = useState<string>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState<MapFocusRequest | null>(null)
  const [resetViewSeq, setResetViewSeq] = useState(0)
  const [filter, setFilter] = useState<FilterMode>('all')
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

  const filteredShipments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return shipments.filter((shipment) => {
      if (filter === 'alerts' && !STATUS_META[shipment.status].isAlert) return false
      if (filter === 'on_time' && shipment.status !== 'on_time') return false
      if (filter === 'delivered' && shipment.status !== 'delivered') return false
      if (!q) return true
      return (
        shipment.id.toLowerCase().includes(q) ||
        shipment.order_id.toLowerCase().includes(q) ||
        shipment.customer.toLowerCase().includes(q) ||
        shipment.origin.toLowerCase().includes(q) ||
        shipment.destination.toLowerCase().includes(q)
      )
    })
  }, [shipments, filter, searchQuery])

  const handleSelectShipment = (id: string) => {
    setSelectedId(id)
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

  const runAction = async (label: string, fn: () => Promise<Record<string, unknown>>) => {
    setBusy(true)
    try {
      const res = await fn()
      setFeedback(`${label}: ${JSON.stringify(res)}`)
    } catch (err) {
      setFeedback(`Error: ${err instanceof Error ? err.message : 'Action failed'}`)
    } finally {
      setBusy(false)
    }
  }

  const handleDelay = (id: string) =>
    void runAction(`Delayed ${id}`, () => chaosDelay(id))

  const handleCreateShipment = async (body: ShipmentCreateRequest) => {
    setBusy(true)
    try {
      const shipment = await createShipment(body)
      await refreshFullState()
      handleSelectShipment(shipment.id)
      setFeedback(`Created ${shipment.id}: real order and inventory-linked delivery promise`)
      return shipment
    } finally {
      setBusy(false)
    }
  }

  const handleReleasePhone = (id: string) =>
    void runAction(`Released phone ${id}; simulation resumed`, async () => {
      const shipment = await releasePhone(id)
      await refreshFullState()
      return shipment as unknown as Record<string, unknown>
    })

  const handleSilence = (id: string) =>
    void runAction(`Silenced ${id} (will turn SILENT after threshold)`, () => chaosSilence(id))

  const handleResume = (id: string) =>
    void runAction(`Resumed ${id}`, async () => {
      const res = await chaosResume(id)
      await refreshFullState()
      return res
    })

  const handleDuplicate = (id: string) =>
    void runAction(`Duplicate sent for ${id}`, () => chaosDuplicate(id))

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

  const handleCreateHub = (body: HubCreateRequest) => handleHubAction(() => createHub(body), `Created hub ${body.id}`)
  const handleUpdateHub = (hubId: string, body: HubUpdateRequest) => handleHubAction(() => updateHub(hubId, body), `Updated hub ${hubId}`)
  const handleDeleteHub = (hubId: string) => handleHubAction(() => deleteHub(hubId), `Deleted unused custom hub ${hubId}`)

  const handleReset = () => {
    if (!window.confirm('Reset all shipments, restocks, and seeded inventory? Custom hubs and their inventory/history are preserved.')) return
    void runAction('Demo reset; custom hubs preserved', async () => {
      const res = await chaosReset()
      await refreshFullState()
      setChaosTargetId('SHP-101')
      setFocusedId(null)
      setFilter('all')
      setSearchQuery('')
      setHubFilter('all')
      setSelectedInventoryId(null)
      setResetViewSeq((n) => n + 1)
      return res
    })
  }

  const handleSpeedChange = (nextSpeed: number) => {
    setSpeed(nextSpeed)
    void updateSimulatorSpeed(nextSpeed).catch(() => {
      // Ignore transient speed update errors
    })
  }

  const handleRunAgent = () =>
    void runAction('Restock agent cycle', async () => {
      const res = await triggerRestockAgent()
      setInventory(res.inventory)
      return { run_id: res.run_id, summary: res.summary }
    })

  const handleApproveRestock = (recId: string, quantity?: number, sourceId?: string) =>
    void runAction(`Dispatched ${recId}`, async () => {
      const res = await approveRestock(recId, { quantity, source_id: sourceId })
      await refreshFullState()
      return res
    })

  const handleDismissRestock = (recId: string) =>
    void runAction(`Dismissed ${recId}`, async () => {
      const res = await dismissRestock(recId)
      await refreshFullState()
      return res
    })

  const handleToggleAutopilot = (enabled: boolean, maxCost: number) =>
    void runAction(`Autopilot ${enabled ? 'enabled' : 'disabled'}`, async () => {
      const res = await updateAutopilot(enabled, maxCost)
      setInventory(res.inventory)
      if (res.auto_dispatched_count > 0) {
        await refreshFullState()
      }
      return { autopilot_enabled: res.autopilot_enabled, auto_dispatched_count: res.auto_dispatched_count }
    })

  const handleDemandSurge = (hubId: string, skuId: string) =>
    void runAction(`Demand surge toggled (${hubId}:${skuId})`, async () => {
      const res = await chaosDemandSurge(hubId, skuId)
      await refreshFullState()
      return res
    })

  const handleSupplierOutage = (supplierId: string) =>
    void runAction(`Supplier outage toggled (${supplierId})`, async () => {
      const res = await chaosSupplierOutage(supplierId)
      await refreshFullState()
      return res
    })

  const handleAskAgent = async (question: string): Promise<AskAgentResponse | null> => {
    try {
      return await askOpsAgent(question)
    } catch (err) {
      setFeedback(`Error: ${err instanceof Error ? err.message : 'Ops Agent query failed'}`)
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
    setActiveTab('inventory')
  }

  const handleOpenShipmentFromAgent = (shipmentId: string) => {
    setActiveTab('dispatch')
    handleSelectShipment(shipmentId)
  }

  const liveSelectedShipment = shipments.find((s) => s.id === selectedId)
  const linkedInventoryItem =
    liveSelectedShipment?.hub_id && liveSelectedShipment?.sku_id
      ? inventory?.items.find(
          (i) => i.hub_id === liveSelectedShipment.hub_id && i.sku_id === liveSelectedShipment.sku_id
        )
      : undefined
  const mapSelectedId = focusedId ?? selectedId
  const livePhoneCount = shipments.filter((s) => s.telemetry_source === 'phone' && s.status !== 'delivered').length

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F6F1E7] text-[#1E1B18]">
      <HeaderKPI
        kpis={kpis}
        inventoryKpis={inventory?.kpis ?? null}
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

      {error && (
        <div className="border-b border-red-300 bg-red-100 px-5 py-1.5 text-xs font-semibold text-red-900">
          Backend unreachable ({error}) — auto-reconnecting...
        </div>
      )}

      {feedback?.startsWith('Error:') && (
        <div className="border-b border-red-300 bg-red-100 px-5 py-1.5 text-xs font-semibold text-red-900">
          {feedback}
        </div>
      )}

      {activeTab === 'dispatch' ? (
        <main className="grid min-h-0 flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-12">
          <div className="flex min-h-0 flex-col gap-3 lg:col-span-8">
            <ChaosPanel
              shipments={shipments}
              targetId={chaosTargetId}
              onTargetChange={handleChaosTargetChange}
              speed={speed}
              onSpeedChange={handleSpeedChange}
              onDelay={handleDelay}
              onSilence={handleSilence}
              onResume={handleResume}
              onDuplicate={handleDuplicate}
              onDemandSurge={inventory ? handleDemandSurge : undefined}
              onSupplierOutage={inventory ? handleSupplierOutage : undefined}
              onReset={handleReset}
              feedback={feedback}
              busy={busy}
            />
            <div className="min-h-0 flex-1">
              <LiveMap
                shipments={filteredShipments}
                hubs={inventory?.hubs.filter((hub) => hub.active !== false) ?? []}
                selectedId={mapSelectedId}
                focusRequest={focusRequest}
                resetViewSeq={resetViewSeq}
                onSelect={handleSelectShipment}
                onSelectHub={handleSelectHubFromMap}
                onResetView={handleResetView}
              />
            </div>
          </div>

          <div className="min-h-0 lg:col-span-4">
            <ShipmentList
              allShipments={shipments}
              filteredShipments={filteredShipments}
              focusedId={mapSelectedId}
              filter={filter}
              searchQuery={searchQuery}
              onFilterChange={handleFilterChange}
              onSearchChange={handleSearchChange}
              onSearchSubmit={handleSearchSubmit}
              onSelect={handleSelectShipment}
            />
          </div>
        </main>
      ) : (
        <InventoryPredictorView
          inventory={inventory}
          selectedItemId={selectedInventoryId}
          onSelectItem={setSelectedInventoryId}
          hubFilter={hubFilter}
          onHubFilterChange={setHubFilter}
          busy={busy}
          onRunAgent={handleRunAgent}
          onApproveRestock={handleApproveRestock}
          onDismissRestock={handleDismissRestock}
          onToggleAutopilot={handleToggleAutopilot}
          onDemandSurge={handleDemandSurge}
          onSupplierOutage={handleSupplierOutage}
          onAskAgent={handleAskAgent}
          onOpenShipment={handleOpenShipmentFromAgent}
        />
      )}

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

      <ShipmentDrawer
        shipmentId={selectedId}
        liveShipment={liveSelectedShipment}
        linkedInventoryItem={linkedInventoryItem}
        auditTick={selectedId ? (auditTickByShipment[selectedId] ?? 0) : 0}
        onInspectHubInventory={handleInspectHubInventory}
        onReleasePhone={handleReleasePhone}
        onClose={() => setSelectedId(null)}
      />
    </div>
  )
}
