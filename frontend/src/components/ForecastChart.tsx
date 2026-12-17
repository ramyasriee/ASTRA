import { AlertTriangle, PackageCheck, TrendingDown } from 'lucide-react'
import { formatUtcTime } from '../lib/format'
import type { InventoryItemOut } from '../lib/types'

interface ForecastChartProps {
  item: InventoryItemOut | null
}

const CHART_W = 560
const CHART_H = 210
const PAD_L = 46
const PAD_R = 20
const PAD_T = 18
const PAD_B = 28

export function ForecastChart({ item }: ForecastChartProps) {
  if (!item) {
    return (
      <div className="manila-card flex h-64 items-center justify-center rounded-lg p-4 text-xs text-[#5C5248]">
        Select a Hub × SKU row above to inspect its P50/P90 depletion forecast curve.
      </div>
    )
  }

  const curve = item.forecast.forecast_curve
  const plotW = CHART_W - PAD_L - PAD_R
  const plotH = CHART_H - PAD_T - PAD_B
  const maxHour = Math.max(1, curve[curve.length - 1]?.hour_offset ?? 48)
  const maxY = Math.max(
    50,
    item.safety_stock * 1.3,
    item.reorder_point * 1.25,
    ...curve.map((p) => Math.max(p.p50_stock, p.p90_stock))
  ) * 1.1

  const toX = (h: number) => PAD_L + (h / maxHour) * plotW
  const toY = (val: number) => PAD_T + plotH - (Math.max(0, val) / maxY) * plotH

  const p50Points = curve.map((p) => `${toX(p.hour_offset).toFixed(1)},${toY(p.p50_stock).toFixed(1)}`).join(' ')
  const p90Points = curve.map((p) => `${toX(p.hour_offset).toFixed(1)},${toY(p.p90_stock).toFixed(1)}`).join(' ')
  const bandPoints = [
    ...curve.map((p) => `${toX(p.hour_offset).toFixed(1)},${toY(p.p50_stock).toFixed(1)}`),
    ...[...curve].reverse().map((p) => `${toX(p.hour_offset).toFixed(1)},${toY(p.p90_stock).toFixed(1)}`),
  ].join(' ')

  const safetyVal = curve[0]?.safety_stock ?? item.safety_stock
  const reorderVal = curve[0]?.reorder_point ?? item.reorder_point
  const safetyY = toY(safetyVal)
  const reorderY = toY(reorderVal)

  return (
    <section className="manila-card rounded-lg p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <TrendingDown className="h-4 w-4 text-[#3A3128]" />
            <h3 className="font-mono text-xs font-extrabold uppercase tracking-wider text-[#1E1B18]">
              48h Inventory Runway Forecast — {item.hub_name}
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-[#5C5248]">
            {item.sku_name} ({item.sku_id}) · Effective burn{' '}
            <span className="font-mono font-bold text-[#1E1B18]">
              {item.forecast.effective_daily_burn.toFixed(0)} {item.unit}/day
            </span>{' '}
            (±{item.forecast.demand_volatility_daily.toFixed(0)} σ)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <span className="rounded border border-[#C7B083] bg-[#F6F1E7] px-2 py-0.5 font-bold text-[#1E1B18]">
            Runway: {item.forecast.runway_hours.toFixed(1)}h
          </span>
          <span
            className={`rounded px-2 py-0.5 font-bold ${
              item.forecast.stockout_probability >= 0.65
                ? 'border border-red-800 bg-red-100 text-red-900'
                : item.forecast.stockout_probability >= 0.35
                  ? 'border border-amber-700 bg-amber-100 text-amber-900'
                  : 'border border-emerald-700 bg-emerald-100 text-emerald-900'
            }`}
          >
            Stockout Prob: {Math.round(item.forecast.stockout_probability * 100)}%
          </span>
        </div>
      </div>

      <div className="mt-3 rounded border border-[#D4BC8B] bg-[#F6F1E7] p-2">
        <svg
          viewBox={`0 0 ${CHART_W} ${CHART_H}`}
          className="h-48 w-full"
          role="img"
          aria-label={`Forecast curve for ${item.hub_id} ${item.sku_id}`}
        >
          {/* Horizontal grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const val = maxY * frac
            const y = toY(val)
            return (
              <g key={frac}>
                <line
                  x1={PAD_L}
                  y1={y}
                  x2={CHART_W - PAD_R}
                  y2={y}
                  stroke="#E4D6BA"
                  strokeWidth="1"
                />
                <text
                  x={PAD_L - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-[#6E532C] font-mono text-[9px]"
                >
                  {Math.round(val)}
                </text>
              </g>
            )
          })}

          {/* Reorder point dashed line */}
          <line
            x1={PAD_L}
            y1={reorderY}
            x2={CHART_W - PAD_R}
            y2={reorderY}
            stroke="#D97706"
            strokeWidth="1.2"
            strokeDasharray="5 4"
          />
          <text
            x={CHART_W - PAD_R - 2}
            y={reorderY - 4}
            textAnchor="end"
            className="fill-amber-800 font-mono text-[9px] font-bold"
          >
            Reorder ({Math.round(reorderVal)})
          </text>

          {/* Safety stock dashed line */}
          <line
            x1={PAD_L}
            y1={safetyY}
            x2={CHART_W - PAD_R}
            y2={safetyY}
            stroke="#B91C1C"
            strokeWidth="1.2"
            strokeDasharray="3 3"
          />
          <text
            x={PAD_L + 4}
            y={safetyY - 4}
            textAnchor="start"
            className="fill-red-800 font-mono text-[9px] font-bold"
          >
            Safety ({Math.round(safetyVal)})
          </text>

          {/* P50 <-> P90 shaded confidence envelope */}
          {curve.length > 1 && <polygon points={bandPoints} fill="rgba(180, 83, 9, 0.14)" />}

          {/* P90 stress curve */}
          {curve.length > 1 && (
            <polyline
              fill="none"
              stroke="#B45309"
              strokeWidth="1.8"
              strokeDasharray="4 3"
              points={p90Points}
            />
          )}

          {/* P50 expected curve */}
          {curve.length > 1 && (
            <polyline
              fill="none"
              stroke="#1E1B18"
              strokeWidth="2.5"
              strokeLinejoin="round"
              points={p50Points}
            />
          )}

          {/* Data nodes + inbound arrival highlights */}
          {curve.map((pt) => {
            const cx = toX(pt.hour_offset)
            const cy = toY(pt.p50_stock)
            const hasArrival = pt.inbound_arrival_units > 0
            return (
              <g key={pt.hour_offset}>
                <circle
                  cx={cx}
                  cy={cy}
                  r={hasArrival ? 4.5 : 2.5}
                  fill={hasArrival ? '#15803D' : '#1E1B18'}
                  stroke="#F6F1E7"
                  strokeWidth="1"
                />
                {hasArrival && (
                  <text
                    x={cx}
                    y={Math.max(PAD_T + 10, cy - 8)}
                    textAnchor="middle"
                    className="fill-emerald-800 font-mono text-[9px] font-bold"
                  >
                    +{Math.round(pt.inbound_arrival_units)}
                  </text>
                )}
                <text
                  x={cx}
                  y={CHART_H - 8}
                  textAnchor="middle"
                  className="fill-[#5C5248] font-mono text-[9px]"
                >
                  {pt.label}
                </text>
              </g>
            )
          })}
        </svg>

        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 border-t border-[#E4D6BA] pt-1.5 text-[10px] text-[#5C5248]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-1 font-mono font-bold text-[#1E1B18]">
              <span className="inline-block h-0.5 w-3 bg-[#1E1B18]" /> P50 Expected
            </span>
            <span className="flex items-center gap-1 font-mono text-amber-800">
              <span className="inline-block h-0.5 w-3 border-t-2 border-dashed border-amber-700" /> P90 Demand Stress
            </span>
            <span className="flex items-center gap-1 font-mono text-emerald-800">
              <span className="inline-block h-2 w-2 rounded-full bg-emerald-700" /> Inbound CP1 Arrival
            </span>
          </div>
          {item.forecast.predicted_stockout_at && (
            <span className="font-mono font-bold text-red-800">
              Predicted stockout: {formatUtcTime(item.forecast.predicted_stockout_at)}
            </span>
          )}
        </div>
      </div>

      {/* Causal Risk Drivers */}
      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px]">
        {item.forecast.risk_drivers.length > 0 ? (
          item.forecast.risk_drivers.map((driver, idx) => (
            <span
              key={idx}
              className="flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2 py-0.5 font-medium text-red-900"
            >
              <AlertTriangle className="h-3 w-3 shrink-0" />
              {driver}
            </span>
          ))
        ) : (
          <span className="flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-900">
            <PackageCheck className="h-3 w-3 shrink-0" />
            Stock and inbound CP1 shipments cover 48h demand cleanly.
          </span>
        )}
      </div>
    </section>
  )
}
