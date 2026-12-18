import asyncio
from datetime import timedelta
import logging
from typing import Any
import uuid

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import selectinload

from app.models.tables import Event, InventoryItem, LiveTracking, Order, Shipment, ensure_utc, utc_now

logger = logging.getLogger(__name__)


class ShipmentAlreadyDeliveredError(Exception):
    pass


def interpolate_route(route: list[list[float]], progress: float) -> tuple[float, float]:
    """Interpolate (lat, lng) along a multi-point route for progress in [0.0, 1.0]."""
    if not route:
        return 0.0, 0.0
    if len(route) == 1 or progress <= 0.0:
        return float(route[0][0]), float(route[0][1])
    if progress >= 1.0:
        return float(route[-1][0]), float(route[-1][1])

    segments = len(route) - 1
    scaled = progress * segments
    idx = min(int(scaled), segments - 1)
    local_t = scaled - idx
    lat1, lng1 = route[idx]
    lat2, lng2 = route[idx + 1]
    return (
        round(lat1 + (lat2 - lat1) * local_t, 5),
        round(lng1 + (lng2 - lng1) * local_t, 5),
    )


class SimulatorRunner:
    """In-process async simulator sending shipment events through POST /api/events."""

    def __init__(
        self,
        session_factory: async_sessionmaker[AsyncSession],
        base_url: str,
        tick_seconds: float = 1.5,
        speed: float = 1.0,
        inventory_hours_per_tick: float = 0.25,
        ws_manager: Any | None = None,
        settings: Any | None = None,
    ) -> None:
        self._session_factory = session_factory
        self._base_url = base_url.rstrip("/")
        self._tick_seconds = tick_seconds
        self.speed = speed
        self._inventory_hours_per_tick = inventory_hours_per_tick
        self._ws_manager = ws_manager
        self._settings = settings
        self._transport: httpx.AsyncBaseTransport | None = None
        self._progress: dict[str, float] = {}
        self._silenced: set[str] = set()
        self._replenishment_ids: set[str] = set()
        self._delayed_minutes: dict[str, int] = {}
        self._last_events: dict[str, dict[str, Any]] = {}
        self._tick_count: int = 0
        self._running = False
        self.lock = asyncio.Lock()

    def set_transport(self, transport: httpx.AsyncBaseTransport | None) -> None:
        self._transport = transport

    def _make_client(self) -> httpx.AsyncClient:
        if self._transport is not None:
            return httpx.AsyncClient(transport=self._transport, base_url="http://test")
        return httpx.AsyncClient(base_url=self._base_url)

    def reset(self) -> None:
        self._progress.clear()
        self._silenced.clear()
        self._replenishment_ids.clear()
        self._delayed_minutes.clear()
        self._last_events.clear()
        self._tick_count = 0

    def set_speed(self, speed: float) -> None:
        self.speed = max(0.2, min(10.0, speed))

    def silence_shipment(self, shipment_id: str) -> None:
        self._silenced.add(shipment_id)

    def release_shipment(self, shipment_id: str) -> None:
        """Resume synthetic telemetry only after an operator releases a live phone."""
        self._silenced.discard(shipment_id)
        self._progress.pop(shipment_id, None)

    def register_replenishment(self, shipment_id: str) -> None:
        self._replenishment_ids.add(shipment_id)
        self._progress.setdefault(shipment_id, 0.0)

    async def resume_shipment(self, shipment_id: str) -> dict[str, Any]:
        async with self.lock:
            async with self._session_factory() as session:
                stmt = (
                    select(Shipment)
                    .where(Shipment.id == shipment_id)
                    .options(selectinload(Shipment.order).selectinload(Order.promise))
                )
                shipment = (await session.execute(stmt)).scalar_one_or_none()
                if shipment is None or shipment.order.promise is None:
                    raise KeyError(shipment_id)
                if shipment.status == "delivered":
                    raise ShipmentAlreadyDeliveredError(shipment_id)
                due_at = ensure_utc(shipment.order.promise.due_at)
                assert due_at is not None
                eta = ensure_utc(shipment.eta) or (due_at - timedelta(minutes=10))
                lat, lng = shipment.last_lat, shipment.last_lng

            self._silenced.discard(shipment_id)
            event_body = {
                "event_id": str(uuid.uuid4()),
                "shipment_id": shipment_id,
                "type": "gps_ping",
                "payload": {
                    "lat": lat,
                    "lng": lng,
                    "eta": eta.isoformat(),
                    "reason": "Telemetry restored",
                },
                "occurred_at": utc_now().isoformat(),
            }
            async with self._make_client() as client:
                return await self._post_event(client, event_body)

    async def _post_event(self, client: httpx.AsyncClient, event_body: dict[str, Any]) -> dict[str, Any]:
        resp = await client.post("/api/events", json=event_body, timeout=15.0)
        resp.raise_for_status()
        self._last_events[event_body["shipment_id"]] = event_body
        return resp.json()

    async def delay_shipment(self, shipment_id: str, delay_minutes: int = 90) -> dict[str, Any]:
        async with self.lock:
            async with self._session_factory() as session:
                stmt = (
                    select(Shipment)
                    .where(Shipment.id == shipment_id)
                    .options(selectinload(Shipment.order).selectinload(Order.promise))
                )
                shipment = (await session.execute(stmt)).scalar_one_or_none()
                if shipment is None or shipment.order.promise is None:
                    raise KeyError(shipment_id)
                if shipment.status == "delivered":
                    raise ShipmentAlreadyDeliveredError(shipment_id)
                due_at = ensure_utc(shipment.order.promise.due_at)
                assert due_at is not None
                new_eta = due_at + timedelta(minutes=delay_minutes)
                lat, lng = shipment.last_lat, shipment.last_lng

            self._delayed_minutes[shipment_id] = delay_minutes
            self._silenced.discard(shipment_id)

            event_body = {
                "event_id": str(uuid.uuid4()),
                "shipment_id": shipment_id,
                "type": "eta_delayed",
                "payload": {
                    "lat": lat,
                    "lng": lng,
                    "eta": new_eta.isoformat(),
                    "reason": f"Traffic & dock congestion (+{delay_minutes}m)",
                },
                "occurred_at": utc_now().isoformat(),
            }
            async with self._make_client() as client:
                return await self._post_event(client, event_body)

    async def send_duplicate_event(self, shipment_id: str) -> dict[str, Any]:
        async with self.lock:
            event_body = self._last_events.get(shipment_id)
            if event_body is None:
                async with self._session_factory() as session:
                    stmt = (
                        select(Event)
                        .where(Event.shipment_id == shipment_id)
                        .order_by(Event.occurred_at.desc())
                        .limit(1)
                    )
                    ev = (await session.execute(stmt)).scalar_one_or_none()
                    if ev is None:
                        raise KeyError(shipment_id)
                    occurred = ensure_utc(ev.occurred_at)
                    assert occurred is not None
                    event_body = {
                        "event_id": ev.event_id,
                        "shipment_id": ev.shipment_id,
                        "type": ev.type,
                        "payload": ev.payload,
                        "occurred_at": occurred.isoformat(),
                    }

            async with self._make_client() as client:
                resp = await client.post("/api/events", json=event_body, timeout=15.0)
                resp.raise_for_status()
                return resp.json()

    async def step_once(self, client: httpx.AsyncClient) -> None:
        async with self.lock:
            await self._step_once_locked(client)

    async def _step_once_locked(self, client: httpx.AsyncClient) -> None:
        async with self._session_factory() as session:
            stmt = (
                select(Shipment)
                .where(Shipment.status != "delivered")
                .order_by(Shipment.id)
                .options(selectinload(Shipment.order).selectinload(Order.promise))
            )
            shipments = (await session.execute(stmt)).scalars().all()
            live_ids = set((await session.execute(select(LiveTracking.shipment_id))).scalars().all())

        now = utc_now()
        # ~6.25 minutes per full route at speed=1.0 (tick=1.5s, step_delta=0.004)
        # plus staggered departure waves (0s, 24s, 48s, 72s, 96s) keeping active trucks >7.5m.
        step_delta = 0.004 * self.speed
        current_tick = self._tick_count
        self._tick_count += 1

        pending_events: list[dict[str, Any]] = []
        for idx, shipment in enumerate(shipments):
            # Explicit Chaos silence persists until Resume. A timer-marked idle
            # shipment resumes on the next synthetic tick; phone GPS stays excluded.
            if shipment.id in live_ids or shipment.id in self._silenced:
                continue

            is_replenishment = shipment.id in self._replenishment_ids or shipment.id.startswith("SHP-2")
            departure_tick = 0 if is_replenishment else (idx % 5) * 16
            effective_step = step_delta * (2.5 if is_replenishment else 1.0)
            if shipment.id not in self._progress:
                initial_p = 0.0 if is_replenishment else (0.04 + (idx // 5) * 0.04 if departure_tick == 0 else 0.0)
                self._progress[shipment.id] = initial_p

            prev_p = self._progress[shipment.id]
            if current_tick < departure_tick:
                next_p = prev_p
            else:
                next_p = min(1.0, prev_p + effective_step)
            self._progress[shipment.id] = next_p

            lat, lng = interpolate_route(shipment.route, next_p)
            is_delivered = next_p >= 1.0

            promise = shipment.order.promise
            assert promise is not None
            due_at = ensure_utc(promise.due_at)
            assert due_at is not None

            if shipment.id in self._delayed_minutes:
                eta = due_at + timedelta(minutes=self._delayed_minutes[shipment.id])
            elif ensure_utc(shipment.eta) is not None and ensure_utc(shipment.eta) > due_at:
                # Preserve externally-ingested delays (e.g., manual POST /api/events)
                eta = ensure_utc(shipment.eta)  # type: ignore[assignment]
            else:
                remaining_ratio = max(0.0, 1.0 - next_p)
                eta = now + timedelta(minutes=max(2, round(60 * remaining_ratio)))
                if eta > due_at:
                    eta = due_at - timedelta(minutes=5)

            pending_events.append(
                {
                    "event_id": str(uuid.uuid4()),
                    "shipment_id": shipment.id,
                    "type": "delivered" if is_delivered else "gps_ping",
                    "payload": {
                        "lat": lat,
                        "lng": lng,
                        "eta": (now if is_delivered else eta).isoformat(),
                        "progress_pct": round(next_p * 100, 1),
                    },
                    "occurred_at": utc_now().isoformat(),
                }
            )

        # Leave database connections available for operator and phone writes.
        # A full fleet tick can be slow; it must not occupy the whole pool.
        semaphore = asyncio.Semaphore(2)

        async def _send(event_body: dict[str, Any]) -> None:
            async with semaphore:
                try:
                    await self._post_event(client, event_body)
                except Exception as exc:
                    logger.warning("Simulator event %s failed (%s): %s", event_body["shipment_id"], type(exc).__name__, exc)

        async def _send(event_body: dict[str, Any]) -> None:
            async with semaphore:
                try:
                    await self._post_event(client, event_body)
                except Exception as exc:
                    logger.warning("Simulator failed to post event for %s: %s", event_body["shipment_id"], exc)

        if pending_events:
            await asyncio.gather(*(_send(ev) for ev in pending_events))

        await self._burn_inventory_tick(current_tick)

    async def _burn_inventory_tick(self, current_tick: int) -> None:
        """Advance simulated inventory consumption and periodically refresh predictions/agent."""
        sim_hours = self._inventory_hours_per_tick * self.speed
        if sim_hours <= 0:
            return
        async with self._session_factory() as session:
            from app.services.hubs import active_hub_ids

            active_ids = await active_hub_ids(session)
            items = (
                await session.execute(select(InventoryItem).where(InventoryItem.hub_id.in_(active_ids)))
            ).scalars().all() if active_ids else []
            if not items:
                return
            now = utc_now()
            for item in items:
                burn = (float(item.daily_burn_baseline) / 24.0) * float(item.demand_multiplier) * sim_hours
                item.on_hand = max(0.0, round(float(item.on_hand) - burn, 2))
                item.updated_at = now
            await session.commit()

            if self._settings is not None and current_tick % 4 == 0:
                from app.services.restock_agent import run_restock_agent

                run = await run_restock_agent(
                    session=session,
                    trigger="live_burn_sweep",
                    settings=self._settings,
                    simulator=self,
                    ws_manager=None,
                    now=now,
                )
                if self._ws_manager is not None and self._ws_manager.active_count > 0:
                    from app.services.ingestion import build_inventory_updated_message, build_state_sync_message

                    if run.auto_dispatched_count > 0:
                        await self._ws_manager.broadcast_json(
                            await build_state_sync_message(session, self._settings)
                        )
                    else:
                        await self._ws_manager.broadcast_json(
                            await build_inventory_updated_message(session, self._settings)
                        )
            elif (
                self._settings is not None
                and current_tick % 2 == 0
                and self._ws_manager is not None
                and self._ws_manager.active_count > 0
            ):
                from app.services.ingestion import build_inventory_updated_message

                await self._ws_manager.broadcast_json(
                    await build_inventory_updated_message(session, self._settings)
                )

    async def run_forever(self) -> None:
        self._running = True
        # Brief delay so FastAPI completes startup and starts listening
        await asyncio.sleep(1.0)
        async with self._make_client() as client:
            while self._running:
                try:
                    await self.step_once(client)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    logger.warning("Simulator tick error: %s", exc)
                await asyncio.sleep(self._tick_seconds)

    def stop(self) -> None:
        self._running = False
