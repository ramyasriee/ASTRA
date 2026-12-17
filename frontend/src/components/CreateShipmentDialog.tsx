import { useMemo, useState } from 'react'
import { PackagePlus, X } from 'lucide-react'
import type { InventoryDashboardResponse, ShipmentCreateRequest, ShipmentSummary } from '../lib/types'

interface CreateShipmentDialogProps {
  inventory: InventoryDashboardResponse
  busy: boolean
  onClose: () => void
  onCreate: (body: ShipmentCreateRequest) => Promise<ShipmentSummary>
}

export function CreateShipmentDialog({ inventory, busy, onClose, onCreate }: CreateShipmentDialogProps) {
  const firstItem = inventory.items[0]
  const firstSupplier = inventory.suppliers[0]
  const [customer, setCustomer] = useState('RVCE Live Demo Customer')
  const [destination, setDestination] = useState('RVCE, Bengaluru')
  const [destinationLat, setDestinationLat] = useState('12.9237')
  const [destinationLng, setDestinationLng] = useState('77.4987')
  const [itemId, setItemId] = useState(firstItem?.id ?? '')
  const [supplierId, setSupplierId] = useState(firstSupplier?.supplier_id ?? '')
  const [quantity, setQuantity] = useState('25')
  const [promisedMinutes, setPromisedMinutes] = useState('120')
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<ShipmentSummary | null>(null)

  const item = useMemo(() => inventory.items.find((i) => i.id === itemId), [inventory.items, itemId])
  const driverUrl = created ? `${window.location.origin}/driver/${encodeURIComponent(created.id)}` : null

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!item) return setError('Choose a stocked hub and SKU.')
    try {
      const shipment = await onCreate({
        customer: customer.trim(),
        destination: destination.trim(),
        destination_lat: Number(destinationLat),
        destination_lng: Number(destinationLng),
        hub_id: item.hub_id,
        sku_id: item.sku_id,
        supplier_id: supplierId || undefined,
        quantity: Number(quantity),
        promised_in_minutes: Number(promisedMinutes),
      })
      setCreated(shipment)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Shipment creation failed')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E1B18]/60 p-4" role="dialog" aria-modal="true" aria-labelledby="create-shipment-title">
      <div className="max-h-[95vh] w-full max-w-lg overflow-y-auto rounded-lg border-2 border-[#3A3128] bg-[#F6F1E7] shadow-2xl">
        <div className="flex items-center justify-between border-b-2 border-[#D4BC8B] bg-[#EFE5D1] px-4 py-3">
          <div className="flex items-center gap-2"><PackagePlus className="h-5 w-5" /><h2 id="create-shipment-title" className="font-black">CREATE REAL SHIPMENT</h2></div>
          <button type="button" onClick={onClose} aria-label="Close create shipment" className="cursor-pointer rounded border border-[#B99E6B] p-1"><X className="h-4 w-4" /></button>
        </div>

        {created && driverUrl ? (
          <div className="space-y-4 p-5">
            <div className="rounded border-2 border-emerald-800 bg-emerald-100 p-4">
              <div className="font-mono text-lg font-black text-emerald-950">{created.id} created</div>
              <p className="mt-1 text-sm text-emerald-950">{created.customer} · {created.quantity} × {created.product}</p>
            </div>
            <div>
              <h3 className="font-mono text-xs font-black uppercase">Open this link on the driver's phone</h3>
              <a href={driverUrl} target="_blank" rel="noreferrer" className="mt-2 block break-all rounded border border-cyan-800 bg-cyan-100 p-3 font-mono text-sm font-bold text-cyan-950 underline">{driverUrl}</a>
              <button type="button" onClick={() => void navigator.clipboard?.writeText(driverUrl)} className="mt-2 cursor-pointer rounded border border-[#3A3128] bg-[#EFE5D1] px-3 py-2 text-xs font-bold">Copy Driver Link</button>
            </div>
            <p className="text-xs leading-relaxed text-[#5C5248]">The phone must allow location and keep the page open. Its GPS will become this shipment's only telemetry source.</p>
            <button type="button" onClick={onClose} className="w-full cursor-pointer rounded bg-[#1E1B18] px-4 py-2 font-bold text-[#F6F1E7]">Open Live Control Room</button>
          </div>
        ) : (
          <form onSubmit={(e) => void submit(e)} className="space-y-3 p-5">
            <div className="grid grid-cols-2 gap-3">
              <label className="col-span-2 text-xs font-bold">Customer<input required minLength={2} maxLength={120} value={customer} onChange={(e) => setCustomer(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2" /></label>
              <label className="col-span-2 text-xs font-bold">Destination name<input required minLength={2} maxLength={120} value={destination} onChange={(e) => setDestination(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2" /></label>
              <label className="text-xs font-bold">Destination latitude<input required type="number" step="any" min={-90} max={90} value={destinationLat} onChange={(e) => setDestinationLat(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2 font-mono" /></label>
              <label className="text-xs font-bold">Destination longitude<input required type="number" step="any" min={-180} max={180} value={destinationLng} onChange={(e) => setDestinationLng(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2 font-mono" /></label>
              <label className="col-span-2 text-xs font-bold">Destination hub &amp; SKU<select required value={itemId} onChange={(e) => setItemId(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2">
                {inventory.items.map((i) => <option key={i.id} value={i.id}>{i.hub_name} · {i.sku_name}</option>)}
              </select></label>
              <label className="col-span-2 text-xs font-bold">Origin supplier<select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2">
                {inventory.suppliers.map((s) => <option key={s.supplier_id} value={s.supplier_id}>{s.name} · {s.location}</option>)}
              </select></label>
              <label className="text-xs font-bold">Quantity<input required type="number" min={1} max={50000} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2" /></label>
              <label className="text-xs font-bold">Promise in minutes<input required type="number" min={10} max={10080} value={promisedMinutes} onChange={(e) => setPromisedMinutes(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2" /></label>
            </div>
            <p className="text-xs text-[#5C5248]">This creates an order, delivery promise, shipment, and inventory link. Phone delivery credits the selected destination hub's stock once.</p>
            {error && <div role="alert" className="rounded border border-red-700 bg-red-100 p-2 text-xs font-semibold text-red-900">{error}</div>}
            <button type="submit" disabled={busy || !item} className="w-full cursor-pointer rounded border-2 border-[#1E1B18] bg-[#1E1B18] px-4 py-2.5 font-bold text-[#F6F1E7] disabled:opacity-50">{busy ? 'Creating…' : 'Create Shipment & Get Driver Link'}</button>
          </form>
        )}
      </div>
    </div>
  )
}
