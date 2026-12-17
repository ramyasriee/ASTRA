import { useEffect, useMemo, useRef, useState } from 'react'
import { ChaosPanel } from '../components/ChaosPanel'
import { HeaderKPI } from '../components/HeaderKPI'
import { LiveMap, type MapFocusRequest } from '../components/LiveMap'
import { ShipmentDrawer } from '../components/ShipmentDrawer'
import { type FilterMode, ShipmentList } from '../components/ShipmentList'
import { useLiveShipments } from '../hooks/useLiveShipments'
import {
  chaosDelay,
  chaosDuplicate,
  chaosReset,
  chaosSilence,
  updateSimulatorSpeed,
} from '../lib/api'
import { STATUS_META } from '../lib/statusMeta'
import type { ShipmentSummary } from '../lib/types'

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
    simulated,
    connectionState,
    error,
    lastUpdatedAt,
    auditTickByShipment,
    refreshFullState,
  } = useLiveShipments()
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

  const handleSilence = (id: string) =>
    void runAction(`Silenced ${id} (will turn SILENT after threshold)`, () => chaosSilence(id))

  const handleDuplicate = (id: string) =>
    void runAction(`Duplicate sent for ${id}`, () => chaosDuplicate(id))

  const handleReset = () =>
    void runAction('Demo reset', async () => {
      const res = await chaosReset()
      await refreshFullState()
      setChaosTargetId('SHP-101')
      setFocusedId(null)
      setFilter('all')
      setSearchQuery('')
      setResetViewSeq((n) => n + 1)
      return res
    })

  const handleSpeedChange = (nextSpeed: number) => {
    setSpeed(nextSpeed)
    void updateSimulatorSpeed(nextSpeed).catch(() => {
      // Ignore transient speed update errors
    })
  }

  const liveSelectedShipment = shipments.find((s) => s.id === selectedId)
  const mapSelectedId = focusedId ?? selectedId

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F6F1E7] text-[#1E1B18]">
      <HeaderKPI
        kpis={kpis}
        simulated={simulated}
        connectionState={connectionState}
        lastUpdatedAt={lastUpdatedAt}
      />

      {error && (
        <div className="border-b border-red-300 bg-red-100 px-5 py-1.5 text-xs font-semibold text-red-900">
          Backend unreachable ({error}) — auto-reconnecting...
        </div>
      )}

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
            onDuplicate={handleDuplicate}
            onReset={handleReset}
            feedback={feedback}
            busy={busy}
          />
          <div className="min-h-0 flex-1">
            <LiveMap
              shipments={filteredShipments}
              selectedId={mapSelectedId}
              focusRequest={focusRequest}
              resetViewSeq={resetViewSeq}
              onSelect={handleSelectShipment}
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

      <ShipmentDrawer
        shipmentId={selectedId}
        liveShipment={liveSelectedShipment}
        auditTick={selectedId ? (auditTickByShipment[selectedId] ?? 0) : 0}
        onClose={() => setSelectedId(null)}
      />
    </div>
  )
}
