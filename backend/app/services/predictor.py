from datetime import datetime, timedelta
import math
from typing import Sequence

import numpy as np
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.schemas import (
    ForecastPoint,
    InventoryForecastOut,
)
from app.services.hubs import active_hub_ids
from app.models.tables import (
    DemandHistory,
    InventoryItem,
    SKU,
    Shipment,
    ShipmentInventoryLink,
    ensure_utc,
    utc_now,
)

INBOUND_RELIABILITY_WEIGHT: dict[str, float] = {
    "on_time": 1.0,
    "at_risk": 0.65,
    "silent": 0.25,
}

SILENT_RECOVERY_PENALTY_HOURS = 12.0
SERVICE_LEVEL_Z = 1.645  # 95% service level


def _normal_cdf(x: float) -> float:
    """Standard normal cumulative distribution function via math.erf."""
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def fit_holt_demand_forecast(
    history_units: Sequence[float],
    baseline_daily_burn: float,
    demand_multiplier: float = 1.0,
    alpha: float = 0.35,
    beta: float = 0.15,
) -> tuple[float, float]:
    """Fit Holt double exponential smoothing on 30-day history.

    Returns (effective_daily_burn, daily_volatility_sigma).
    """
    if len(history_units) < 2:
        daily = max(1.0, baseline_daily_burn * demand_multiplier)
        sigma = max(2.0, daily * 0.15)
        return daily, sigma

    series = np.asarray(history_units, dtype=np.float64)
    level = float(series[0])
    trend = float(series[1] - series[0]) * 0.5
    residuals: list[float] = []

    for idx in range(1, len(series)):
        forecast_val = max(1.0, level + trend)
        actual = float(series[idx])
        residuals.append(actual - forecast_val)
        next_level = alpha * actual + (1.0 - alpha) * (level + trend)
        next_trend = beta * (next_level - level) + (1.0 - beta) * trend
        level, trend = next_level, next_trend

    # Dampen trend projection to keep short-horizon forecasts realistic
    raw_daily = max(baseline_daily_burn * 0.6, level + 0.5 * trend)
    effective_daily = max(1.0, raw_daily * max(1.0, demand_multiplier))

    if len(residuals) >= 2:
        sigma_daily = float(np.std(np.asarray(residuals, dtype=np.float64), ddof=1))
    else:
        sigma_daily = effective_daily * 0.12
    sigma_daily = max(effective_daily * 0.08, sigma_daily * math.sqrt(max(1.0, demand_multiplier)))
    return round(effective_daily, 2), round(sigma_daily, 2)


def compute_dynamic_safety_stock(
    sigma_daily: float,
    lead_time_hours: float,
    static_safety_stock: float,
) -> float:
    """Blend configured floor with statistical safety stock z * sigma * sqrt(L_days)."""
    lead_days = max(0.1, lead_time_hours / 24.0)
    stat_buffer = SERVICE_LEVEL_Z * sigma_daily * math.sqrt(lead_days)
    return round(max(static_safety_stock, stat_buffer), 1)


def _inbound_arrival_and_weight(
    shipment: Shipment,
    now: datetime,
    horizon_hours: int,
) -> tuple[int, float, str | None]:
    """Return (arrival_hour, effective_weight, optional_driver_note) for an active shipment."""
    eta = ensure_utc(shipment.eta) or now
    hours_away = max(0.0, (eta - now).total_seconds() / 3600.0)
    status = shipment.status

    if status == "silent":
        hours_away += SILENT_RECOVERY_PENALTY_HOURS
        driver = f"{shipment.id} is SILENT (weighted at 25% + {int(SILENT_RECOVERY_PENALTY_HOURS)}h blind penalty)"
    elif status == "at_risk":
        driver = f"{shipment.id} is AT RISK (ETA delayed; weighted at 65%)"
    else:
        driver = None

    weight = INBOUND_RELIABILITY_WEIGHT.get(status, 0.5)
    arrival_hour = int(math.ceil(hours_away))
    if arrival_hour > horizon_hours:
        # Beyond forecast horizon: does not relieve short-term horizon risk
        return horizon_hours + 1, 0.0, f"{shipment.id} ETA exceeds {horizon_hours}h window"
    return min(horizon_hours, max(1, arrival_hour)), weight, driver


