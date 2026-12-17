# PaperTrail — Supply Chain Control Room & Inventory Predictor

> **We track promises, predict shortages, and dispatch restocks before shelves run dry.**

Built for **EXCEPTIONS 2026 — Path 4: The Dunder Mifflin Supply Chain Disaster** (**Bengaluru & Karnataka, India**):
- **Checkpoint 1:** Real-Time Shipment Visibility (append-only event log, live WebSocket streaming, silence detection, Chaos Controls).
- **Checkpoint 2:** The Inventory Predictor (*Predict inventory shortages and recommend restocking* — closed-loop hub inventory, Holt demand forecasting, risk-weighted inbound telemetry, and a Hybrid Autonomous Restock Agent).

---

## Problem Statement
Paper shipments go dark, suppliers stall, and customer demand surges. PaperTrail links real-time Checkpoint 1 telemetry directly to regional hub inventory levels in Checkpoint 2—predicting stockouts before they occur, scoring **Supplier Reorders** vs. **Inter-Hub Lateral Transfers**, and dispatching live replenishment trucks back onto the map.

## Key Features
- **Append-only `events` table** (`UUID` unique, `JSONB` on Postgres / `JSON` on SQLite) as the single source of truth; `shipments` and `promises` hold projected current state.
- **Idempotent & monotonic ingestion:** Duplicate `event_id`s are safely ignored (`duplicate`); late out-of-order events (`occurred_at < last_event_at`) are stored for auditability without regressing state (`out_of_order_ignored`); delivered shipments ignore invalid mutations (`ignored_delivered`) and credit linked hub inventory exactly once.
- **Timer-based silence detection & truck recovery:** Background asyncio sweep marks active shipments `silent` if no ping arrives within `SILENCE_THRESHOLD_SECONDS` (`15s` default), immediately triggers shortage re-evaluation, and supports live recovery via **Resume Truck**.
- **Closed-loop Regional Hubs & Canonical SKUs:** 5 Bengaluru/Karnataka regional hubs (`HUB-ECITY`, `HUB-WHITEFIELD`, `HUB-CENTRAL`, `HUB-NORTH`, `HUB-WEST`) and 6 canonical paper SKUs (`16` hub-SKU lanes) mapped onto all 15 CP1 routes (`SHP-101`–`SHP-115`), with 30-day seasonal demand histories and live simulated burn ticks.
- **Data Science Shortage Predictor (`NumPy`):** Holt double exponential smoothing + variance-based dynamic safety stock ($z \cdot \sigma \cdot \sqrt{L}$) blended with risk-weighted CP1 inbound ETAs (`on_time=1.0`, `at_risk=0.65`, `silent=0.25 + 12h penalty`) producing `P50`/`P90` depletion curves, runway hours, and `stockout_probability`.
- **Hybrid Autonomous Restock Agent (`Observe → Predict → Optimize → Act`):** Evaluates supplier reorders (`SUP-01`–`SUP-05`, penalized by delays/outages) vs. surplus peer-hub transfers, logs structured tool-use traces, supports **Approve & Dispatch** (spawning live `SHP-2xx` trucks onto the map) plus an **Autopilot** guardrail toggle, and optionally enriches rationales / **"Ask Ops Agent"** briefings via `GEMINI_API_KEY` or `OPENAI_API_KEY` with zero-key deterministic fallback.
- **Two-Mode Control Room UI:** Cream paper + manila-folder UI pairing **Dispatch & Map** (MapLibre GL with truck & hub health pins, Chaos Controls) with **Inventory & Agent** (Hub × SKU risk matrix, SVG `P50`/`P90` forecast chart, Restock Queue, Agent traces, and Ask Ops Agent).
- **Simulated data transparency:** All telemetry and inventory burn are labeled `Simulated Feed` in the UI and `"simulated": true` in API/WS payloads.

---

## Architecture

```mermaid
flowchart LR
    Sim["Simulator + Burn Clock<br/>(gps_ping, delivered, live burn)"] -->|HTTP POST| API["FastAPI API<br/>(/api/events, /api/inventory, /api/restocks, /api/chaos)"]
    API --> Ing["Ingestion & Silence Monitor<br/>(ingestion.py)"]
    Ing --> DB[("SQLite / Supabase Postgres<br/>CP1: suppliers, orders, promises, shipments, events<br/>CP2: hubs, skus, inventory_items, demand_history,<br/>shipment_inventory_links, restock_recommendations, agent_runs")]
    DB --> Pred["NumPy Shortage Predictor<br/>(Holt smoothing + P50/P90 + inbound risk)"]
    Pred --> Agent["Hybrid Restock Agent<br/>(Suppliers vs Hub Transfers + Optional LLM)"]
    Agent -->|Approve / Autopilot| Sim
    Ing & Pred & Agent --> WS["WebSocket Manager<br/>(/ws/live: state_sync, shipment_updated, inventory_updated)"]
    WS --> UI["React + Vite + Tailwind + MapLibre GL<br/>Tab 1: Dispatch & Map · Tab 2: Inventory & Agent"]
```

