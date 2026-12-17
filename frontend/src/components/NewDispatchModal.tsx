import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { NewShipmentPayload } from '../lib/api'
import type { HubLocation } from '../lib/types'

interface NewDispatchModalProps {
  open: boolean
  hubs: HubLocation[]
  busy: boolean
  onClose: () => void
  onSubmit: (payload: NewShipmentPayload) => Promise<void>
}

export function NewDispatchModal({
  open,
  hubs,
  busy,
  onClose,
  onSubmit,
}: NewDispatchModalProps) {
  const [originHubId, setOriginHubId] = useState('HUB-SCR')
  const [destHubId, setDestHubId] = useState('HUB-NYC')
  const [carrier, setCarrier] = useState('Dunder Fleet Line')
  const [mode, setMode] = useState('Box Truck')
  const [priority, setPriority] = useState('High')
  const [skuSummary, setSkuSummary] = useState('20lb Multipurpose Copy Paper (250 cases)')
  const [totalUnits, setTotalUnits] = useState(250)
  const [etaHours, setEtaHours] = useState(8)
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    if (hubs.length >= 2) {
      if (!hubs.some((h) => h.id === originHubId)) setOriginHubId(hubs[0].id)
      if (!hubs.some((h) => h.id === destHubId)) setDestHubId(hubs[1].id)
    }
  }, [hubs, originHubId, destHubId])

  if (!open) return null

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (originHubId === destHubId) {
      setFormError('Origin and destination hubs must be different.')
      return
    }
    setFormError(null)
    try {
      await onSubmit({
        origin_hub_id: originHubId,
        dest_hub_id: destHubId,
        carrier,
        transport_mode: mode,
        priority,
        sku_summary: skuSummary,
        total_units: totalUnits,
        eta_hours: etaHours,
      })
      onClose()
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create dispatch')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="manila-card w-full max-w-lg rounded-lg border-2 border-[#1E1B18] p-5">
        <div className="flex items-center justify-between border-b border-[#D4BC8B] pb-3">
          <div>
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#B91C1C]">
              // CREATE PAPER DISPATCH
            </div>
            <h2 className="text-lg font-black text-[#1E1B18]">New Shipment Order</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dispatch modal"
            className="cursor-pointer rounded border border-[#C7B083] bg-[#F6F1E7] p-1.5 text-[#1E1B18] hover:bg-[#E7D8B9]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="font-mono font-bold uppercase text-[#5C5248]">Origin Hub</span>
              <select
                value={originHubId}
                onChange={(e) => setOriginHubId(e.target.value)}
                className="mt-1 w-full rounded border border-[#B99E6B] bg-[#F6F1E7] px-2.5 py-2 font-semibold"
              >
                {hubs.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.code} — {h.city}, {h.state}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="font-mono font-bold uppercase text-[#5C5248]">Destination Hub</span>
              <select
                value={destHubId}
                onChange={(e) => setDestHubId(e.target.value)}
                className="mt-1 w-full rounded border border-[#B99E6B] bg-[#F6F1E7] px-2.5 py-2 font-semibold"
              >
                {hubs.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.code} — {h.city}, {h.state}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="block">
              <span className="font-mono font-bold uppercase text-[#5C5248]">Carrier</span>
              <input
                type="text"
                required
                value={carrier}
                onChange={(e) => setCarrier(e.target.value)}
                className="mt-1 w-full rounded border border-[#B99E6B] bg-[#F6F1E7] px-2.5 py-2 font-semibold"
              />
            </label>

            <label className="block">
              <span className="font-mono font-bold uppercase text-[#5C5248]">Mode</span>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="mt-1 w-full rounded border border-[#B99E6B] bg-[#F6F1E7] px-2.5 py-2 font-semibold"
              >
                <option value="Box Truck">Box Truck</option>
                <option value="Linehaul Truck">Linehaul Truck</option>
                <option value="Climate Van">Climate Van</option>
                <option value="Intermodal Rail">Intermodal Rail</option>
              </select>
            </label>

            <label className="block">
              <span className="font-mono font-bold uppercase text-[#5C5248]">Priority</span>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="mt-1 w-full rounded border border-[#B99E6B] bg-[#F6F1E7] px-2.5 py-2 font-semibold"
              >
                <option value="Critical">Critical</option>
                <option value="High">High</option>
                <option value="Standard">Standard</option>
              </select>
            </label>
          </div>

          <label className="block">
            <span className="font-mono font-bold uppercase text-[#5C5248]">Paper SKU &amp; Manifest</span>
            <input
              type="text"
              required
              value={skuSummary}
              onChange={(e) => setSkuSummary(e.target.value)}
              className="mt-1 w-full rounded border border-[#B99E6B] bg-[#F6F1E7] px-2.5 py-2 font-semibold"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="font-mono font-bold uppercase text-[#5C5248]">Total Units</span>
              <input
                type="number"
                min={1}
                value={totalUnits}
                onChange={(e) => setTotalUnits(Math.max(1, Number(e.target.value) || 1))}
                className="mt-1 w-full rounded border border-[#B99E6B] bg-[#F6F1E7] px-2.5 py-2 font-mono font-semibold"
              />
            </label>

            <label className="block">
              <span className="font-mono font-bold uppercase text-[#5C5248]">Promised ETA (Hours)</span>
              <input
                type="number"
                min={2}
                step={0.5}
                value={etaHours}
                onChange={(e) => setEtaHours(Math.max(2, Number(e.target.value) || 2))}
                className="mt-1 w-full rounded border border-[#B99E6B] bg-[#F6F1E7] px-2.5 py-2 font-mono font-semibold"
              />
            </label>
          </div>

          {formError && (
            <div className="rounded border border-red-400 bg-red-50 px-3 py-2 font-semibold text-red-900">
              {formError}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-[#D4BC8B] pt-3">
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded border border-[#3A3128] bg-[#F6F1E7] px-3 py-1.5 font-bold text-[#1E1B18] hover:bg-[#E7D8B9]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="cursor-pointer rounded border border-[#1E1B18] bg-[#B91C1C] px-4 py-1.5 font-bold text-white hover:bg-red-800 disabled:opacity-50"
            >
              Dispatch Paper Order
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
