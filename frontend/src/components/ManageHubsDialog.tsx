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

function warehouseIdentifier(name: string): string {
  const readablePart = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'NEW'
  return `HUB-${readablePart}-${Date.now().toString(36).toUpperCase()}`
}

export function ManageHubsDialog({ inventory, busy, onClose, onCreate, onUpdate, onDelete }: ManageHubsDialogProps) {
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<HubOut | null>(null)
  const [name, setName] = useState('')
  const [region, setRegion] = useState('Bengaluru')
  const [lat, setLat] = useState('12.9237')
  const [lng, setLng] = useState('77.4987')
  const [skuId, setSkuId] = useState(inventory.skus[0]?.id ?? '')
  const [stock, setStock] = useState('0')
  const [reserved, setReserved] = useState('0')
  const [burn, setBurn] = useState('0')
  const [error, setError] = useState<string | null>(null)
  const editHub = (hub: HubOut) => { setEditing(hub); setName(hub.name); setRegion(hub.region); setLat(String(hub.lat)); setLng(String(hub.lng)); setError(null); setCreating(false) }
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    try {
      if (editing) { await onUpdate(editing.id, { name: name.trim(), region: region.trim(), lat: Number(lat), lng: Number(lng) }); setEditing(null) }
      else { await onCreate({ id: warehouseIdentifier(name), name: name.trim(), region: region.trim(), lat: Number(lat), lng: Number(lng), sku_id: skuId, on_hand: Number(stock), reserved: Number(reserved), daily_burn_baseline: Number(burn) }); setCreating(false) }
    } catch { setError('The warehouse could not be saved. Check its details and try again.') }
  }
  const changeLifecycle = async (hub: HubOut) => {
    setError(null)
    try {
      if (hub.active === false && hub.can_delete) {
        if (window.confirm(`Permanently remove ${hub.name}, including its stock and demand history? This cannot be undone.`)) await onDelete(hub.id)
      } else await onUpdate(hub.id, { active: hub.active === false })
    } catch { setError('The warehouse could not be updated. Please try again.') }
  }
  return (
    <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby="manage-hubs-title">
      <div className="dialog-card max-w-3xl">
        <div className="dialog-header"><div><h2 id="manage-hubs-title" className="section-title">Warehouses</h2><p className="section-description">Manage locations and their starting stock.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close hub management"><X className="h-4 w-4" /></button></div>
        <div className="dialog-body">
          <div className="flex flex-wrap items-center justify-between gap-3"><p className="max-w-lg text-xs leading-relaxed text-[var(--muted)]">Pausing a warehouse stops new activity and stock changes while keeping its history. Added warehouses are kept when you reset the demo.</p><button type="button" className="primary-button" onClick={() => { setCreating(true); setEditing(null); setName(''); setError(null) }}><Plus className="h-4 w-4" />Add warehouse</button></div>
          <div className="mt-5 divide-y divide-[var(--line)] border border-[var(--line-strong)]">{inventory.hubs.map((hub) => <div key={hub.id} className={`flex flex-wrap items-center justify-between gap-3 p-4 ${hub.active === false ? 'bg-[var(--surface-soft)] opacity-70' : ''}`}><div><div className="flex flex-wrap items-center gap-2"><strong className="text-sm">{hub.name}</strong><span className={`status-pill ${hub.active === false ? 'status-delivered' : 'status-on_time'}`}>{hub.active === false ? 'Paused' : 'Active'}</span>{hub.at_risk_skus > 0 ? <span className="status-pill status-silent">{hub.at_risk_skus} need attention</span> : null}</div><div className="mt-1.5 text-xs text-[var(--muted)]">{hub.region} · {hub.total_on_hand.toFixed(0)} units in stock</div></div><div className="flex gap-2"><button type="button" className="secondary-button" disabled={busy} onClick={() => editHub(hub)}><Pencil className="h-3.5 w-3.5" />Edit</button><button type="button" className={hub.active === false && hub.can_delete ? 'danger-button' : 'secondary-button'} disabled={busy} onClick={() => void changeLifecycle(hub)}>{hub.active === false && hub.can_delete ? <Trash2 className="h-3.5 w-3.5" /> : <Power className="h-3.5 w-3.5" />}{hub.active === false && hub.can_delete ? 'Remove' : hub.active === false ? 'Resume' : 'Pause'}</button></div></div>)}</div>
          {creating || editing ? <form onSubmit={(event) => void submit(event)} className="mt-5 border border-[var(--line-strong)] bg-[var(--surface-soft)] p-5"><div className="flex items-center gap-2"><Building2 className="h-4 w-4 text-[var(--muted)]" /><h3 className="section-title">{editing ? `Edit ${editing.name}` : 'Add a warehouse'}</h3></div><div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2"><label className="field-label sm:col-span-2">Warehouse name<input className="text-field" required minLength={2} maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></label><label className="field-label sm:col-span-2">Region<input className="text-field" required minLength={2} maxLength={120} value={region} onChange={(event) => setRegion(event.target.value)} /></label><label className="field-label">Latitude<input className="text-field" required type="number" step="any" min={-90} max={90} value={lat} onChange={(event) => setLat(event.target.value)} /></label><label className="field-label">Longitude<input className="text-field" required type="number" step="any" min={-180} max={180} value={lng} onChange={(event) => setLng(event.target.value)} /></label>{!editing ? <><label className="field-label sm:col-span-2">First product<select className="select-field" required value={skuId} onChange={(event) => setSkuId(event.target.value)}>{inventory.skus.map((sku) => <option key={sku.id} value={sku.id}>{sku.name}</option>)}</select></label><label className="field-label">Starting stock<input className="text-field" required type="number" min={0} value={stock} onChange={(event) => setStock(event.target.value)} /></label><label className="field-label">Reserved stock<input className="text-field" required type="number" min={0} value={reserved} onChange={(event) => setReserved(event.target.value)} /></label><label className="field-label sm:col-span-2">Estimated daily demand<input aria-label="Estimated daily demand" className="text-field" required type="number" min={0} step="any" value={burn} onChange={(event) => setBurn(event.target.value)} /><span className="field-help">We’ll use this estimate until the warehouse has its own demand history. No history is invented.</span></label></> : null}</div><div className="mt-5 flex gap-2"><button type="submit" className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save warehouse'}</button><button type="button" className="secondary-button" onClick={() => { setCreating(false); setEditing(null); setError(null) }}>Cancel</button></div></form> : null}
          {error ? <div role="alert" className="inline-alert mt-4">{error}</div> : null}
        </div>
      </div>
    </div>
  )
}