## Technology Stack
- **Frontend:** React 18, TypeScript, Vite 6, Tailwind CSS v4, MapLibre GL, Lucide Icons, Vitest + React Testing Library
- **Backend:** Python 3.11+, FastAPI, Uvicorn, Pydantic v2 / pydantic-settings, SQLAlchemy 2 (async), `aiosqlite`, `asyncpg`, `httpx`, `numpy`, `pytest`
- **Database:** SQLite locally (zero setup), PostgreSQL / Supabase via `DATABASE_URL`
- **Deployment:** Render (backend single instance via `render.yaml`) & Vercel (frontend via `frontend/vercel.json`)

---

## Folder Structure

```text
├── backend/
│   ├── app/
│   │   ├── api/routes.py            # CP1 + CP2 FastAPI HTTP endpoints
│   │   ├── models/tables.py         # CP1 + additive CP2 SQLAlchemy ORM
│   │   ├── models/schemas.py        # Pydantic contracts for shipments, forecasts & agent
│   │   ├── services/ingestion.py    # Idempotent ingestion, inventory crediting, silence timer
│   │   ├── services/predictor.py    # NumPy Holt demand forecasting & P50/P90 curves
│   │   ├── services/restock_agent.py# Observe->Predict->Optimize->Act & live dispatch
│   │   ├── services/llm_advisor.py  # Optional Gemini/OpenAI advisor with deterministic fallback
│   │   ├── services/seed.py         # 15 Bengaluru routes, 5 hubs, 6 SKUs, 30d history + reset
│   │   ├── simulator/runner.py      # Staggered truck telemetry + accelerated inventory burn
│   │   ├── ws/manager.py            # Native WebSocket connection manager
│   │   ├── config.py                # Env-driven Pydantic settings
│   │   ├── db.py                    # Async SQLAlchemy engine & Postgres SSL/URL normalizer
│   │   └── main.py                  # FastAPI app, /ws/live, CORS, lifespan tasks
│   ├── tests/
│   │   ├── test_vertical_slice.py
│   │   ├── test_cp1_acceptance.py
│   │   └── test_cp2_inventory_predictor.py
│   ├── pytest.ini
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── __tests__/               # Vitest + React Testing Library specs
│   │   ├── components/              # HeaderKPI, LiveMap, ShipmentList, ShipmentDrawer, ChaosPanel,
│   │   │                            # InventoryPredictorView, ForecastChart, RestockAgentPanel
│   │   ├── hooks/                   # useLiveShipments (WS state_sync + shipment_updated + inventory_updated)
│   │   ├── lib/                     # API/WS URL derivation, types, status metadata, UTC formatters
│   │   ├── pages/                   # DashboardPage
│   │   ├── test/setup.ts
│   │   └── App.tsx
│   ├── vercel.json
│   └── vite.config.ts
├── render.yaml
├── .env.example
├── .gitignore
└── README.md
```

---

## Prerequisites
- **Python 3.11+**
- **Node.js 20+** and `npm`

## Setup & Running Locally

