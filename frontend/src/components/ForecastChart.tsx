import { PackageCheck, TrendingDown } from 'lucide-react'
import { readableRisk } from '../lib/displayText'
import { formatDateTime, formatDuration } from '../lib/format'
import type { InventoryItemOut } from '../lib/types'

const CHART_W = 560
const CHART_H = 210
const PAD_L = 46
const PAD_R = 20
const PAD_T = 18
const PAD_B = 28

export function ForecastChart({ item }: { item: InventoryItemOut | null }) {
  if (!item) return <section className="surface-card flex min-h-64 items-center justify-center p-6 text-sm text-[var(--muted)]">Choose a product to see its stock forecast.</section>
  const curve = item.forecast.forecast_curve
  const plotW = CHART_W - PAD_L - PAD_R
  const plotH = CHART_H - PAD_T - PAD_B
  const maxHour = Math.max(1, curve[curve.length - 1]?.hour_offset ?? 48)
  const maxY = Math.max(50, item.safety_stock * 1.3, item.reorder_point * 1.25, ...curve.map((point) => Math.max(point.p50_stock, point.p90_stock))) * 1.1
  const toX = (hour: number) => PAD_L + (hour / maxHour) * plotW
  const toY = (value: number) => PAD_T + plotH - (Math.max(0, value) / maxY) * plotH
  const expectedPoints = curve.map((point) => `${toX(point.hour_offset).toFixed(1)},${toY(point.p50_stock).toFixed(1)}`).join(' ')
  const stressPoints = curve.map((point) => `${toX(point.hour_offset).toFixed(1)},${toY(point.p90_stock).toFixed(1)}`).join(' ')
  const bandPoints = [...curve.map((point) => `${toX(point.hour_offset).toFixed(1)},${toY(point.p50_stock).toFixed(1)}`), ...[...curve].reverse().map((point) => `${toX(point.hour_offset).toFixed(1)},${toY(point.p90_stock).toFixed(1)}`)].join(' ')
  const reorderY = toY(curve[0]?.reorder_point ?? item.reorder_point)
  const safetyY = toY(curve[0]?.safety_stock ?? item.safety_stock)
  const risk = Math.round(item.forecast.stockout_probability * 100)
  return (
    <section className="surface-card p-5" aria-labelledby="forecast-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><div className="flex items-center gap-2"><TrendingDown className="h-4 w-4 text-[var(--muted)]" /><h2 id="forecast-title" className="section-title">Stock forecast</h2></div><p className="section-description">{item.sku_name} · {item.hub_name}</p></div>
        <span className={`status-pill ${risk >= 65 ? 'status-at_risk' : risk >= 35 ? 'status-silent' : 'status-on_time'}`}>{risk}% chance of running out</span>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3">
        <div className="soft-card p-3"><div className="detail-label">Available now</div><div className="detail-value">{item.available.toFixed(0)} {item.unit}</div></div>
        <div className="soft-card p-3"><div className="detail-label">Stock lasts about</div><div className="detail-value">{formatDuration(item.forecast.runway_hours * 60)}</div></div>
        <div className="soft-card p-3"><div className="detail-label">Expected daily use</div><div className="detail-value">{item.forecast.effective_daily_burn.toFixed(0)} {item.unit}</div></div>
      </div>
      <div className="mt-4">
        <svg viewBox={`0 0 ${CHART_W} ${CHART_H}`} className="h-52 w-full" role="img" aria-label={`Stock forecast for ${item.sku_name} at ${item.hub_name}`}>
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
            const value = maxY * fraction
            const y = toY(value)
            return <g key={fraction}><line x1={PAD_L} y1={y} x2={CHART_W - PAD_R} y2={y} stroke="#deded8" /><text x={PAD_L - 7} y={y + 3} textAnchor="end" fill="#6d6d66" fontSize="10">{Math.round(value)}</text></g>
          })}
          <line x1={PAD_L} y1={reorderY} x2={CHART_W - PAD_R} y2={reorderY} stroke="#916119" strokeDasharray="4 4" />
          <text x={CHART_W - PAD_R} y={reorderY - 5} textAnchor="end" fill="#916119" fontSize="10">Time to restock</text>
          <line x1={PAD_L} y1={safetyY} x2={CHART_W - PAD_R} y2={safetyY} stroke="#d63b27" strokeDasharray="3 3" />
          <text x={PAD_L + 3} y={safetyY - 5} fill="#d63b27" fontSize="10">Minimum stock</text>
          {curve.length > 1 ? <polygon points={bandPoints} fill="rgba(240,68,46,0.08)" /> : null}
          {curve.length > 1 ? <polyline fill="none" stroke="#11110f" strokeWidth="1.5" strokeDasharray="4 3" points={stressPoints} /> : null}
          {curve.length > 1 ? <polyline fill="none" stroke="#f0442e" strokeWidth="3" strokeLinejoin="miter" points={expectedPoints} /> : null}
          {curve.map((point) => {
            const x = toX(point.hour_offset)
            const y = toY(point.p50_stock)
            return <g key={point.hour_offset}><rect x={x - (point.inbound_arrival_units > 0 ? 4 : 2.5)} y={y - (point.inbound_arrival_units > 0 ? 4 : 2.5)} width={point.inbound_arrival_units > 0 ? 8 : 5} height={point.inbound_arrival_units > 0 ? 8 : 5} fill={point.inbound_arrival_units > 0 ? '#397258' : '#f0442e'} stroke="#fff" strokeWidth="1.5" />{point.inbound_arrival_units > 0 ? <text x={x} y={Math.max(PAD_T + 8, y - 8)} textAnchor="middle" fill="#397258" fontSize="10">+{Math.round(point.inbound_arrival_units)}</text> : null}<text x={x} y={CHART_H - 8} textAnchor="middle" fill="#6d6d66" fontSize="10">{point.label === 'Now' ? 'Now' : point.label.replace('+', '')}</text></g>
          })}
        </svg>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-[var(--muted)]"><span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[var(--accent)]" />Expected stock</span><span className="flex items-center gap-1.5"><span className="w-4 border-t border-dashed border-[var(--ink)]" />If demand is higher</span><span className="flex items-center gap-1.5"><span className="h-2 w-2 bg-[var(--green)]" />Incoming stock</span></div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-4 text-xs">
        {item.forecast.risk_drivers.length ? item.forecast.risk_drivers.map((driver, index) => <span key={index} className="border border-[var(--line)] bg-[var(--amber-soft)] px-3 py-2 leading-relaxed text-[var(--amber)]">{readableRisk(driver)}</span>) : <span className="flex items-center gap-1.5 text-[var(--green)]"><PackageCheck className="h-4 w-4" />Current and incoming stock should cover expected demand.</span>}
        {item.forecast.predicted_stockout_at ? <span className="ml-auto text-[var(--red)]">May run out {formatDateTime(item.forecast.predicted_stockout_at)}</span> : null}
      </div>
    </section>
  )
}
