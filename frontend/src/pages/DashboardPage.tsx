import { useEffect, useMemo, useRef, useState } from 'react'
import { ChaosPanel } from '../components/ChaosPanel'
import { HeaderKPI } from '../components/HeaderKPI'
import { LiveMap, type MapFocusRequest } from '../components/LiveMap'
import { NewDispatchModal } from '../components/NewDispatchModal'
import { ShipmentDrawer } from '../components/ShipmentDrawer'
import { type FilterMode, ShipmentList } from '../components/ShipmentList'
import { useLiveShipments } from '../hooks/useLiveShipments'
import {
  createShipment,
  mutateShipment,
  type NewShipmentPayload,
  pulseTelemetry,
  resetDemo,
  simulateDisruption,
} from '../lib/api'
import { STATUS_META } from '../lib/statusMeta'
import type { ShipmentSummary } from '../lib/types'

function findExactOrUniqueMatch(
  shipments: ShipmentSummary[],
  query: string
): ShipmentSummary | null {
  const q = query.trim().toLowerCase()
  if (!q) return null

  const exactId = shipments.find(
    (s) => s.id.toLowerCase() === q || s.id.toLowerCase() === `dm-${q}`
  )
  if (exactId) return exactId

  const exactTracking = shipments.find((s) => s.tracking_code.toLowerCase() === q)
  if (exactTracking) return exactTracking

  const matches = shipments.filter(
    (s) =>
      s.id.toLowerCase().includes(q) ||
      s.tracking_code.toLowerCase().includes(q) ||
      s.carrier.toLowerCase().includes(q)
  )
  return matches.length === 1 ? matches[0] : null
}

export function DashboardPage() {
  const [autoPulse, setAutoPulse] = useState(true)
  const [speed, setSpeed] = useState(1.0)

  const {
    hubs,
    shipments,
    events,
    kpis,
    connectionState,
    error,
    lastUpdatedAt,
    refreshFullState,
  } = useLiveShipments(autoPulse, speed)

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState<MapFocusRequest | null>(null)
  const [resetViewSeq, setResetViewSeq] = useState(0)
  const [filter, setFilter] = useState<FilterMode>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [chaosTargetId, setChaosTargetId] = useState<string>('DM-4011')
  const [feedback, setFeedback] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dispatchOpen, setDispatchOpen] = useState(false)
  const focusSeqRef = useRef(0)

  const focusMapOnShipment = (id: string) => {
    focusSeqRef.current += 1
    setFocusedId(id)
    setChaosTargetId(id)
    setFocusRequest({ id, seq: focusSeqRef.current })
  }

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
        shipment.tracking_code.toLowerCase().includes(q) ||
        shipment.carrier.toLowerCase().includes(q) ||
        shipment.origin.toLowerCase().includes(q) ||
        shipment.destination.toLowerCase().includes(q) ||
        shipment.sku_summary.toLowerCase().includes(q)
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
      await refreshFullState()
      setFeedback(`${label}: ${JSON.stringify(res)}`)
    } catch (err) {
      setFeedback(`Error: ${err instanceof Error ? err.message : 'Action failed'}`)
    } finally {
      setBusy(false)
    }
  }

  const handleDelay = (id: string) =>
    void runAction(`Delayed ${id}`, () =>
      mutateShipment(id, {
        action: 'delay',
        delay_hours: 4.5,
        delay_reason: 'Corridor weather / truck bottleneck',
      })
    )

  const handleAdvance = (id: string) =>
    void runAction(`Advanced ${id}`, () => mutateShipment(id, { action: 'advance' }))

  const handleMitigate = (id: string) =>
    void runAction(`Mitigated ${id}`, () => mutateShipment(id, { action: 'mitigate' }))

  const handleAdvanceOrMitigate = (shipment: ShipmentSummary) => {
    if (shipment.is_delayed) {
      handleMitigate(shipment.id)
    } else {
      handleAdvance(shipment.id)
    }
  }

  const handlePulse = () =>
    void runAction('Live GPS pulse', () => pulseTelemetry())

  const handleDisruption = () =>
    void runAction('Corridor disruption', () => simulateDisruption())

  const handleReset = () =>
    void runAction('Demo reset', async () => {
      const res = await resetDemo()
      setChaosTargetId('DM-4011')
      setSelectedId(null)
      setFocusedId(null)
      setFilter('all')
      setSearchQuery('')
      setResetViewSeq((n) => n + 1)
      return res
    })

  const handleCreateShipment = async (payload: NewShipmentPayload) => {
    await runAction('Dispatched new shipment', async () => {
      const res = await createShipment(payload)
      if (typeof res.id === 'string') {
        focusMapOnShipment(res.id)
      }
      return res
    })
  }

  const liveSelectedShipment = shipments.find((s) => s.id === selectedId) ?? null
  const mapSelectedId = focusedId ?? selectedId

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F6F1E7] text-[#1E1B18]">
      <HeaderKPI
        kpis={kpis}
        connectionState={connectionState}
        lastUpdatedAt={lastUpdatedAt}
        onNewDispatch={() => setDispatchOpen(true)}
      />

      {error && (
        <div className="border-b border-red-300 bg-red-100 px-5 py-1.5 text-xs font-semibold text-red-900">
          Backend unreachable ({error}) — SSE reconnecting...
        </div>
      )}

      <main className="grid min-h-0 flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-12">
        <div className="flex min-h-0 flex-col gap-3 lg:col-span-8">
          <ChaosPanel
            shipments={shipments}
            targetId={chaosTargetId}
            onTargetChange={handleChaosTargetChange}
            autoPulse={autoPulse}
            onToggleAutoPulse={() => setAutoPulse((prev) => !prev)}
            speed={speed}
            onSpeedChange={setSpeed}
            onPulse={handlePulse}
            onDelay={handleDelay}
            onAdvanceOrMitigate={handleAdvanceOrMitigate}
            onDisruption={handleDisruption}
            onReset={handleReset}
            feedback={feedback}
            busy={busy}
          />
          <div className="min-h-0 flex-1">
            <LiveMap
              hubs={hubs}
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
        shipment={liveSelectedShipment}
        events={events}
        busy={busy}
        onClose={() => setSelectedId(null)}
        onDelay={handleDelay}
        onAdvance={handleAdvance}
        onMitigate={handleMitigate}
      />

      <NewDispatchModal
        open={dispatchOpen}
        hubs={hubs}
        busy={busy}
        onClose={() => setDispatchOpen(false)}
        onSubmit={handleCreateShipment}
      />
    </div>
  )
}