### 1. Environment Variables (optional for local SQLite)
Copy `.env.example` to `.env` in the repository root (or `backend/.env` / `frontend/.env`):
```bash
cp .env.example .env
```

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | `sqlite+aiosqlite:///./papertrail.db` | SQLite locally or Supabase Postgres (`postgresql+asyncpg://...`) |
| `HOST` | `127.0.0.1` | Backend bind host metadata |
| `PORT` | `8000` | Backend HTTP port (also used by simulator unless `SIMULATOR_BASE_URL` is set) |
| `SIMULATOR_BASE_URL` | *(derived from `PORT`)* | Optional override for simulator HTTP self-POST target |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173,...` | Comma-separated allowed CORS origins (`allow_credentials=False`) |
| `SILENCE_THRESHOLD_SECONDS` | `15` | Seconds without pings before marking an active shipment `silent` |
| `SILENCE_CHECK_INTERVAL_SECONDS` | `3` | Interval between silence-check sweeps |
| `SIMULATOR_ENABLED` | `true` | Enables/disables the in-process simulator (silence timer stays active) |
| `SIMULATOR_SPEED` | `1.0` | Simulator route & burn speed multiplier (`0.2`–`10.0`) |
| `SIMULATOR_TICK_SECONDS` | `1.5` | Seconds between simulator ping ticks |
| `INVENTORY_HOURS_PER_TICK` | `0.25` | Simulated inventory burn hours advanced per simulator tick |
| `FORECAST_HORIZON_HOURS` | `48` | Lookahead horizon (hours) for P50/P90 shortage forecasting |
| `AUTOPILOT_ENABLED` | `false` | Initial Autopilot policy state for critical restocks |
| `AUTOPILOT_MAX_COST` | `15000` | Maximum spend cap ($) for automated Autopilot dispatches |
| `AUTOPILOT_MIN_PROBABILITY` | `0.70` | Minimum stockout probability required for Autopilot execution |
| `GEMINI_API_KEY` | *(empty)* | Optional Gemini API key for LLM-enriched rationales & Ops Agent Q&A |
| `OPENAI_API_KEY` | *(empty)* | Optional OpenAI API key fallback when `GEMINI_API_KEY` is unset |
| `VITE_API_URL` | *(derived from browser host `:8000`)* | Backend base URL for frontend HTTP requests |
| `VITE_WS_URL` | *(derived from `VITE_API_URL`)* | Optional override; auto-derives `ws://` or `wss://` + `/ws/live` |
| `VITE_CARTO_API_KEY` | *(empty)* | Optional CARTO Basemaps key for crisp Dark Matter GL vector tiles |

### 2. Database Setup
- **Local SQLite (default):** Tables are created automatically on startup and seeded with 15 shipments (`SHP-101`–`SHP-115`) if empty.
- **Supabase Postgres:** Set `DATABASE_URL=postgresql+asyncpg://postgres:<PASSWORD>@db.<PROJECT>.supabase.co:5432/postgres?sslmode=require` in `.env` (never commit `.env`). `normalize_db_url` converts `postgres://` / `postgresql://` to `postgresql+asyncpg://` and extracts `sslmode` cleanly for `asyncpg`.

### 3. Backend Setup & Simulator
Run from `backend/`:
```bash
cd backend
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# macOS/Linux:
# source .venv/bin/activate

pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
To run on a custom port (e.g., `9000`), set `PORT=9000` so the in-process simulator targets `http://127.0.0.1:9000`:
```powershell
$env:PORT="9000"; uvicorn app.main:app --port 9000
```

### 4. Frontend Setup
In a second terminal, run from `frontend/`:
```bash
cd frontend
npm install
npm run dev
```
Vite binds to `0.0.0.0:5173` (accessible at both `http://localhost:5173` and `http://127.0.0.1:5173`).

---

## Running Automated Tests

**Backend (`backend/`):**
```bash
cd backend
.venv\Scripts\python.exe -m pytest -v
```
**Frontend (`frontend/`):**
```bash
cd frontend
npm test
npm run typecheck
npm run build
```

---

## End-to-End Demo Walkthrough (CP1 + CP2)

1. **Live Truck Movement & Hub Pins (CP1 + CP2):** Open `http://localhost:5173`. Trucks drive across Bengaluru & Karnataka while bordered `HUB` pins display each regional hub's stock health.
2. **Delay Truck → Instant Stockout Prediction:** Select `SHP-101` in **Chaos Controls** and click **Delay Truck**. `SHP-101` stamps `AT RISK` (`+90m`), **Promises on Track %** drops, and the **Inventory & Agent** tab badge immediately alerts on `HUB-ECITY` (`SKU-COPY-20` jumps to `CRITICAL` with a `P50`/`P90` forecast deficit and a ranked restock recommendation).
3. **Approve & Dispatch Closed Loop:** Switch to **Inventory & Agent**, inspect the 48h SVG depletion curve, and click **Approve & Dispatch** on the `RST-*` recommendation. A live `SHP-201` (`Restock` or `Transfer`) truck immediately spawns on the MapLibre map and drives to `HUB-ECITY`, crediting stock upon delivery.
4. **Silence, Recovery, Demand Surge & Supplier Outage:** Click **Silence Truck** (wait `15s` for `SILENT`), then **Resume Truck** to restore telemetry; toggle **Surge 3x** or click a supplier badge (`SUP-01`) to simulate a mill outage and watch the Hybrid Restock Agent reroute via alternate suppliers or lateral hub transfers.
5. **Autopilot & Ask Ops Agent:** Toggle **Autopilot Guardrail** (capped by Max Spend) for hands-free critical dispatching, or ask *"What if Mysuru mill goes offline?"* in **Ask Ops Agent**.
6. **Reset Demo:** Click **Reset Demo** to atomically reset all CP1 shipments (`15` on-time, `100.0%`) and CP2 inventory, forecasts, supplier outages, and restock queues.