def build_inventory_forecast(
    item: InventoryItem,
    sku: SKU,
    history_units: Sequence[float],
    inbound_links: Sequence[tuple[ShipmentInventoryLink, Shipment]],
    now: datetime | None = None,
    horizon_hours: int = 48,
) -> InventoryForecastOut:
    """Compute probabilistic P50/P90 inventory depletion curves and stockout metrics."""
    ref_now = ensure_utc(now) or utc_now()
    available = max(0.0, float(item.on_hand) - float(item.reserved))

    effective_daily, sigma_daily = fit_holt_demand_forecast(
        history_units=history_units,
        baseline_daily_burn=float(item.daily_burn_baseline),
        demand_multiplier=float(item.demand_multiplier),
    )
    hourly_burn = effective_daily / 24.0
    sigma_hourly = sigma_daily / math.sqrt(24.0)
    dyn_safety = compute_dynamic_safety_stock(sigma_daily, float(sku.lead_time_hours), float(item.safety_stock))
    reorder_point = max(float(item.reorder_point), dyn_safety + hourly_burn * float(sku.lead_time_hours))

    # Map active inbound shipments onto hourly arrival buckets
    p50_arrivals = np.zeros(horizon_hours + 1, dtype=np.float64)
    p90_arrivals = np.zeros(horizon_hours + 1, dtype=np.float64)
    inbound_units = 0.0
    delayed_inbound_units = 0.0
    silent_inbound_units = 0.0
    linked_ids: list[str] = []
    drivers: list[str] = []
    if len(history_units) < 2:
        drivers.append("Cold start: baseline demand estimate; collect real demand history")

    for link, shipment in inbound_links:
        linked_ids.append(shipment.id)
        if shipment.status == "delivered":
            continue
        qty = float(link.quantity)
        inbound_units += qty
        if shipment.status == "at_risk":
            delayed_inbound_units += qty
        elif shipment.status == "silent":
            silent_inbound_units += qty

        arr_hour, weight, driver_note = _inbound_arrival_and_weight(shipment, ref_now, horizon_hours)
        if driver_note:
            drivers.append(driver_note)
        if arr_hour <= horizon_hours and weight > 0.0:
            p50_arrivals[arr_hour] += qty * weight
            # Under P90 stress, delayed/silent freight delivers conservatively less
            p90_weight = weight * (0.6 if shipment.status != "on_time" else 0.9)
            p90_arrivals[arr_hour] += qty * p90_weight

    if item.demand_multiplier > 1.05:
        drivers.append(f"Demand surge active ({item.demand_multiplier:.1f}x baseline burn)")

    # Hourly simulation for P50 (expected) and P90 (90th percentile adverse demand)
    p50_levels = np.zeros(horizon_hours + 1, dtype=np.float64)
    p90_levels = np.zeros(horizon_hours + 1, dtype=np.float64)
    p50_levels[0] = available
    p90_levels[0] = available

    first_zero_hour: float | None = 0.0 if available <= 0.0 else None
    stock_p50 = available
    stock_p90 = available

    for h in range(1, horizon_hours + 1):
        # P90 incremental stress scaled over sqrt(h) marginal difference
        p90_increment = hourly_burn + 1.2816 * sigma_hourly * (math.sqrt(h) - math.sqrt(h - 1))
        prev_p50 = stock_p50
        stock_p50 = stock_p50 + float(p50_arrivals[h]) - hourly_burn
        stock_p90 = stock_p90 + float(p90_arrivals[h]) - p90_increment

        p50_levels[h] = stock_p50
        p90_levels[h] = stock_p90

        if first_zero_hour is None and stock_p50 <= 0.0:
            frac = max(0.0, min(1.0, prev_p50 / max(1e-6, hourly_burn)))
            first_zero_hour = round((h - 1) + frac, 1)

    min_p50 = float(np.min(p50_levels))
    min_p90 = float(np.min(p90_levels))
    end_p50 = float(p50_levels[-1])

    # Analytical stockout probability across horizon comparing net worst/terminal deficit vs demand std
    horizon_demand_std = max(1.0, sigma_daily * math.sqrt(horizon_hours / 24.0))
    critical_margin = min(min_p50, end_p50)
    z_shortfall = (dyn_safety * 0.5 - critical_margin) / horizon_demand_std
    raw_prob = _normal_cdf(z_shortfall)
    if available <= 0.0 and p50_arrivals[1] <= hourly_burn:
        raw_prob = max(raw_prob, 0.97)
    elif min_p50 <= 0.0:
        raw_prob = max(raw_prob, 0.78)
    stockout_probability = round(max(0.02, min(0.99, raw_prob)), 3)

    if first_zero_hour is not None:
        runway_hours = first_zero_hour
        predicted_stockout_at = ref_now + timedelta(hours=first_zero_hour)
    else:
        # Extrapolate remaining runway beyond horizon
        remaining_after = max(0.0, end_p50)
        runway_hours = round(horizon_hours + remaining_after / max(0.1, hourly_burn), 1)
        predicted_stockout_at = None

    projected_deficit = round(max(0.0, reorder_point - min_p50, -min_p50), 1)

    if available <= 0.0 and (p50_arrivals[1] if horizon_hours >= 1 else 0.0) <= hourly_burn:
        risk_tier = "stocked_out"
    elif stockout_probability >= 0.65 or min_p50 <= 0.0 or runway_hours <= 10.0:
        risk_tier = "critical"
    elif stockout_probability >= 0.30 or min_p50 <= dyn_safety:
        risk_tier = "watch"
    else:
        risk_tier = "healthy"

    if not any(driver.startswith("Cold start") for driver in drivers) and not drivers and risk_tier != "healthy":
        drivers.append(
            f"Projected balance drops to {round(min_p50, 1)} {sku.unit} vs reorder point {round(reorder_point, 1)}"
        )

    sample_hours = sorted(set(list(range(0, horizon_hours + 1, 6)) + [horizon_hours]))
    curve = [
        ForecastPoint(
            hour_offset=h,
            label="Now" if h == 0 else f"+{h}h",
            p50_stock=round(max(0.0, float(p50_levels[h])), 1),
            p90_stock=round(max(0.0, float(p90_levels[h])), 1),
            safety_stock=round(dyn_safety, 1),
            reorder_point=round(reorder_point, 1),
            inbound_arrival_units=round(float(np.sum(p50_arrivals[max(1, h - 5) : h + 1])) if h > 0 else 0.0, 1),
        )
        for h in sample_hours
    ]

    return InventoryForecastOut(
        hub_id=item.hub_id,
        sku_id=item.sku_id,
        history_days=len(history_units),
        cold_start=len(history_units) < 2,
        hourly_burn_rate=round(hourly_burn, 2),
        effective_daily_burn=effective_daily,
        demand_volatility_daily=sigma_daily,
        runway_hours=runway_hours,
        predicted_stockout_at=predicted_stockout_at,
        stockout_probability=stockout_probability,
        projected_deficit_units=projected_deficit,
        risk_tier=risk_tier,
        inbound_units=round(inbound_units, 1),
        delayed_inbound_units=round(delayed_inbound_units, 1),
        silent_inbound_units=round(silent_inbound_units, 1),
        linked_shipment_ids=linked_ids,
        risk_drivers=drivers,
        forecast_curve=curve,
    )


