import { useState } from 'react'
import {
  Bot,
  Check,
  Play,
  Send,
  ShieldCheck,
  Sparkles,
  Truck,
  XCircle,
} from 'lucide-react'
import { formatUtcTime } from '../lib/format'
import type {
  AgentRunOut,
  AskAgentResponse,
  AutopilotConfigOut,
  RestockRecommendationOut,
} from '../lib/types'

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

function urgencyClass(urgency: string): string {
  if (urgency === 'critical') return 'stamp-alert'
  if (urgency === 'high') return 'border border-amber-700 bg-amber-100 text-amber-900'
  return 'border border-stone-600 bg-stone-200 text-stone-900'
}

export function RestockAgentPanel({
  recommendations,
  agentRuns,
  autopilot,
  busy,
  onRunAgent,
  onApprove,
  onDismiss,
  onToggleAutopilot,
  onAskAgent,
  onOpenShipment,
}: RestockAgentPanelProps) {
  const [qtyEdits, setQtyEdits] = useState<Record<string, number>>({})
  const [sourceEdits, setSourceEdits] = useState<Record<string, string>>({})
  const [maxCostInput, setMaxCostInput] = useState<number>(autopilot.autopilot_max_cost)
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [qaResult, setQaResult] = useState<AskAgentResponse | null>(null)

  const pendingRecs = recommendations.filter((r) => r.status === 'pending')
  const historyRecs = recommendations.filter((r) => r.status !== 'pending').slice(0, 5)
  const latestRun = agentRuns[0] ?? null

  const handleAskSubmit = async (q: string) => {
    const trimmed = q.trim()
    if (!trimmed) return
    setAsking(true)
    try {
      const res = await onAskAgent(trimmed)
      if (res) setQaResult(res)
    } finally {
      setAsking(false)
    }
  }

  return (
    <section className="flex h-full flex-col gap-3 overflow-y-auto">
      {/* Autopilot Guardrail & Agent Trigger Card */}
      <div className="manila-card rounded-lg p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-[#1E1B18]" />
            <h3 className="font-mono text-xs font-extrabold uppercase tracking-wider text-[#1E1B18]">
              Hybrid Restock Agent
            </h3>
            <span className="rounded border border-[#C7B083] bg-[#F6F1E7] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#6E532C]">
              {autopilot.llm_provider_configured
                ? `LLM: ${autopilot.llm_provider_configured.toUpperCase()}`
                : 'Deterministic Core'}
            </span>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onRunAgent}
            className="flex cursor-pointer items-center gap-1 rounded border border-[#1E1B18] bg-[#1E1B18] px-2.5 py-1 text-[11px] font-bold text-[#F6F1E7] transition hover:bg-[#3A3128] disabled:opacity-50"
          >
            <Play className="h-3 w-3" /> Run Agent Cycle
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded border border-[#D4BC8B] bg-[#F6F1E7] px-2.5 py-2 text-xs">
          <label className="flex cursor-pointer items-center gap-2 font-bold text-[#1E1B18]">
            <input
              type="checkbox"
              aria-label="Enable Autopilot"
              checked={autopilot.autopilot_enabled}
              disabled={busy}
              onChange={(e) => onToggleAutopilot(e.target.checked, maxCostInput)}
              className="h-4 w-4 accent-[#1E1B18]"
            />
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-800" />
            <span>Autopilot Guardrail</span>
          </label>

          <label className="flex items-center gap-1.5 font-mono text-[11px] text-[#5C5248]">
            <span>Max Spend $</span>
            <input
              type="number"
              aria-label="Autopilot max spend"
              min={1000}
              max={100000}
              step={1000}
              value={maxCostInput}
              onChange={(e) => setMaxCostInput(Number(e.target.value) || 15000)}
              onBlur={() => {
                if (autopilot.autopilot_enabled) {
                  onToggleAutopilot(true, maxCostInput)
                }
              }}
              className="w-20 rounded border border-[#B99E6B] bg-white px-1.5 py-0.5 font-mono font-bold text-[#1E1B18]"
            />
          </label>
        </div>
      </div>

      {/* Pending Recommendations Queue */}
      <div className="manila-card rounded-lg p-3">
        <div className="mb-2 flex items-center justify-between">
          <h4 className="font-mono text-xs font-extrabold uppercase tracking-wider text-[#3A3128]">
            Restock Queue ({pendingRecs.length} Pending)
          </h4>
        </div>

        <div className="space-y-2.5">
          {pendingRecs.map((rec) => {
            const editedQty = qtyEdits[rec.id] ?? rec.recommended_qty
            const editedSource = sourceEdits[rec.id] ?? rec.source_id
            return (
              <div
                key={rec.id}
                className="rounded border border-[#C7B083] bg-[#F6F1E7] p-2.5 text-xs shadow-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[11px] font-black text-[#1E1B18]">{rec.id}</span>
                      <span className="font-bold text-[#1E1B18]">{rec.hub_name}</span>
                    </div>
                    <div className="text-[11px] font-semibold text-[#5C5248]">{rec.sku_name}</div>
                  </div>
                  <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${urgencyClass(rec.urgency)}`}>
                    {rec.urgency} · {Math.round(rec.stockout_probability * 100)}%
                  </span>
                </div>

                <p className="mt-1.5 text-[11px] leading-relaxed text-[#3A3128]">{rec.rationale}</p>

                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="text-[10px] font-bold uppercase text-[#5C5248]">
                    Source Route
                    <select
                      aria-label={`Source for ${rec.id}`}
                      value={editedSource}
                      onChange={(e) =>
                        setSourceEdits((prev) => ({ ...prev, [rec.id]: e.target.value }))
                      }
                      className="mt-0.5 w-full rounded border border-[#B99E6B] bg-white px-2 py-1 font-mono text-[11px] font-semibold text-[#1E1B18]"
                    >
                      {(rec.alternatives.length > 0
                        ? rec.alternatives
                        : [
                            {
                              source_type: rec.source_type,
                              source_id: rec.source_id,
                              source_name: rec.source_name,
                              estimated_cost: rec.estimated_cost,
                              estimated_eta_minutes: rec.estimated_eta_minutes,
                              reliability_score: rec.confidence_score,
                              score: rec.confidence_score,
                              note: '',
                            },
                          ]
                      ).map((alt) => (
                        <option key={alt.source_id} value={alt.source_id}>
                          {alt.source_type === 'hub_transfer' ? '[TRANSFER] ' : '[SUPPLIER] '}
                          {alt.source_name} ({alt.estimated_eta_minutes}m · ${Math.round(alt.estimated_cost)})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="text-[10px] font-bold uppercase text-[#5C5248]">
                    Reorder Qty
                    <input
                      type="number"
                      aria-label={`Quantity for ${rec.id}`}
                      min={10}
                      max={5000}
                      step={5}
                      value={editedQty}
                      onChange={(e) =>
                        setQtyEdits((prev) => ({
                          ...prev,
                          [rec.id]: Math.max(1, Number(e.target.value) || rec.recommended_qty),
                        }))
                      }
                      className="mt-0.5 w-full rounded border border-[#B99E6B] bg-white px-2 py-1 font-mono text-[11px] font-bold text-[#1E1B18]"
                    />
                  </label>
                </div>

                <div className="mt-2.5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onDismiss(rec.id)}
                    className="flex cursor-pointer items-center gap-1 rounded border border-[#B99E6B] bg-white px-2.5 py-1 text-[11px] font-bold text-[#5C5248] hover:bg-[#EFE5D1] disabled:opacity-50"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Dismiss
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onApprove(rec.id, editedQty, editedSource)}
                    className="flex cursor-pointer items-center gap-1 rounded border border-emerald-900 bg-emerald-700 px-3 py-1 text-[11px] font-bold text-white transition hover:bg-emerald-800 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" /> Approve &amp; Dispatch
                  </button>
                </div>
              </div>
            )
          })}

          {pendingRecs.length === 0 && (
            <div className="rounded border border-dashed border-[#C7B083] bg-[#F6F1E7] p-4 text-center text-xs text-[#5C5248]">
              No pending restock orders. Trigger a delay or demand surge to watch the agent respond.
            </div>
          )}
        </div>

        {/* Dispatched / Resolved History */}
        {historyRecs.length > 0 && (
          <div className="mt-3 border-t border-[#D4BC8B] pt-2">
            <div className="mb-1.5 font-mono text-[10px] font-bold uppercase text-[#5C5248]">
              Recent Actions
            </div>
            <div className="space-y-1">
              {historyRecs.map((rec) => (
                <div
                  key={rec.id}
                  className="flex items-center justify-between rounded border border-[#DFC99B] bg-[#F6F1E7] px-2 py-1 text-[11px]"
                >
                  <span className="truncate font-semibold text-[#1E1B18]">
                    {rec.id}: {rec.recommended_qty} {rec.sku_id} → {rec.hub_id} ({rec.status})
                  </span>
                  {rec.dispatched_shipment_id && (
                    <button
                      type="button"
                      onClick={() => onOpenShipment(rec.dispatched_shipment_id!)}
                      className="ml-2 flex shrink-0 cursor-pointer items-center gap-1 font-mono text-[10px] font-bold text-sky-800 underline hover:text-sky-950"
                    >
                      <Truck className="h-3 w-3" /> {rec.dispatched_shipment_id}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Reasoning Trace + Ask Ops Agent */}
      <div className="manila-card rounded-lg p-3">
        <div className="flex items-center justify-between">
          <h4 className="flex items-center gap-1.5 font-mono text-xs font-extrabold uppercase tracking-wider text-[#3A3128]">
            <Sparkles className="h-3.5 w-3.5" /> Agent Trace &amp; What-If Ops
          </h4>
          {latestRun && (
            <span className="font-mono text-[10px] text-[#6E532C]">
              {latestRun.id} · {formatUtcTime(latestRun.created_at)}
            </span>
          )}
        </div>

        {latestRun && (
          <div className="mt-2 space-y-1 rounded border border-[#D4BC8B] bg-[#F6F1E7] p-2 text-[11px]">
            {latestRun.steps.map((step, i) => (
              <div key={i} className="flex items-start gap-2">
                <span className="shrink-0 rounded bg-[#1E1B18] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-[#F6F1E7]">
                  {step.phase}
                </span>
                <span className="text-[#3A3128]">{step.detail}</span>
              </div>
            ))}
          </div>
        )}

        <form
          className="mt-2.5 flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            void handleAskSubmit(question)
          }}
        >
          <input
            type="text"
            aria-label="Ask Ops Agent"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask Ops Agent (e.g. What if Mysuru mill stalls?)"
            className="flex-1 rounded border border-[#B99E6B] bg-[#F6F1E7] px-2.5 py-1.5 text-xs text-[#1E1B18] placeholder:text-[#8A7B68] focus:border-[#1E1B18] focus:outline-none"
          />
          <button
            type="submit"
            disabled={asking || !question.trim()}
            className="flex cursor-pointer items-center gap-1 rounded border border-[#1E1B18] bg-[#1E1B18] px-2.5 py-1.5 text-xs font-bold text-[#F6F1E7] hover:bg-[#3A3128] disabled:opacity-50"
          >
            <Send className="h-3 w-3" /> Ask
          </button>
        </form>

        <div className="mt-1.5 flex flex-wrap gap-1">
          {['Which hub stocks out first?', 'What if Mysuru mill goes offline?'].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setQuestion(preset)
                void handleAskSubmit(preset)
              }}
              className="cursor-pointer rounded border border-[#C7B083] bg-[#F6F1E7] px-2 py-0.5 text-[10px] font-semibold text-[#5C5248] hover:bg-[#E7D8B9]"
            >
              {preset}
            </button>
          ))}
        </div>

        {qaResult && (
          <div className="mt-2 rounded border border-[#B99E6B] bg-white/90 p-2.5 text-xs text-[#1E1B18]">
            <div className="mb-1 flex items-center justify-between font-mono text-[10px] font-bold text-[#6E532C]">
              <span>OPS BRIEF</span>
              <span>{qaResult.llm_used ? `LLM (${qaResult.provider})` : 'Deterministic Snapshot'}</span>
            </div>
            <p className="leading-relaxed">{qaResult.answer}</p>
          </div>
        )}
      </div>
    </section>
  )
}
