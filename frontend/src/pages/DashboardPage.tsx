import { useEffect, useState } from 'react'
import { ChaosPanel } from '../components/ChaosPanel'
import { HeaderKPI } from '../components/HeaderKPI'
import { LiveMap } from '../components/LiveMap'
import { ShipmentDrawer } from '../components/ShipmentDrawer'
import { ShipmentList } from '../components/ShipmentList'
import { useLiveShipments } from '../hooks/useLiveShipments'
import {
  chaosDelay,
  chaosDuplicate,
  chaosReset,
  chaosSilence,
  updateSimulatorSpeed,
} from '../lib/api'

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
  const [chaosTargetId, setChaosTargetId] = useState<string>('SHP-101')
  const [speed, setSpeed] = useState<number>(1.0)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Keep Chaos target valid when shipments load or reset
  useEffect(() => {
    if (shipments.length === 0) return
    if (!shipments.some((s) => s.id === chaosTargetId)) {
      const firstActive = shipments.find((s) => s.status !== 'delivered') ?? shipments[0]
      setChaosTargetId(firstActive.id)
    }
  }, [shipments, chaosTargetId])

  const handleSelectShipment = (id: string) => {
    setSelectedId(id)
    setChaosTargetId(id)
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
      return res
    })

  const handleSpeedChange = (nextSpeed: number) => {
    setSpeed(nextSpeed)
    void updateSimulatorSpeed(nextSpeed).catch(() => {
      // Ignore transient speed update errors
    })
  }

  const liveSelectedShipment = shipments.find((s) => s.id === selectedId)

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
            onTargetChange={setChaosTargetId}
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
              shipments={shipments}
              selectedId={selectedId}
              onSelect={handleSelectShipment}
            />
          </div>
        </div>

        <div className="min-h-0 lg:col-span-4">
          <ShipmentList
            shipments={shipments}
            selectedId={selectedId}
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
