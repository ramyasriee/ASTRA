import { useState } from 'react'
import { LiveMap } from './components/LiveMap'
import { useLiveShipments } from './hooks/useLiveShipments'

export default function App() {
  const { shipments, kpis, connectionState, error } = useLiveShipments()
  const [selectedId, setSelectedId] = useState<string | null>(null)

  return (
    <main className="flex h-screen flex-col bg-[#F6F1E7] p-4 text-[#1E1B18]">
      <header className="mb-3 flex items-center justify-between border-b border-[#D4BC8B] pb-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight">PaperTrail Control Room</h1>
          <p className="text-xs text-[#5C5248]">
            Dunder Mifflin Supply Chain — Status: {connectionState}
          </p>
        </div>
        <div className="manila-card rounded px-3 py-1.5 text-right">
          <div className="text-[11px] uppercase tracking-wider text-[#5C5248]">
            Promises On Track
          </div>
          <div className="text-lg font-extrabold">{kpis.promises_on_track_pct}%</div>
        </div>
      </header>
      {error && (
        <div className="mb-2 rounded border border-red-400 bg-red-50 px-3 py-1.5 text-xs text-red-800">
          {error}
        </div>
      )}
      <div className="min-h-0 flex-1">
        <LiveMap shipments={shipments} selectedId={selectedId} onSelect={setSelectedId} />
      </div>
    </main>
  )
}
