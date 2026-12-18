import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, CheckCircle2, CircleAlert, Factory, Info, X } from 'lucide-react'
import { fetchSupplierScorecards } from '../lib/api'
import { formatDateTime, formatDuration } from '../lib/format'
import type { SupplierHealthOut, SupplierScorecard, SupplierScorecardListResponse } from '../lib/types'

interface SupplierScorecardsProps {
  suppliers: SupplierHealthOut[]
  busy: boolean
  onSupplierOutage: (supplierId: string) => void
  refreshKey?: string
}

function ScoreValue({ supplier, historyAvailable = true }: { supplier: SupplierScorecard; historyAvailable?: boolean }) {
  if (!historyAvailable) return <span className="text-xs font-medium text-[var(--muted)]">Delivery history unavailable</span>
  return supplier.score === null
    ? <span className="text-xs font-medium text-[var(--muted)]">Not enough delivery history</span>
    : <span className="text-xl font-bold">{supplier.score.toFixed(0)}<span className="text-xs font-normal text-[var(--muted)]"> / 100</span></span>
}

export function SupplierScorecards({ suppliers, busy, onSupplierOutage, refreshKey = '' }: SupplierScorecardsProps) {
  const [data, setData] = useState<SupplierScorecardListResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [selectedSupplierId, setSelectedSupplierId] = useState<string | null>(null)
  const supplierHealthKey = suppliers.map((supplier) => `${supplier.supplier_id}:${supplier.outage_active}:${supplier.active_shipments}:${supplier.delayed_shipments}`).join(',')
  const visibleSuppliers = useMemo(() => suppliers.map((health): SupplierScorecard => {
    const history = data?.suppliers.find((supplier) => supplier.supplier_id === health.supplier_id)
    return {
      supplier_id: health.supplier_id,
      name: health.name,
      location: health.location,
      score: history?.score ?? null,
      on_time_delivery_pct: history?.on_time_delivery_pct ?? null,
      deliveries_without_delay_pct: history?.deliveries_without_delay_pct ?? null,
      completed_deliveries: history?.completed_deliveries ?? 0,
      delivered_quantity: history?.delivered_quantity ?? 0,
      average_lateness_minutes: history?.average_lateness_minutes ?? null,
      average_lead_time_minutes: history?.average_lead_time_minutes ?? null,
      delay_incidents: history?.delay_incidents ?? 0,
      silence_incidents: history?.silence_incidents ?? 0,
      phone_deliveries: history?.phone_deliveries ?? 0,
      simulated_deliveries: history?.simulated_deliveries ?? 0,
      unknown_telemetry_deliveries: history?.unknown_telemetry_deliveries ?? 0,
      active_shipments: health.active_shipments,
      current_delayed_shipments: health.delayed_shipments,
      outage_active: health.outage_active,
      current_dispatch_reliability: health.effective_reliability,
      recent_deliveries: history?.recent_deliveries ?? [],
      score_explanation: history?.score_explanation ?? 'No completed deliveries are recorded for this supplier yet. Current dispatch reliability is shown separately.',
    }
  }), [data, suppliers])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetchSupplierScorecards().then((result) => {
      if (cancelled) return
      setData(result)
      setError(false)

    }).catch(() => { if (!cancelled) setError(true) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [refreshKey, supplierHealthKey])

  const selectedSupplier = selectedSupplierId ? visibleSuppliers.find((supplier) => supplier.supplier_id === selectedSupplierId) ?? null : null
  const historyAvailable = data !== null

  return <>
    <section className="surface-card overflow-hidden" aria-labelledby="supplier-scorecard-title">
      <div className="flex flex-wrap items-start justify-between gap-3 p-5 pb-4">
        <div><h2 id="supplier-scorecard-title" className="section-title">Supplier scorecard</h2><p className="section-description">Delivery history, current risk, and the reasons behind each score.</p></div>
        <Factory className="h-5 w-5 text-[var(--muted)]" />
      </div>
      {error ? <p className="mx-5 mb-4 rounded-xl bg-[var(--amber-soft)] p-3 text-xs text-[var(--amber)]">Supplier history could not be refreshed. Existing stock information is still available.</p> : null}
      {!data && loading ? <p className="px-5 pb-5 text-sm text-[var(--muted)]">Analysing supplier delivery history…</p> : null}
      {data ? <p className="mx-5 mb-4 flex items-start gap-2 rounded-xl bg-[var(--blue-soft)] p-3 text-xs leading-relaxed text-[var(--muted)]"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--blue)]" />Scores use recorded demo delivery outcomes: 80% on-time deliveries and 20% deliveries without a delay incident. Current dispatch reliability is a separate live estimate.</p> : null}
      <div className="supplier-scorecard-grid">
        {visibleSuppliers.map((supplier) => <article key={supplier.supplier_id} className="supplier-scorecard-row">
            <div className="min-w-0"><h3 className="text-sm font-semibold">{supplier.name}</h3><p className="mt-1 text-xs text-[var(--muted)]">{supplier.location}</p><div className="mt-2 flex flex-wrap gap-2 text-[11px] text-[var(--muted)]"><span>{historyAvailable ? `${supplier.completed_deliveries} completed` : 'Delivery history unavailable'}</span><span>·</span><span>{supplier.current_delayed_shipments} currently delayed or without location</span>{supplier.outage_active ? <span className="text-[var(--red)]">· Unavailable in demo</span> : null}</div></div>
            <div><div className="detail-label">Observed demo score</div><div className="mt-1"><ScoreValue supplier={supplier} historyAvailable={historyAvailable} /></div></div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end"><button type="button" disabled={!historyAvailable} className="secondary-button !min-h-9 !px-3 !py-2 !text-xs" aria-label={`View scorecard for ${supplier.name}`} onClick={() => setSelectedSupplierId(supplier.supplier_id)}>View scorecard <ArrowRight className="h-3.5 w-3.5" /></button><button type="button" disabled={busy} className="quiet-button !min-h-9 !px-2 !py-2 !text-xs" aria-label={supplier.outage_active ? `Restore demo availability for ${supplier.name}` : `Demo: make ${supplier.name} unavailable`} title={supplier.outage_active ? `Restore demo availability for ${supplier.name}` : `Demo: make ${supplier.name} unavailable`} onClick={() => onSupplierOutage(supplier.supplier_id)}>{supplier.outage_active ? 'Restore demo availability' : 'Demo: make unavailable'}</button></div>
          </article>)}
      </div>
    </section>
    {selectedSupplier ? <div className="dialog-backdrop" role="dialog" aria-modal="true" aria-labelledby="supplier-detail-title">
      <div className="dialog-card max-w-3xl">
        <div className="dialog-header"><div><p className="detail-label">Supplier scorecard</p><h2 id="supplier-detail-title" className="mt-1 text-lg font-bold">{selectedSupplier.name}</h2><p className="section-description">{selectedSupplier.location} · Read-only performance analysis</p></div><button type="button" className="icon-button" aria-label="Close supplier scorecard" onClick={() => setSelectedSupplierId(null)}><X className="h-4 w-4" /></button></div>
        <div className="dialog-body">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="soft-card p-4"><div className="detail-label">Observed demo score</div><div className="mt-2"><ScoreValue supplier={selectedSupplier} historyAvailable={historyAvailable} /></div></div>
            <div className="soft-card p-4"><div className="detail-label">On-time delivery</div><div className="detail-value text-lg">{selectedSupplier.on_time_delivery_pct === null ? '—' : `${selectedSupplier.on_time_delivery_pct.toFixed(0)}%`}</div></div>
            <div className="soft-card p-4"><div className="detail-label">Without delay incident</div><div className="detail-value text-lg">{selectedSupplier.deliveries_without_delay_pct === null ? '—' : `${selectedSupplier.deliveries_without_delay_pct.toFixed(0)}%`}</div></div>
            <div className="soft-card p-4"><div className="detail-label">Completed deliveries</div><div className="detail-value text-lg">{selectedSupplier.completed_deliveries}</div></div>
          </div>
          <p className="mt-4 rounded-xl bg-[var(--blue-soft)] p-3 text-xs leading-relaxed text-[var(--muted)]">{selectedSupplier.score_explanation}</p>
          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <section><h3 className="text-sm font-semibold">Delivery performance</h3><dl className="mt-3 space-y-3 text-xs"><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Delivered quantity</dt><dd className="font-semibold">{selectedSupplier.delivered_quantity.toFixed(0)} units</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Average lateness</dt><dd className="font-semibold">{selectedSupplier.average_lateness_minutes === null ? 'Not available' : formatDuration(selectedSupplier.average_lateness_minutes)}</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Average actual lead time</dt><dd className="font-semibold">{selectedSupplier.average_lead_time_minutes === null ? 'Not available' : formatDuration(selectedSupplier.average_lead_time_minutes)}</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Phone / simulated / unrecorded telemetry</dt><dd className="font-semibold">{selectedSupplier.phone_deliveries} / {selectedSupplier.simulated_deliveries} / {selectedSupplier.unknown_telemetry_deliveries}</dd></div></dl></section>
            <section><h3 className="text-sm font-semibold">Operational reliability</h3><dl className="mt-3 space-y-3 text-xs"><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Recorded delay incidents</dt><dd className="font-semibold">{selectedSupplier.delay_incidents}</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Recorded silence incidents</dt><dd className="font-semibold">{selectedSupplier.silence_incidents}</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Active / delayed shipments</dt><dd className="font-semibold">{selectedSupplier.active_shipments} / {selectedSupplier.current_delayed_shipments}</dd></div><div className="flex justify-between gap-4"><dt className="text-[var(--muted)]">Current dispatch reliability</dt><dd className="font-semibold">{Math.round(selectedSupplier.current_dispatch_reliability * 100)}% <span className="font-normal text-[var(--muted)]">live estimate</span></dd></div></dl></section>
          </div>
          <section className="mt-6 border-t border-[var(--line)] pt-5"><h3 className="text-sm font-semibold">Recent delivery evidence</h3><p className="section-description">Actual delivery events compared with the promised arrival.</p>
            {selectedSupplier.recent_deliveries.length ? <div className="mt-3 space-y-3">{selectedSupplier.recent_deliveries.map((delivery) => <article key={delivery.shipment_id} className="soft-card p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h4 className="text-sm font-semibold">{delivery.destination}</h4><p className="mt-1 text-xs text-[var(--muted)]">{delivery.quantity} × {delivery.product}</p></div><span className={`status-pill ${delivery.on_time ? 'status-on_time' : 'status-at_risk'}`}>{delivery.on_time ? <CheckCircle2 className="h-3 w-3" /> : <CircleAlert className="h-3 w-3" />}{delivery.on_time ? 'On time' : `${formatDuration(delivery.lateness_minutes)} late`}</span></div><div className="mt-3 grid gap-2 text-xs text-[var(--muted)] sm:grid-cols-2"><span>Promised: {formatDateTime(delivery.promised_at)}</span><span>Delivered: {formatDateTime(delivery.delivered_at)}</span></div><div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--muted)]"><span>{delivery.telemetry_source === 'phone' ? 'Phone GPS' : delivery.telemetry_source === 'mixed' ? 'Phone and simulated telemetry' : delivery.telemetry_source === 'simulated' ? 'Simulated telemetry' : 'Telemetry not recorded'}</span>{delivery.had_delay_incident ? <span>Delay incident recorded</span> : <span>No delay incident</span>}{delivery.silence_incidents ? <span>{delivery.silence_incidents} silence incident{delivery.silence_incidents === 1 ? '' : 's'}</span> : null}</div></article>)}</div> : <p className="mt-4 rounded-xl bg-[var(--surface-soft)] p-5 text-center text-xs text-[var(--muted)]">No completed delivery events yet. This supplier will not receive a made-up historical score.</p>}
          </section>
        </div>
      </div>
    </div> : null}
  </>
}
