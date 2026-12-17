import asyncio
from contextlib import asynccontextmanager, suppress
import logging

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router
from app.config import Settings, get_settings
from app.db import Base, make_engine, make_session_factory
from app.services.ingestion import build_state_sync_message, check_silent_shipments
from app.services.seed import seed_if_empty
from app.simulator.runner import SimulatorRunner
from app.ws.manager import ConnectionManager

logger = logging.getLogger(__name__)


async def _silence_loop(app: FastAPI) -> None:
    settings: Settings = app.state.settings
    while True:
        try:
            async with app.state.session_factory() as session:
                await check_silent_shipments(
                    session,
                    threshold_seconds=settings.silence_threshold_seconds,
                    ws_manager=app.state.ws_manager,
                )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Silence check loop error: %s", exc)
        await asyncio.sleep(settings.silence_check_interval_seconds)


def create_app(
    database_url: str | None = None,
    start_background_tasks: bool | None = None,
) -> FastAPI:
    settings = get_settings()
    if database_url is not None:
        settings.database_url = database_url

    run_silence = True if start_background_tasks is None else start_background_tasks
    run_simulator = settings.simulator_enabled if start_background_tasks is None else start_background_tasks

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        engine = make_engine(settings.database_url)
        session_factory = make_session_factory(engine)
        ws_manager = ConnectionManager()
        simulator = SimulatorRunner(
            session_factory=session_factory,
            base_url=f"http://127.0.0.1:{settings.port}",
            tick_seconds=settings.simulator_tick_seconds,
            speed=settings.simulator_speed,
        )

        app.state.settings = settings
        app.state.engine = engine
        app.state.session_factory = session_factory
        app.state.ws_manager = ws_manager
        app.state.simulator = simulator

        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        async with session_factory() as session:
            await seed_if_empty(session)

        tasks: list[asyncio.Task[None]] = []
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
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(router)

    @app.websocket("/ws/live")
    async def websocket_live(websocket: WebSocket) -> None:
        ws_manager: ConnectionManager = app.state.ws_manager
        await ws_manager.connect(websocket)
        try:
            async with app.state.session_factory() as session:
                sync_msg = await build_state_sync_message(session)
            await websocket.send_json(sync_msg)
            while True:
                await websocket.receive_text()
        except WebSocketDisconnect:
            ws_manager.disconnect(websocket)
        except Exception:
            ws_manager.disconnect(websocket)

    return app


app = create_app()