async def compute_all_forecasts(
    session: AsyncSession,
    horizon_hours: int = 48,
    now: datetime | None = None,
) -> dict[str, InventoryForecastOut]:
    """Forecast active hub-SKU pairs; inactive hubs retain data but have no live forecast."""
    active_ids = await active_hub_ids(session)
    items = (
        await session.execute(
            select(InventoryItem).where(InventoryItem.hub_id.in_(active_ids)).order_by(InventoryItem.id)
        )
    ).scalars().all() if active_ids else []
    skus = {s.id: s for s in (await session.execute(select(SKU))).scalars().all()}

    hist_rows = (
        await session.execute(
            select(DemandHistory).order_by(DemandHistory.hub_id, DemandHistory.sku_id, DemandHistory.day_index)
        )
    ).scalars().all()
    history_map: dict[str, list[float]] = {}
    for row in hist_rows:
        key = f"{row.hub_id}:{row.sku_id}"
        history_map.setdefault(key, []).append(float(row.units_consumed))

    link_rows = (
        await session.execute(
            select(ShipmentInventoryLink, Shipment).join(
                Shipment, ShipmentInventoryLink.shipment_id == Shipment.id
            )
        )
    ).all()
    links_by_key: dict[str, list[tuple[ShipmentInventoryLink, Shipment]]] = {}
    for link, shipment in link_rows:
        key = f"{link.hub_id}:{link.sku_id}"
        links_by_key.setdefault(key, []).append((link, shipment))

    forecasts: dict[str, InventoryForecastOut] = {}
    for item in items:
        sku = skus[item.sku_id]
        forecasts[item.id] = build_inventory_forecast(
            item=item,
            sku=sku,
            history_units=history_map.get(item.id, []),
            inbound_links=links_by_key.get(item.id, []),
            now=now,
            horizon_hours=horizon_hours,
        )
    return forecasts
