import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, CheckCircle2, CircleAlert, ClipboardList, Factory, MapPin, PackageSearch, RefreshCw, RotateCcw, UserRound } from 'lucide-react'
import { fetchExceptions, updateException } from '../lib/api'
import { formatDateTime } from '../lib/format'
import type { ExceptionCase, ExceptionKind, ExceptionListResponse, ExceptionStatus } from '../lib/types'

interface ExceptionCenterProps {
  onChanged: (summary: ExceptionListResponse['summary']) => void
  onOpenShipment: (shipmentId: string) => void
  onOpenInventory: (hubId: string, itemId: string) => void
}

const statusLabels: Record<ExceptionStatus, string> = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' }
const kindLabels: Record<ExceptionKind, string> = { shipment: 'Delivery', inventory: 'Stock', supplier: 'Supplier' }
const activityLabels: Record<string, string> = { work_started: 'Work started', resolved: 'Case resolved', reopened: 'Case reopened', returned_to_queue: 'Returned to queue', note_added: 'Note added' }

function severityLabel(severity: ExceptionCase['severity']) {
  return severity.charAt(0).toUpperCase() + severity.slice(1)
}

function evidenceText(value: ExceptionCase['evidence'][string]) {
  return Array.isArray(value) ? value.join('; ') : String(value)
}

function statusClass(status: ExceptionStatus) {
  return status === 'resolved' ? 'status-on_time' : status === 'in_progress' ? 'status-silent' : 'status-at_risk'
}


