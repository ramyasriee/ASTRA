import { useEffect, useState } from 'react'
import { ArrowRight, CheckCircle2, CircleAlert, Factory, Info, X } from 'lucide-react'
import { fetchSupplierScorecards } from '../lib/api'
import { formatDateTime, formatDuration } from '../lib/format'
import type { SupplierScorecard, SupplierScorecardListResponse } from '../lib/types'

interface SupplierScorecardsProps {
  busy: boolean
  onSupplierOutage: (supplierId: string) => void
  refreshKey?: number
}

function ScoreValue({ supplier }: { supplier: SupplierScorecard }) {
  return supplier.score === null
    ? <span className="text-xs font-medium text-[var(--muted)]">Not enough delivery history</span>
    : <span className="text-xl font-bold">{supplier.score.toFixed(0)}<span className="text-xs font-normal text-[var(--muted)]"> / 100</span></span>
}

export function SupplierScorecards({ busy, onSupplierOutage, refreshKey = 0 }: SupplierScorecardsProps) {
  const [data, setData] = useState<SupplierScorecardListResponse | null>(null)
  const [error, setError] = useState(false)
  const [selected, setSelected] = useState<SupplierScorecard | null>(null)
  useEffect(() => {
    let cancelled = false
    fetchSupplierScorecards().then((result) => {
      if (cancelled) return
      setData(result)
      setError(false)
      setSelected((current) => current ? result.suppliers.find((supplier) => supplier.supplier_id === current.supplier_id) ?? null : null)
    }).catch(() => { if (!cancelled) setError(true) })
    return () => { cancelled = true }
  }, [refreshKey])
  useEffect(() => {
    const timer = window.setInterval(() => {
      fetchSupplierScorecards().then(setData).catch(() => undefined)
    }, 30000)
    return () => window.clearInterval(timer)
  }, [])

  return <>
    <section className="surface-card overflow-hidden" aria-labelledby="supplier-scorecard-title">
      <div className="flex flex-wrap items-start justify-between gap-3 p-5 pb-4">
        <div><h2 id="supplier-scorecard-title" className="section-title">Supplier scorecard</h2><p className="section-description">Delivery history, current risk, and the reasons behind each score.</p></div>
        <Factory className="h-5 w-5 text-[var(--muted)]" />
      </div>
      {error ? <p className="mx-5 mb-4 rounded-xl bg-[var(--amber-soft)] p-3 text-xs text-[var(--amber)]">Supplier history could not be refreshed. Existing stock information is still available.</p> : null}
      {!data && !error ? <p className="px-5 pb-5 text-sm text-[var(--muted)]">Analysing supplier delivery history…</p> : null}
      {data ? <>
        <p className="mx-5 mb-4 flex items-start gap-2 rounded-xl bg-[var(--blue-soft)] p-3 text-xs leading-relaxed text-[var(--muted)]"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--blue)]" />Scores use recorded demo delivery outcomes: 80% on-time deliveries and 20% deliveries without a delay incident. Current dispatch reliability is a separate live estimate.</p>
        <div className="supplier-scorecard-grid">
          {data.suppliers.map((supplier) => <article key={supplier.supplier_id} className="supplier-scorecard-row">
            <div className="min-w-0"><h3 className="text-sm font-semibold">{supplier.name}</h3><p className="mt-1 text-xs text-[var(--muted)]">{supplier.location}</p><div className="mt-2 flex flex-wrap gap-2 text-[11px] text-[var(--muted)]"><span>{supplier.completed_deliveries} completed</span><span>·</span><span>{supplier.current_delayed_shipments} currently delayed or without location</span>{supplier.outage_active ? <span className="text-[var(--red)]">· Unavailable in demo</span> : null}</div></div>
            <div><div className="detail-label">Observed demo score</div><div className="mt-1"><ScoreValue supplier={supplier} /></div></div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end"><button type="button" className="secondary-button !min-h-9 !px-3 !py-2 !text-xs" aria-label={`View scorecard for ${supplier.name}`} onClick={() => setSelected(supplier)}>View scorecard <ArrowRight className="h-3.5 w-3.5" /></button><button type="button" disabled={busy} className="quiet-button !min-h-9 !px-2 !py-2 !text-xs" aria-label={`${supplier.outage_active ? 'Restore demo availability' : 'Demo: make unavailable'} for ${supplier.name}`} onClick={() => onSupplierOutage(supplier.supplier_id)}>{supplier.outage_active ? 'Restore demo availability' : 'Demo: make unavailable'}</button></div>
          </article>)}
        </div>
      </> : null}
    </section>
    {selected ? <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby="supplier-detail-title">
      <div className="dialog-card max-w-3xl">
        <div className="dialog-header"><div><p className="detail-label">Supplier scorecard</p><h2 id="supplier-detail-title" className="mt-1 text-lg font-bold">{selected.name}</h2><p className="section-description">{selected.location} · Read-only performance analysis</p></div><button type="button" className="icon-button" aria-label="Close supplier scorecard" onClick={() => setSelected(null)}><X className="h-4 w-4" /></button></div>
        <div className="dialog-body">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="soft-card p-4"><div className="detail-label">Observed demo score</div><div className="mt-2"><ScoreValue supplier={selected} /></div></div>
            <div className="soft-card p-4"><div className="detail-label">On-time delivery</div><div className="detail-value text-lg">{selected.on_time_delivery_pct === null ? '—' : `${selected.on_time_delivery_pct.toFixed(0)}%`}</div></div>
            <div className="soft-card p-4"><div className="detail-label">Without delay incident</div><div className="detail-value text-lg">{selected.deliveries_without_delay_pct === null ? '—' : `${selected.deliveries_without_delay_pct.toFixed(0)}%`}</div></div>
            <div className="soft-card p-4"><div className="detail-label">Completed deliveries</div><div className="detail-value text-lg">{selected.completed_deliveries}</div></div>
          </div>
          <p className="mt-4 rounded-xl bg-[var(--blue-soft)] p-3 text-xs leading-relaxed text-[var(--muted)]">{selected.score_explanation}</p>
          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <section><h3 className="text-sm font-semibold">Delivery performance</h3><dl className="mt-3 space-y-3 text-xs"><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Delivered quantity</dt><dd className="font-semibold">{selected.delivered_quantity.toFixed(0)} units</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Average lateness</dt><dd className="font-semibold">{selected.average_lateness_minutes === null ? 'Not available' : formatDuration(selected.average_lateness_minutes)}</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Average actual lead time</dt><dd className="font-semibold">{selected.average_lead_time_minutes === null ? 'Not available' : formatDuration(selected.average_lead_time_minutes)}</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Phone / simulated deliveries</dt><dd className="font-semibold">{selected.phone_deliveries} / {selected.simulated_deliveries}</dd></div></dl></section>
            <section><h3 className="text-sm font-semibold">Operational reliability</h3><dl className="mt-3 space-y-3 text-xs"><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Recorded delay incidents</dt><dd className="font-semibold">{selected.delay_incidents}</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Recorded silence incidents</dt><dd className="font-semibold">{selected.silence_incidents}</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Active / delayed shipments</dt><dd className="font-semibold">{selected.active_shipments} / {selected.current_delayed_shipments}</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Current dispatch reliability</dt><dd className="font-semibold">{Math.round(selected.current_dispatch_reliability * 100)}% <span className="font-normal text-[var(--muted)]">live estimate</span></dd></div></dl></section>
          </div>
          <section className="mt-6 border-t border-[var(--line)] pt-5"><h3 className="text-sm font-semibold">Recent delivery evidence</h3><p className="section-description">Actual delivery events compared with the promised arrival.</p>
            {selected.recent_deliveries.length ? <div className="mt-3 space-y-3">{selected.recent_deliveries.map((delivery) => <article key={delivery.shipment_id} className="soft-card p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="text-sm font-semibold">{delivery.destination}</h4><p className="mt-1 text-xs text-[var(--muted)]">{delivery.quantity} × {delivery.product}</p></div><span className={`status-pill ${delivery.on_time ? 'status-on_time' : 'status-at_risk'}`}>{delivery.on_time ? <CheckCircle2 className="h-3 w-3" /> : <CircleAlert className="h-3 w-3" />}{delivery.on_time ? 'On time' : `${formatDuration(delivery.lateness_minutes)} late`}</span></div><div className="mt-3 grid gap-2 text-xs text-[var(--muted)] sm:grid-cols-2"><span>Promised: {formatDateTime(delivery.promised_at)}</span><span>Delivered: {formatDateTime(delivery.delivered_at)}</span></div><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--muted)]"><span>{delivery.telemetry_source === 'phone' ? 'Phone GPS' : delivery.telemetry_source === 'mixed' ? 'Phone and simulated telemetry' : 'Simulated telemetry'}</span>{delivery.had_delay_incident ? <span>Delay incident recorded</span> : <span>No delay incident</span>}{delivery.silence_incidents ? <span>{delivery.silence_incidents} silence incident{delivery.silence_incidents === 1 ? '' : 's'}</span> : null}</div></article>)}</div> : <p className="mt-4 rounded-xl bg-[var(--surface-soft)] p-5 text-center text-xs text-[var(--muted)]">No completed delivery events yet. This supplier will not receive a made-up historical score.</p>}
          </section>
        </div>
      </div>
    </div> : null}
  </>
}
