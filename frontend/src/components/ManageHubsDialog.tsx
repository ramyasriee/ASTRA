import { useState } from 'react'
import { Building2, Pencil, Plus, Power, Trash2, X } from 'lucide-react'
import type { HubCreateRequest, HubOut, HubUpdateRequest, InventoryDashboardResponse } from '../lib/types'

interface ManageHubsDialogProps {
  inventory: InventoryDashboardResponse
  busy: boolean
  onClose: () => void
  onCreate: (body: HubCreateRequest) => Promise<void>
  onUpdate: (hubId: string, body: HubUpdateRequest) => Promise<void>
  onDelete: (hubId: string) => Promise<void>
}

export function ManageHubsDialog({ inventory, busy, onClose, onCreate, onUpdate, onDelete }: ManageHubsDialogProps) {
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<HubOut | null>(null)
  const [id, setId] = useState('HUB-CUSTOM-01')
  const [name, setName] = useState('')
  const [region, setRegion] = useState('Bengaluru')
  const [lat, setLat] = useState('12.9237')
  const [lng, setLng] = useState('77.4987')
  const [skuId, setSkuId] = useState(inventory.skus[0]?.id ?? '')
  const [stock, setStock] = useState('0')
  const [reserved, setReserved] = useState('0')
  const [burn, setBurn] = useState('0')
  const [error, setError] = useState<string | null>(null)

  const editHub = (hub: HubOut) => {
    setEditing(hub)
    setName(hub.name)
    setRegion(hub.region)
    setLat(String(hub.lat))
    setLng(String(hub.lng))
    setError(null)
    setCreating(false)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    try {
      if (editing) {
        await onUpdate(editing.id, { name: name.trim(), region: region.trim(), lat: Number(lat), lng: Number(lng) })
        setEditing(null)
      } else {
        await onCreate({
          id: id.trim().toUpperCase(), name: name.trim(), region: region.trim(),
          lat: Number(lat), lng: Number(lng), sku_id: skuId,
          on_hand: Number(stock), reserved: Number(reserved), daily_burn_baseline: Number(burn),
        })
        setCreating(false)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hub operation failed')
    }
  }

  const changeLifecycle = async (hub: HubOut) => {
    setError(null)
    try {
      if (hub.active === false && hub.can_delete) {
        if (window.confirm(`Permanently delete ${hub.id} and its inventory/demand history? This cannot be undone.`)) {
          await onDelete(hub.id)
        }
      } else {
        await onUpdate(hub.id, { active: hub.active === false })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Hub operation failed')
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1E1B18]/60 p-4" role="dialog" aria-modal="true" aria-labelledby="manage-hubs-title">
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border-2 border-[#3A3128] bg-[#F6F1E7] shadow-2xl">
        <div className="flex items-center justify-between border-b-2 border-[#D4BC8B] bg-[#EFE5D1] px-4 py-3">
          <div className="flex items-center gap-2"><Building2 className="h-5 w-5" /><h2 id="manage-hubs-title" className="font-black">MANAGE HUBS</h2></div>
          <button type="button" onClick={onClose} aria-label="Close hub management" className="cursor-pointer rounded border border-[#B99E6B] p-1"><X className="h-4 w-4" /></button>
        </div>
        <div className="overflow-y-auto p-4">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#5C5248]">Deactivation pauses burn, forecasts, and new operations while preserving history. Reset Demo preserves custom hubs.</p>
            <button type="button" onClick={() => { setCreating(true); setEditing(null); setError(null) }} className="flex shrink-0 cursor-pointer items-center gap-1 rounded border border-[#1E1B18] bg-[#1E1B18] px-2 py-1.5 text-xs font-bold text-[#F6F1E7]"><Plus className="h-3.5 w-3.5" /> Add Hub</button>
          </div>

          <div className="mt-3 divide-y divide-[#DFC99B] rounded border border-[#D4BC8B]">
            {inventory.hubs.map((hub) => (
              <div key={hub.id} className={`flex flex-wrap items-center justify-between gap-2 p-3 ${hub.active === false ? 'bg-stone-200 opacity-80' : 'bg-white/50'}`}>
                <div>
                  <div className="flex items-center gap-2"><strong className="font-mono text-sm">{hub.id}</strong><span className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold ${hub.active === false ? 'border-stone-600 text-stone-700' : 'border-emerald-700 text-emerald-800'}`}>{hub.active === false ? 'INACTIVE' : 'ACTIVE'}</span>{hub.custom && <span className="font-mono text-[9px] text-[#5C5248]">CUSTOM</span>}</div>
                  <div className="mt-1 text-xs font-semibold">{hub.name}</div>
                  <div className="text-[11px] text-[#5C5248]">{hub.region} · {hub.lat.toFixed(4)}, {hub.lng.toFixed(4)}</div>
                </div>
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => editHub(hub)} className="flex cursor-pointer items-center gap-1 rounded border border-[#B99E6B] px-2 py-1.5 text-xs font-bold"><Pencil className="h-3.5 w-3.5" /> Edit</button>
                  <button type="button" disabled={busy} onClick={() => void changeLifecycle(hub)} className={`flex cursor-pointer items-center gap-1 rounded border px-2 py-1.5 text-xs font-bold ${hub.active === false && hub.can_delete ? 'border-red-700 bg-red-100 text-red-900' : 'border-[#B99E6B]'}`}>
                    {hub.active === false && hub.can_delete ? <Trash2 className="h-3.5 w-3.5" /> : <Power className="h-3.5 w-3.5" />}
                    {hub.active === false && hub.can_delete ? 'Delete' : hub.active === false ? 'Reactivate' : 'Deactivate'}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {(creating || editing) && (
            <form onSubmit={(event) => void submit(event)} className="mt-4 rounded border-2 border-[#D4BC8B] bg-[#EFE5D1] p-4">
              <h3 className="font-mono text-xs font-black uppercase">{editing ? `Edit ${editing.id}` : 'Create hub with initial inventory lane'}</h3>
              <div className="mt-3 grid grid-cols-2 gap-3">
                {!editing && <label className="text-xs font-bold">Hub ID<input required pattern="HUB-[A-Z0-9][A-Z0-9_-]*" title="Example: HUB-ECITY-02" value={id} onChange={(e) => setId(e.target.value.toUpperCase())} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2 font-mono" /></label>}
                <label className={`text-xs font-bold ${editing ? 'col-span-2' : ''}`}>Hub name<input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2" /></label>
                <label className="col-span-2 text-xs font-bold">Region<input required minLength={2} maxLength={120} value={region} onChange={(e) => setRegion(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2" /></label>
                <label className="text-xs font-bold">Latitude<input required type="number" step="any" min={-90} max={90} value={lat} onChange={(e) => setLat(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2 font-mono" /></label>
                <label className="text-xs font-bold">Longitude<input required type="number" step="any" min={-180} max={180} value={lng} onChange={(e) => setLng(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2 font-mono" /></label>
                {!editing && <>
                  <label className="col-span-2 text-xs font-bold">Initial SKU<select required value={skuId} onChange={(e) => setSkuId(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2">{inventory.skus.map((sku) => <option key={sku.id} value={sku.id}>{sku.name}</option>)}</select></label>
                  <label className="text-xs font-bold">On-hand stock<input required type="number" min={0} value={stock} onChange={(e) => setStock(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2" /></label>
                  <label className="text-xs font-bold">Reserved stock<input required type="number" min={0} value={reserved} onChange={(e) => setReserved(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2" /></label>
                  <label className="col-span-2 text-xs font-bold">Estimated daily demand<input required type="number" min={0} step="any" value={burn} onChange={(e) => setBurn(e.target.value)} className="mt-1 w-full rounded border border-[#B99E6B] bg-white/70 px-2 py-2" /></label>
                  <p className="col-span-2 text-xs text-[#5C5248]">No historical demand is fabricated. Forecast starts in cold-start mode using this baseline.</p>
                </>}
              </div>
              <div className="mt-3 flex gap-2"><button type="submit" disabled={busy} className="cursor-pointer rounded bg-[#1E1B18] px-3 py-2 text-xs font-bold text-[#F6F1E7]">{busy ? 'Saving…' : editing ? 'Save Hub' : 'Create Hub'}</button><button type="button" onClick={() => { setCreating(false); setEditing(null); setError(null) }} className="cursor-pointer rounded border border-[#B99E6B] px-3 py-2 text-xs font-bold">Cancel</button></div>
            </form>
          )}
          {error && <div role="alert" className="mt-3 rounded border border-red-700 bg-red-100 p-2 text-xs font-semibold text-red-900">{error}</div>}
        </div>
      </div>
    </div>
  )
}