---

## API & WebSocket Reference

### REST Endpoints
- `GET /health` — Health check (`{"status": "ok"}`)
- `POST /api/events` — Idempotent event ingestion (`EventIn` -> `EventIngestResult`; `404` unknown shipment, `422` invalid/out-of-range coords or ETA; credits inventory once on `delivered`)
- `GET /api/shipments` — All active & seeded shipments (`shipment_kind`, `hub_id`, `sku_id`) + KPIs
- `GET /api/shipments/{id}` — Shipment details + chronological append-only `events` timeline
- `GET /api/inventory` — Full CP2 dashboard snapshot (hubs, SKUs, suppliers, inventory items with forecasts, restock recommendations, `AgentRun` traces, autopilot policy)
- `GET /api/inventory/{hub_id}/{sku_id}/forecast` — Hourly `P50`/`P90` depletion curve and drivers
- `POST /api/restocks/run` — Run `Observe → Predict → Optimize → Act` cycle on demand
- `POST /api/restocks/{rec_id}/approve` — Approve (with optional quantity/source override) & dispatch a live CP1 replenishment shipment
- `POST /api/restocks/{rec_id}/dismiss` — Dismiss a pending recommendation
- `POST /api/agent/autopilot` — Enable/disable Autopilot and update max spend cap
- `POST /api/agent/ask` — Query the Ops Agent (optional Gemini/OpenAI with deterministic fallback)
- `POST /api/chaos/delay/{id}` / `silence/{id}` / `resume/{id}` / `duplicate/{id}` — Shipment telemetry chaos & recovery controls
- `POST /api/chaos/demand-surge` — Toggle 3x demand surge on a `(hub_id, sku_id)`
- `POST /api/chaos/supplier-outage/{supplier_id}` — Toggle supplier disruption & trigger agent reroute
- `POST /api/chaos/reset` — Atomically resets CP1 + CP2 DB & simulator state and broadcasts `state_sync`
- `POST /api/simulator/speed` — Updates simulator speed (`0.2`–`10.0`)

### WebSocket `/ws/live`
- **On connect / reset / silence / auto-dispatch:** Server sends `{"type": "state_sync", "simulated": true, "dashboard": {...}, "inventory": {...}}`.
- **On shipment update:** Server broadcasts `{"type": "shipment_updated", "simulated": true, "shipment": {...}, "kpis": {...}}` (and `inventory_updated` when status/delivery affects stock).
- **On live inventory burn / CP2 mutation:** Server broadcasts `{"type": "inventory_updated", "simulated": true, "inventory": {...}}`.
- **Reconnect:** Client automatically reconnects with exponential backoff (`750ms`–`5000ms`) and refetches both `/api/shipments` and `/api/inventory`.

---

## Deployment

### Backend (Render — `render.yaml`)
- Connect the repository to Render using `render.yaml` (`rootDir: backend`, single instance).
- Set `DATABASE_URL` (Supabase Postgres) and `CORS_ORIGINS` (your Vercel frontend URL, e.g., `https://papertrail.vercel.app`).

### Frontend (Vercel — `frontend/vercel.json`)
- Set Vercel Root Directory to `frontend`.
- Set `VITE_API_URL` to your Render backend URL (e.g., `https://papertrail-api.onrender.com`). `VITE_WS_URL` derives `wss://.../ws/live` automatically.
- Optionally set `VITE_CARTO_API_KEY` for CARTO Dark Matter vector tiles.

---

## Known Limitations
- **Single-instance in-memory simulator & WS manager:** Designed for single-process deployment (per CP1 constraints); horizontal multi-worker scaling would require shared state/pubsub.
- **No live Supabase Postgres run yet:** Postgres compatibility (`asyncpg`, `PG_UUID`, `JSONB`, `sslmode` parsing) is implemented and unit-tested, but requires a live `DATABASE_URL` for end-to-end verification against Supabase.
- **Frontend tests mock `maplibre-gl`:** React/Vitest tests verify UI, KPIs, drawer, Chaos Panel, and WS reconnect in `jsdom`; WebGL map rendering should be visually verified in Chrome.
