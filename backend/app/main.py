import asyncio
from contextlib import asynccontextmanager, suppress
import logging

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, select

from app.api.routes import router
from app.config import Settings, get_settings
from app.db import Base, make_engine, make_session_factory
from app.models.tables import AgentRun
from app.services.ingestion import build_state_sync_message, check_silent_shipments
from app.services.restock_agent import run_restock_agent
from app.services.routing import upgrade_simulated_routes
from app.services.seed import seed_if_empty
from app.simulator.runner import SimulatorRunner
from app.ws.manager import ConnectionManager

logger = logging.getLogger(__name__)


async def _route_backfill_task(app: FastAPI) -> None:
    """Upgrade persisted demo geometry without delaying Render's health check."""
    try:
        async with app.state.session_factory() as session:
            upgraded = await upgrade_simulated_routes(session, app.state.settings)
        if upgraded and app.state.ws_manager.active_count > 0:
            async with app.state.session_factory() as session:
                message = await build_state_sync_message(session, app.state.settings)
            await app.state.ws_manager.broadcast_json(message)
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        # Keep existing labeled fallback geometry and preserve API availability.
        logger.warning("Simulated route backfill error: %s", exc)


async def _silence_loop(app: FastAPI) -> None:
    settings: Settings = app.state.settings
    while True:
        try:
            async with app.state.simulator.lock:
                async with app.state.session_factory() as session:
                    await check_silent_shipments(
                        session,
                        threshold_seconds=settings.silence_threshold_seconds,
                        ws_manager=app.state.ws_manager,
                        settings=settings,
                        simulator=app.state.simulator,
                    )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Silence check loop error: %s", exc)
        await asyncio.sleep(settings.silence_check_interval_seconds)


def create_app(
    database_url: str | None = None,
    start_background_tasks: bool | None = None,
    port: int | None = None,
    simulator_base_url: str | None = None,
    cors_origins: list[str] | None = None,
) -> FastAPI:
    settings = get_settings()
    if database_url is not None:
        settings.database_url = database_url
    if port is not None:
        settings.port = port
    if simulator_base_url is not None:
        settings.simulator_base_url = simulator_base_url
    if cors_origins is not None:
        settings.cors_origins = ",".join(cors_origins)

    run_silence = True if start_background_tasks is None else start_background_tasks
    run_simulator = settings.simulator_enabled if start_background_tasks is None else start_background_tasks

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        engine = make_engine(settings.database_url)
        session_factory = make_session_factory(engine)
        ws_manager = ConnectionManager()
        simulator = SimulatorRunner(
            session_factory=session_factory,
            base_url=settings.resolved_simulator_base_url,
            tick_seconds=settings.simulator_tick_seconds,
            speed=settings.simulator_speed,
            inventory_hours_per_tick=settings.inventory_hours_per_tick,
            ws_manager=ws_manager,
            settings=settings,
        )

        app.state.settings = settings
        app.state.engine = engine
        app.state.session_factory = session_factory
        app.state.ws_manager = ws_manager
        app.state.simulator = simulator

        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        tasks: list[asyncio.Task[None]] = []
        if start_background_tasks is not False:
            tasks.append(asyncio.create_task(_route_backfill_task(app)))
        async with session_factory() as session:
            await seed_if_empty(session, settings)
            if start_background_tasks is False:
                # Deterministic integration-test boot; production backfills in the task above.
                await upgrade_simulated_routes(session, settings)
            run_count = (await session.execute(select(func.count()).select_from(AgentRun))).scalar_one()
            if run_count == 0:
                await run_restock_agent(
                    session=session,
                    trigger="startup_baseline",
                    settings=settings,
                    simulator=None,
                    ws_manager=None,
                )

        if run_silence:
            tasks.append(asyncio.create_task(_silence_loop(app)))
        if run_simulator:
            tasks.append(asyncio.create_task(simulator.run_forever()))

        try:
            yield
        finally:
            simulator.stop()
            for task in tasks:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task
            await engine.dispose()

    app = FastAPI(title="PaperTrail API", version="0.1.0", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.parsed_cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization"],
    )

    app.include_router(router)

    @app.websocket("/ws/live")
    async def websocket_live(websocket: WebSocket) -> None:
        ws_manager: ConnectionManager = app.state.ws_manager
        await ws_manager.connect(websocket)
        try:
            async with app.state.session_factory() as session:
                sync_msg = await build_state_sync_message(session, app.state.settings)
            await websocket.send_json(sync_msg)
            while True:
                await websocket.receive_text()
        except WebSocketDisconnect:
            ws_manager.disconnect(websocket)
        except Exception:
            ws_manager.disconnect(websocket)

    return app


app = create_app()
