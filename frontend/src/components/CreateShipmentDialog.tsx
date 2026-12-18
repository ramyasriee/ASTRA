import { useMemo, useState } from 'react'
import { Check, Copy, ExternalLink, PackagePlus, X } from 'lucide-react'
import type { InventoryDashboardResponse, ShipmentCreateRequest, ShipmentSummary } from '../lib/types'

interface CreateShipmentDialogProps {
  inventory: InventoryDashboardResponse
  busy: boolean
  onClose: () => void
  onCreate: (body: ShipmentCreateRequest) => Promise<ShipmentSummary>
}

export function CreateShipmentDialog({ inventory, busy, onClose, onCreate }: CreateShipmentDialogProps) {
  const [customer, setCustomer] = useState('RVCE Live Demo Customer')
  const [destination, setDestination] = useState('RVCE, Bengaluru')
  const [destinationLat, setDestinationLat] = useState('12.9237')
  const [destinationLng, setDestinationLng] = useState('77.4987')
  const [itemId, setItemId] = useState(inventory.items[0]?.id ?? '')
  const [supplierId, setSupplierId] = useState(inventory.suppliers[0]?.supplier_id ?? '')
  const [quantity, setQuantity] = useState('25')
  const [promisedMinutes, setPromisedMinutes] = useState('120')
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<ShipmentSummary | null>(null)
  const [copied, setCopied] = useState(false)
  const item = useMemo(() => inventory.items.find((inventoryItem) => inventoryItem.id === itemId), [inventory.items, itemId])
  const driverUrl = created ? `${window.location.origin}/driver/${encodeURIComponent(created.id)}` : null
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    if (!item) { setError('Choose a warehouse and product for this delivery.'); return }
    try {
      const shipment = await onCreate({ customer: customer.trim(), destination: destination.trim(), destination_lat: Number(destinationLat), destination_lng: Number(destinationLng), hub_id: item.hub_id, sku_id: item.sku_id, supplier_id: supplierId || undefined, quantity: Number(quantity), promised_in_minutes: Number(promisedMinutes) })
      setCreated(shipment)
    } catch { setError('The delivery could not be created. Check the details and try again.') }
  }
  const copyLink = async () => {
    if (!driverUrl) return
    try { await navigator.clipboard.writeText(driverUrl); setCopied(true) } catch { window.open(driverUrl, '_blank', 'noopener,noreferrer') }
  }
  return (
    <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby="create-shipment-title">
      <div className="dialog-card max-w-xl">
        <div className="dialog-header"><div><h2 id="create-shipment-title" className="section-title">{created ? 'Delivery is ready' : 'New delivery'}</h2><p className="section-description">{created ? 'Share the delivery page with the driver.' : 'Add an order, destination, and arrival promise.'}</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close create shipment"><X className="h-4 w-4" /></button></div>
        {created && driverUrl ? <div className="dialog-body">
          <div className="border border-[var(--green)] bg-[var(--green-soft)] p-5"><div className="flex items-center gap-2 text-[var(--green)]"><Check className="h-5 w-5" /><h3 className="font-semibold">{created.customer}</h3></div><p className="mt-2 text-sm text-[var(--green)]">{created.quantity} × {created.product}<br />{created.destination}</p></div>
          <h3 className="mt-6 text-sm font-semibold">Connect the driver’s phone</h3><p className="section-description">The driver can open this page and allow location access. Their phone will provide the delivery’s real location.</p>
          <div className="mt-4 flex flex-wrap gap-2"><a href={driverUrl} target="_blank" rel="noreferrer" className="primary-button">Open driver page <ExternalLink className="h-4 w-4" /></a><button type="button" className="secondary-button" onClick={() => void copyLink()}><Copy className="h-4 w-4" />{copied ? 'Link copied' : 'Copy driver link'}</button></div>
          <p className="mt-4 text-xs leading-relaxed text-[var(--muted)]">Keep the page open and the phone screen on. Delivery updates the destination stock once.</p>
          <button type="button" className="primary-button mt-6 w-full" onClick={onClose}>View delivery</button>
        </div> : <form className="dialog-body" onSubmit={(event) => void submit(event)}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="field-label sm:col-span-2">Customer<input className="text-field" required minLength={2} maxLength={120} value={customer} onChange={(event) => setCustomer(event.target.value)} /></label>
            <label className="field-label sm:col-span-2">Delivery destination<input className="text-field" required minLength={2} maxLength={120} value={destination} onChange={(event) => setDestination(event.target.value)} /></label>
            <label className="field-label">Destination latitude<input className="text-field" required type="number" step="any" min={-90} max={90} value={destinationLat} onChange={(event) => setDestinationLat(event.target.value)} /></label>
            <label className="field-label">Destination longitude<input className="text-field" required type="number" step="any" min={-180} max={180} value={destinationLng} onChange={(event) => setDestinationLng(event.target.value)} /></label>
            <label className="field-label sm:col-span-2">Warehouse and product<select className="select-field" required value={itemId} onChange={(event) => setItemId(event.target.value)}>{inventory.items.map((inventoryItem) => <option key={inventoryItem.id} value={inventoryItem.id}>{inventoryItem.hub_name} · {inventoryItem.sku_name}</option>)}</select></label>
            <label className="field-label sm:col-span-2">Supplier<select className="select-field" required value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>{inventory.suppliers.map((supplier) => <option key={supplier.supplier_id} value={supplier.supplier_id}>{supplier.name} · {supplier.location}</option>)}</select></label>
            <label className="field-label">Quantity<input className="text-field" required type="number" min={1} max={50000} value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
            <label className="field-label">Promised arrival in minutes<input className="text-field" required type="number" min={10} max={10080} value={promisedMinutes} onChange={(event) => setPromisedMinutes(event.target.value)} /></label>
          </div>
          <p className="mt-4 text-xs leading-relaxed text-[var(--muted)]">This creates the order and reserves stock at the selected warehouse. The driver’s phone will share its location during delivery.</p>
          {error ? <div role="alert" className="inline-alert mt-4">{error}</div> : null}
          <div className="mt-6 flex justify-end gap-2"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="submit" disabled={busy || !item} className="primary-button"><PackagePlus className="h-4 w-4" />{busy ? 'Creating delivery…' : 'Create delivery'}</button></div>
        </form>}
      </div>
    </div>
  )
}