export function ExceptionCenter({ onChanged, onOpenShipment, onOpenInventory }: ExceptionCenterProps) {
  const [data, setData] = useState<ExceptionListResponse | null>(null)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [kind, setKind] = useState<ExceptionKind | 'all'>('all')
  const [includeResolved, setIncludeResolved] = useState(false)
  const [assignee, setAssignee] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  const load = async (signal?: AbortSignal) => {
    try {
      const result = await fetchExceptions({ includeResolved: true }, signal)
      if (signal?.aborted) return
      setData(result)
      setLoadError('')
      onChanged(result.summary)
    } catch (requestError) {
      if ((requestError as Error).name !== 'AbortError') setLoadError('Exception cases could not be refreshed. Your existing delivery and stock data is unchanged.')
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    const timer = window.setInterval(() => void load(controller.signal), 30000)
    return () => { controller.abort(); window.clearInterval(timer) }
  }, [refreshKey])

  const cases = useMemo(() => (data?.exceptions ?? []).filter((item) => {
    if (!includeResolved && item.status === 'resolved') return false
    return kind === 'all' || item.kind === kind
  }), [data, includeResolved, kind])
  const selected = cases.find((item) => item.id === selectedId) ?? cases[0] ?? null
  const selectedCaseId = selected?.id

  useEffect(() => {
    setAssignee(selected?.assignee ?? '')
    setNote('')
    setError('')
  }, [selectedCaseId])

  const save = async (status?: ExceptionStatus) => {
    if (!selected || saving) return
    if (status && status !== 'in_progress' && !note.trim()) {
      setError('Add a note explaining this decision before saving.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const updated = await updateException(selected.id, {
        expected_version: selected.version,
        status,
        assignee: assignee.trim() || undefined,
        note: note.trim() || undefined,
      })
      setSelectedId(updated.id)
      setAssignee(updated.assignee ?? '')
      setNote('')
      setData((current) => current ? {
        ...current,
        exceptions: current.exceptions.map((item) => item.id === updated.id ? updated : item),
      } : current)
      await load()
    } catch (requestError) {
      setError((requestError as Error).message || 'The decision could not be saved. Refresh the case and try again.')
    } finally {
      setSaving(false)
    }
  }

  const openSubject = () => {
    if (!selected) return
    if (selected.shipment_id) onOpenShipment(selected.shipment_id)
    else if (selected.hub_id) onOpenInventory(selected.hub_id, selected.subject_id)
  }

  return <main className="min-h-0 flex-1 overflow-y-auto">
    <div className="exception-heading">
      <div><h2 className="text-2xl font-bold">Exception resolution</h2><p className="section-description mt-1">Review the evidence, assign the next step, and keep a record of the decision.</p></div>
      <button type="button" className="secondary-button" onClick={() => setRefreshKey((key) => key + 1)} disabled={saving}><RefreshCw className="h-4 w-4" /> Refresh cases</button>
    </div>
    {data ? <div className="exception-summary" aria-label="Exception summary">
      <div><span>Open</span><strong>{data.summary.open}</strong></div>
      <div><span>In progress</span><strong>{data.summary.in_progress}</strong></div>
      <div><span>Resolved</span><strong>{data.summary.resolved}</strong></div>
      <div><span>Critical live signals</span><strong>{data.summary.critical}</strong></div>
    </div> : null}
    {error || loadError ? <div className="mx-6 mb-4 inline-alert" role="alert"><CircleAlert className="h-4 w-4 shrink-0" />{error || loadError}</div> : null}
    {!data && !loadError ? <p className="p-12 text-center text-sm text-[var(--muted)]">Collecting live exception evidence…</p> : null}
    {data ? <div className="exception-grid">
      <section className="surface-card exception-queue" aria-labelledby="exception-queue-title">
        <div className="border-b border-[var(--line)] p-5">
          <h3 id="exception-queue-title" className="section-title">Triage queue <span className="font-normal text-[var(--muted)]">{cases.length}</span></h3>
          <div className="mt-4 flex flex-wrap gap-2">
            <select className="select-field" aria-label="Filter exception type" value={kind} onChange={(event) => setKind(event.target.value as ExceptionKind | 'all')}>
              <option value="all">All types</option><option value="shipment">Deliveries</option><option value="inventory">Stock</option><option value="supplier">Suppliers</option>
            </select>
            <label className="flex min-h-10 items-center gap-2 text-xs"><input type="checkbox" checked={includeResolved} onChange={(event) => setIncludeResolved(event.target.checked)} /> Include resolved</label>
          </div>
        </div>
        <div>{cases.map((item) => <button key={item.id} type="button" className={`exception-queue-row ${selected?.id === item.id ? 'is-selected' : ''}`} aria-pressed={selected?.id === item.id} onClick={() => { setSelectedId(item.id); setAssignee(item.assignee ?? ''); setNote(''); setError('') }}>
          <div className="flex flex-wrap items-center gap-2"><span className={`status-pill status-${item.severity === 'medium' ? 'silent' : 'at_risk'}`}>{severityLabel(item.severity)}</span><span className="text-xs text-[var(--muted)]">{kindLabels[item.kind]}</span>{!item.signal_active ? <span className="source-pill">Signal cleared</span> : null}</div>
          <span className="mt-3 block text-left text-sm font-semibold">{item.title}</span>
          <span className="mt-1 block text-left text-xs leading-relaxed text-[var(--muted)]">{item.summary}</span>
          <span className="mt-3 flex items-center justify-between gap-3 text-[11px] text-[var(--muted)]"><span><span className={`status-pill ${statusClass(item.status)}`}>{statusLabels[item.status]}</span>{item.assignee ? ` · ${item.assignee}` : ''}</span><span>{formatDateTime(item.last_signal_at)}</span></span>
        </button>)}</div>
        {cases.length === 0 ? <div className="p-8 text-center"><CheckCircle2 className="mx-auto h-6 w-6 text-[var(--green)]" /><p className="mt-3 text-sm font-semibold">No cases match this view</p><p className="mt-1 text-xs text-[var(--muted)]">Try another type or include resolved decisions.</p></div> : null}
      </section>
      {selected ? <section className="surface-card exception-detail" aria-labelledby="exception-detail-title">
        <div className="border-b border-[var(--line)] p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4"><div><div className="flex flex-wrap items-center gap-2"><span className={`status-pill status-${selected.severity === 'medium' ? 'silent' : 'at_risk'}`}>{severityLabel(selected.severity)} priority</span><span className="source-pill">{kindLabels[selected.kind]}</span></div><h3 id="exception-detail-title" className="mt-3 text-xl font-bold">{selected.title}</h3><p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--muted)]">{selected.summary}</p></div><ClipboardList className="h-5 w-5 text-[var(--muted)]" /></div>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-xs"><span className="font-semibold">{statusLabels[selected.status]}</span><span className="text-[var(--muted)]">{selected.signal_active ? 'The underlying signal still needs attention.' : 'The underlying signal has cleared.'}</span></div>
        </div>
        <div className="p-5 sm:p-6">
          {selected.shipment_id || selected.hub_id ? <button type="button" className="secondary-button mb-5" onClick={openSubject}>{selected.shipment_id ? <MapPin className="h-4 w-4" /> : <PackageSearch className="h-4 w-4" />}{selected.shipment_id ? 'View delivery evidence' : 'View stock & restocking'}<ArrowRight className="h-4 w-4" /></button> : <p className="mb-5 flex items-start gap-2 rounded-xl bg-[var(--amber-soft)] p-3 text-xs text-[var(--amber)]"><Factory className="mt-0.5 h-4 w-4 shrink-0" />This is a demo supplier outage. Restore availability from Stock & restocking; resolving this case does not change supplier state.</p>}
          <h4 className="text-sm font-semibold">Current evidence</h4>
          <dl className="exception-evidence mt-3">{Object.entries(selected.evidence).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{label.toLowerCase().includes('arrival') ? formatDateTime(String(value)) : evidenceText(value)}</dd></div>)}</dl>
          <p className="mt-3 text-xs text-[var(--muted)]">Latest signal: {formatDateTime(selected.last_signal_at)}{selected.signal_cleared_at ? ` · Cleared: ${formatDateTime(selected.signal_cleared_at)}` : ''}</p>
          <form className="mt-6 border-t border-[var(--line)] pt-5" onSubmit={(event) => { event.preventDefault(); void save() }}>
            <h4 className="text-sm font-semibold">Record the next step</h4>
            <p className="section-description">Saving a decision does not change a delivery, stock level, or supplier state.</p>
            <label className="mt-4 block text-xs font-semibold" htmlFor="exception-assignee">Owner</label>
            <div className="relative mt-1"><UserRound className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[var(--muted)]" /><input id="exception-assignee" className="input-field !pl-9" value={assignee} maxLength={80} onChange={(event) => setAssignee(event.target.value)} placeholder="e.g. South hub operator" /></div>
            <label className="mt-4 block text-xs font-semibold" htmlFor="exception-note">Decision note</label>
            <textarea id="exception-note" className="input-field mt-1 min-h-24 resize-y" value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} placeholder="What did you check, decide, or agree with the customer?" />
            <div className="mt-4 flex flex-wrap gap-2">
              {selected.status === 'open' ? <button type="button" className="primary-button" disabled={saving} onClick={() => void save('in_progress')}><ArrowRight className="h-4 w-4" /> Start work</button> : null}
              {selected.status !== 'resolved' ? <button type="button" className="secondary-button" disabled={saving} onClick={() => void save('resolved')}><Check className="h-4 w-4" /> Resolve case</button> : <button type="button" className="secondary-button" disabled={saving} onClick={() => void save('open')}><RotateCcw className="h-4 w-4" /> Reopen case</button>}
              <button type="submit" className="quiet-button" disabled={saving || (!note.trim() && !assignee.trim())}>{saving ? 'Saving…' : 'Save note & owner'}</button>
            </div>
          </form>
          <section className="mt-6 border-t border-[var(--line)] pt-5" aria-labelledby="exception-history-title">
            <h4 id="exception-history-title" className="text-sm font-semibold">Decision history</h4>
            {selected.activities.length ? <ol className="mt-4 space-y-4">{[...selected.activities].reverse().map((activity) => <li key={activity.id} className="border-l-2 border-[var(--line)] pl-4"><p className="text-sm font-semibold">{activityLabels[activity.type] ?? activity.type}</p>{activity.note ? <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{activity.note}</p> : null}<p className="mt-1 text-xs text-[var(--muted)]">{activity.assignee ?? 'Unassigned'} · {formatDateTime(activity.created_at)}</p></li>)}</ol> : <p className="mt-3 text-xs leading-relaxed text-[var(--muted)]">No operator decisions recorded yet. Start work or add a note to create the first entry.</p>}
          </section>
        </div>
      </section> : null}
    </div> : null}
  </main>
}
