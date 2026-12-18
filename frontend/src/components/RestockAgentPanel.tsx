import { useState } from 'react'
import { ArrowRight, Check, Play, Send, ShieldCheck, Sparkles, Truck, X } from 'lucide-react'
import { humanize, readableText } from '../lib/displayText'
import { formatDuration, formatMoney, formatTime } from '../lib/format'
import type { AgentRunOut, AskAgentResponse, AutopilotConfigOut, RestockRecommendationOut } from '../lib/types'

interface RestockAgentPanelProps {
  recommendations: RestockRecommendationOut[]
  agentRuns: AgentRunOut[]
  autopilot: AutopilotConfigOut
  busy: boolean
  onRunAgent: () => void
  onApprove: (recId: string, quantity?: number, sourceId?: string) => void
  onDismiss: (recId: string) => void
  onToggleAutopilot: (enabled: boolean, maxCost: number) => void
  onAskAgent: (question: string) => Promise<AskAgentResponse | null>
  onOpenShipment: (shipmentId: string) => void
}

export function RestockAgentPanel({ recommendations, agentRuns, autopilot, busy, onRunAgent, onApprove, onDismiss, onToggleAutopilot, onAskAgent, onOpenShipment }: RestockAgentPanelProps) {
  const [qtyEdits, setQtyEdits] = useState<Record<string, number>>({})
  const [sourceEdits, setSourceEdits] = useState<Record<string, string>>({})
  const [maxCostInput, setMaxCostInput] = useState(autopilot.autopilot_max_cost)
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [answer, setAnswer] = useState<AskAgentResponse | null>(null)
  const pending = recommendations.filter((recommendation) => recommendation.status === 'pending')
  const history = recommendations.filter((recommendation) => recommendation.status !== 'pending').slice(0, 5)
  const latestRun = agentRuns[0]
  const ask = async (value: string) => {
    if (!value.trim()) return
    setAsking(true)
    try { const result = await onAskAgent(value.trim()); if (result) setAnswer(result) } finally { setAsking(false) }
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section className="surface-card p-5" aria-labelledby="restocking-title">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-[var(--blue)]" /><h2 id="restocking-title" className="section-title">Restocking assistant</h2></div><p className="section-description">Review suggested orders before stock runs low.</p></div><button type="button" className="secondary-button" disabled={busy} onClick={onRunAgent}><Play className="h-3.5 w-3.5" /> {busy ? 'Checking stock…' : 'Check stock'}</button></div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border border-[var(--line)] bg-[var(--surface-soft)] p-3">
          <label className="flex items-center gap-2 text-[13px] font-semibold"><input type="checkbox" aria-label="Enable Autopilot" checked={autopilot.autopilot_enabled} disabled={busy} onChange={(event) => onToggleAutopilot(event.target.checked, maxCostInput)} className="h-4 w-4 accent-[var(--accent)]" /><ShieldCheck className="h-4 w-4 text-[var(--green)]" />Restock automatically</label>
          <label className="flex items-center gap-2 text-xs text-[var(--muted)]">Up to <span className="inline-flex items-center border border-[var(--line-strong)] bg-white px-2 py-1 text-[var(--text)]">$<input type="number" aria-label="Autopilot max spend" min={1000} max={100000} step={1000} value={maxCostInput} onChange={(event) => setMaxCostInput(Number(event.target.value) || 15000)} onBlur={() => { if (autopilot.autopilot_enabled) onToggleAutopilot(true, maxCostInput) }} className="ml-1 w-20 border-0 bg-transparent outline-none" /></span></label>
        </div>
      </section>

      <section className="surface-card p-5" aria-labelledby="restock-suggestions-title">
        <h2 id="restock-suggestions-title" className="section-title">Suggested restocks <span className="font-normal text-[var(--muted)]">{pending.length}</span></h2>
        <p className="section-description">Choose a source and quantity, then approve the delivery.</p>
        <div className="mt-4 space-y-3">{pending.map((recommendation) => {
          const quantity = qtyEdits[recommendation.id] ?? recommendation.recommended_qty
          const source = sourceEdits[recommendation.id] ?? recommendation.source_id
          const options = recommendation.alternatives.length ? recommendation.alternatives : [{ source_type: recommendation.source_type, source_id: recommendation.source_id, source_name: recommendation.source_name, estimated_cost: recommendation.estimated_cost, estimated_eta_minutes: recommendation.estimated_eta_minutes, reliability_score: recommendation.confidence_score, score: recommendation.confidence_score, note: '' }]
          const selectedOption = options.find((option) => option.source_id === source) ?? options[0]
          return <article key={recommendation.id} className="soft-card p-4">
            <div className="flex items-start justify-between gap-3"><div><h3 className="text-sm font-semibold">{recommendation.hub_name}</h3><p className="mt-1 text-xs text-[var(--muted)]">{recommendation.sku_name}</p></div><span className={`status-pill ${recommendation.urgency === 'critical' ? 'status-at_risk' : 'status-silent'}`}>{recommendation.urgency === 'critical' ? 'Urgent' : recommendation.urgency === 'high' ? 'Restock soon' : 'Review suggested order'}</span></div>
            <p className="mt-3 text-xs leading-relaxed text-[var(--muted)]">{readableText(recommendation.rationale)}</p>
            <div className="mt-3 flex flex-wrap gap-3 text-xs text-[var(--muted)]"><span>{Math.round(recommendation.stockout_probability * 100)}% chance of running out</span><span>About {formatMoney(recommendation.estimated_cost)}</span><span>{formatDuration(recommendation.estimated_eta_minutes)} travel</span></div>
            <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_100px]"><label className="field-label">Deliver from<select aria-label={`Source for ${recommendation.hub_name} ${recommendation.sku_name}`} className="select-field" value={source} onChange={(event) => setSourceEdits((previous) => ({ ...previous, [recommendation.id]: event.target.value }))}>{options.map((option) => <option key={option.source_id} value={option.source_id}>{option.source_name}</option>)}</select></label><label className="field-label">Quantity<input type="number" aria-label={`Quantity for ${recommendation.hub_name} ${recommendation.sku_name}`} className="text-field" min={10} max={5000} step={5} value={quantity} onChange={(event) => setQtyEdits((previous) => ({ ...previous, [recommendation.id]: Math.max(1, Number(event.target.value) || recommendation.recommended_qty) }))} /></label></div>
            {selectedOption ? <p className="mt-3 rounded-xl bg-[var(--blue-soft)] p-3 text-xs leading-relaxed text-[var(--muted)]">{selectedOption.source_name}: about {formatMoney(selectedOption.estimated_cost)}, {formatDuration(selectedOption.estimated_eta_minutes)} travel, {Math.round(selectedOption.reliability_score * 100)}% current dispatch reliability. {readableText(selectedOption.note)}</p> : null}
            {options.length > 1 ? <details className="mt-3 text-xs"><summary className="cursor-pointer font-semibold text-[var(--blue-dark)]">Compare {options.length} sourcing options</summary><div className="mt-2 space-y-2">{options.map((option) => <div key={option.source_id} className="rounded-lg bg-[var(--surface-soft)] p-3 text-[var(--muted)]"><span className="font-semibold text-[var(--text)]">{option.source_name}</span> · {formatMoney(option.estimated_cost)} · {formatDuration(option.estimated_eta_minutes)} · {Math.round(option.reliability_score * 100)}% current reliability</div>)}</div></details> : null}
            <div className="mt-4 flex justify-end gap-2"><button type="button" className="quiet-button" disabled={busy} onClick={() => onDismiss(recommendation.id)}><X className="h-4 w-4" />Not needed</button><button type="button" className="primary-button" disabled={busy} onClick={() => onApprove(recommendation.id, quantity, source)}><Check className="h-4 w-4" />Approve restock</button></div>
          </article>
        })}</div>
        {pending.length === 0 ? <div className="mt-4 border border-[var(--green)] bg-[var(--green-soft)] p-4 text-xs leading-relaxed text-[var(--green)]">No restocks are waiting for approval. Check stock after a delay or demand change to see new suggestions.</div> : null}
        {history.length ? <div className="mt-5 border-t border-[var(--line)] pt-4"><h3 className="text-xs font-semibold">Recent restocks</h3><div className="mt-3 space-y-3">{history.map((recommendation) => <div key={recommendation.id} className="flex items-start justify-between gap-2 text-xs"><div><div className="font-semibold">{recommendation.hub_name}</div><div className="mt-1 text-[var(--muted)]">{recommendation.recommended_qty} {recommendation.sku_name} · {humanize(recommendation.status)}</div></div>{recommendation.dispatched_shipment_id ? <button type="button" onClick={() => onOpenShipment(recommendation.dispatched_shipment_id!)} className="text-link flex shrink-0 items-center gap-1"><Truck className="h-3.5 w-3.5" />View delivery</button> : null}</div>)}</div></div> : null}
      </section>

      <section className="surface-card p-5" aria-labelledby="restock-answer-title">
        <h2 id="restock-answer-title" className="section-title">Latest stock review</h2>
        {latestRun ? <div className="mt-3"><p className="text-xs leading-relaxed text-[var(--muted)]">{readableText(latestRun.summary)}</p>{latestRun.steps.length ? <ol className="mt-4 space-y-3">{latestRun.steps.map((step, index) => <li key={`${step.phase}-${index}`} className="flex gap-3 text-xs"><span className="font-semibold text-[var(--blue-dark)]">{step.phase}</span><span className="text-[var(--muted)]">{readableText(step.detail)}</span></li>)}</ol> : null}<div className="mt-3 flex flex-wrap gap-2 text-xs"><span className="status-pill status-silent">{latestRun.recommendations_created} suggestions</span>{latestRun.auto_dispatched_count > 0 ? <span className="status-pill status-on_time">{latestRun.auto_dispatched_count} sent automatically</span> : null}<span className="ml-auto text-[var(--muted)]">{formatTime(latestRun.created_at)}</span></div></div> : <p className="section-description">Run a stock check to review low-stock products and delivery risks.</p>}
        <form className="mt-5" onSubmit={(event) => { event.preventDefault(); void ask(question) }}>
          <label htmlFor="stock-question" className="text-[13px] font-semibold">Ask about your stock</label>
          <div className="mt-2 flex gap-2"><input id="stock-question" aria-label="Ask Ops Agent" className="text-field" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Which warehouse needs stock first?" /><button type="submit" aria-label="Ask about stock" className="primary-button !px-3" disabled={asking || !question.trim()}><Send className="h-4 w-4" /></button></div>
        </form>
        <div className="mt-2 flex flex-wrap gap-2">{['Which warehouse runs out first?', 'What if Mysuru mill is unavailable?'].map((preset) => <button type="button" key={preset} className="quiet-button !min-h-8 !justify-start !px-2 !py-1 !text-xs" onClick={() => { setQuestion(preset); void ask(preset) }}>{preset}<ArrowRight className="h-3 w-3" /></button>)}</div>
        {answer ? <div className="mt-3 border border-[var(--accent)] bg-[var(--accent-soft)] p-4 text-[13px] leading-relaxed text-[var(--text)]">{readableText(answer.answer)}</div> : null}
      </section>
    </div>
  )
}
