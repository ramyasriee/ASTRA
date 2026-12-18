# PaperTrail — Supply Chain Control Room & Inventory Predictor

> **We track promises, predict shortages, and dispatch restocks before shelves run dry.**

Built for **EXCEPTIONS 2026 — Path 4: The Dunder Mifflin Supply Chain Disaster** (**Bengaluru & Karnataka, India**):
- **Checkpoint 1:** Real-Time Shipment Visibility (append-only event log, live WebSocket streaming, silence detection, Chaos Controls).
- **Checkpoint 2:** The Inventory Predictor (*Predict inventory shortages and recommend restocking* — closed-loop hub inventory, Holt demand forecasting, risk-weighted inbound telemetry, and a Hybrid Autonomous Restock Agent).
- **Checkpoint 3:** Evidence-based supplier scorecards, separating completed-delivery history from current dispatch risk.
- **Checkpoint 4:** Persistent exception resolution with live evidence, ownership, decision history, and conflict protection.

**Production:** [Dashboard](https://papertrail-astra.vercel.app/) · [Landing page](https://papertrail-astra.vercel.app/landing/) · [API](https://papertrail-api-dvnd.onrender.com)

---

## Problem Statement
Paper shipments go dark, suppliers stall, and customer demand surges. PaperTrail links real-time Checkpoint 1 telemetry directly to regional hub inventory levels in Checkpoint 2—predicting stockouts before they occur, comparing **Supplier Reorders** with **Inter-Hub Lateral Transfers**, and dispatching live replenishment trucks back onto the map. Checkpoint 3 adds transparent supplier scorecards based on completed-delivery evidence while keeping historical performance separate from current dispatch risk. Checkpoint 4 closes the operational loop with a persistent exception-resolution workflow.

## Key Features
- **Append-only `events` table** (`UUID` unique, `JSONB` on Postgres / `JSON` on SQLite) as the single source of truth; `shipments` and `promises` hold projected current state.
- **Idempotent & monotonic ingestion:** Duplicate `event_id`s are safely ignored (`duplicate`); late out-of-order events (`occurred_at < last_event_at`) are stored for auditability without regressing state (`out_of_order_ignored`); delivered shipments ignore invalid mutations (`ignored_delivered`) and credit linked hub inventory exactly once.
- **Timer-based silence detection & truck recovery:** Background asyncio sweep marks active shipments `silent` if no ping arrives within `SILENCE_THRESHOLD_SECONDS` (`15s` default), immediately triggers shortage re-evaluation, and supports live recovery via **Resume Truck**.
- **Closed-loop Regional Hubs & Canonical SKUs:** 5 seeded Bengaluru/Karnataka regional hubs plus operator-managed custom hubs, with 6 canonical paper SKUs and 16 seeded hub-SKU lanes. **Warehouses** adds/edits hubs with an initial inventory lane, cold-start demand estimates, deactivation/reactivation, and guarded deletion of unused custom hubs. Inactive hubs stop simulator burn, forecasts, and new operations without losing historical references.
- **Road routes with provider failover:** Seeded/reset shipments, restock dispatches, new shipments, and phone connections request real road geometry and estimated driving duration once, cached for an hour. OSRM is tried first, followed by Valhalla if OSRM is unavailable. Reconnecting a phone preserves existing verified road geometry if both providers fail rather than downgrading it to a straight line. An additive startup backfill upgrades existing simulated, undelivered routes without a demo reset or changing phone coordinates, promises, or inventory. Live GPS projects onto its planned geometry offline to calculate remaining road distance. Off-route phones and complete routing failures are explicitly labeled as straight-line estimates; there is no live traffic feed.
- **Data Science Shortage Predictor (`NumPy`):** Holt double exponential smoothing + variance-based dynamic safety stock ($z \cdot \sigma \cdot \sqrt{L}$) blended with risk-weighted CP1 inbound ETAs (`on_time=1.0`, `at_risk=0.65`, `silent=0.25 + 12h penalty`) producing `P50`/`P90` depletion curves, runway hours, and `stockout_probability`.
- **Hybrid Autonomous Restock Agent (`Observe → Predict → Optimize → Act`):** Evaluates supplier reorders (`SUP-01`–`SUP-05`, penalized by delays/outages) vs. surplus peer-hub transfers, logs structured tool-use traces, supports **Approve & Dispatch** (spawning live `SHP-2xx` trucks onto the map) plus an **Autopilot** guardrail toggle, and optionally enriches rationales / **"Ask Ops Agent"** briefings via `GEMINI_API_KEY` or `OPENAI_API_KEY` with zero-key deterministic fallback.
- **Transparent supplier scorecards:** Completed supplier deliveries are compared with their promised times to produce an observed demo score (80% on-time rate + 20% deliveries without a recorded delay incident). Scorecards include lateness, lead time, delay/silence evidence, and phone/simulated/unrecorded telemetry labels; hub transfers are excluded. Historical scores remain separate from the live dispatch-reliability heuristic, and suppliers with no completed deliveries do not receive a fabricated score. The analysis is read-only and does not change restock source selection.
- **Clear restock sourcing and delivery tracking:** Each recommendation explains the shortage, compares available supplier and donor-hub options by cost, travel time, and current reliability, and records the reasoning in agent activity. Approval or Autopilot creates a tracked replenishment shipment; its existing `Restock` or `Transfer` drawer shows delivery progress, and delivery credits the destination inventory exactly once.
- **UTC timestamps with IST display:** API and database timestamps remain ISO/UTC. Shared frontend formatters display dates and times using `Asia/Kolkata` (IST), including shipment events, delivery evidence, and agent activity.
- **Industrial ASTRA control room:** A responsive three-workspace UI for **Shipment tracking**, **Stock & restocking**, and **Exceptions**. The standalone `/landing/` page includes a scroll-driven route illustration and an **Open dashboard** button linking to `/`.
- **Persistent exception resolution:** Deduplicated shipment, inventory, and supplier cases show live evidence alongside operator ownership, notes, resolution, and reopening. Append-only activity and optimistic-version checks preserve the decision trail without changing the underlying shipment, stock, or supplier state.
- **Real phone GPS + transparent demo data:** Create a shipment in the control room, open its `/driver/{shipment_id}` link on a phone, and stream actual browser GPS. Phone-owned shipments are excluded from simulated GPS and labeled `LIVE GPS`; unassigned trucks remain labeled `DEMO SIM`.

---

## Architecture

```mermaid
flowchart LR
    Sim["Simulator + Burn Clock<br/>(gps_ping, delivered, live burn)"] -->|HTTP POST| API["FastAPI API<br/>(/api/events, /api/inventory, /api/restocks, /api/chaos)"]
    Phone["Phone Browser<br/>/driver/SHIPMENT-ID"] -->|Real GPS every 5s| Live["Live Telemetry<br/>/api/live/ID/connect,ping,deliver"]
    Live --> Ing
    API --> Ing["Ingestion & Silence Monitor<br/>(ingestion.py)"]
    Routing["OSRM → Valhalla fallback<br/>(road geometry + duration)"] -->|Route planned once, cached| Live
    Routing -->|Seed, reset & restock road plans| API
    Ing --> DB[("SQLite / Supabase Postgres<br/>CP1: suppliers, orders, promises, shipments, events<br/>CP2: hubs, skus, inventory_items, demand_history,<br/>shipment_inventory_links, restock_recommendations, agent_runs<br/>CP4: exception_cases, exception_activities<br/>Additive: live_tracking, shipment_route_plans, hub_states")]
    DB --> Pred["NumPy Shortage Predictor<br/>(Holt smoothing + P50/P90 + inbound risk)"]
    Pred --> Agent["Hybrid Restock Agent<br/>(Suppliers vs Hub Transfers + Optional LLM)"]
    Agent -->|Approve / Autopilot| Sim
    DB --> Score["Supplier Scorecards<br/>(completed-delivery evidence + observed scores)"]
    DB --> Cases["Exception Resolution<br/>(live signals + persistent decisions)"]
    Score & Cases --> UI
    Ing & Pred & Agent --> WS["WebSocket Manager<br/>(/ws/live: state_sync, shipment_updated, inventory_updated)"]
    WS --> UI["React + Vite + Tailwind + MapLibre GL<br/>Shipment tracking · Stock & restocking · Exceptions"]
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
│   │   ├── api/routes.py            # Shipment, inventory, scorecard & exception endpoints
│   │   ├── models/tables.py         # Additive SQLAlchemy ORM across all four checkpoints
│   │   ├── models/schemas.py        # Typed shipment, forecast, scorecard & exception contracts
│   │   ├── services/ingestion.py    # Idempotent ingestion, inventory crediting, silence timer
│   │   ├── services/live_tracking.py# Shipment creation, phone ownership, real GPS ETA
│   │   ├── services/routing.py     # OSRM/Valhalla routing, cache & route projection
│   │   ├── services/exceptions.py  # Live exception evidence & persistent decisions
│   │   ├── services/hubs.py        # Safe custom hub lifecycle & history guards
│   │   ├── services/predictor.py    # NumPy Holt demand forecasting & P50/P90 curves
│   │   ├── services/restock_agent.py# Observe->Predict->Optimize->Act & live dispatch
│   │   ├── services/supplier_scorecard.py # Read-only supplier delivery evidence & scores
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
│   │   ├── test_cp2_inventory_predictor.py
│   │   ├── test_live_tracking.py    # Real phone, creation, ETA, release & reset
│   │   ├── test_routing.py          # Mocked road routing & route projection
│   │   ├── test_routing_resilience.py # Provider failover, latency & road preservation
│   │   ├── test_hubs.py             # Lifecycle, cold start, reset & delete guards
│   │   ├── test_supplier_scorecard.py # Supplier evidence, scores & transfer exclusion
│   │   └── test_cp4_exception_resolution.py # Case lifecycle, history & concurrency
│   ├── pytest.ini
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── __tests__/               # Vitest + React Testing Library specs
│   │   ├── components/              # HeaderKPI, LiveMap, ShipmentList, ShipmentDrawer, ChaosPanel,
│   │   │                            # InventoryPredictorView, ForecastChart, RestockAgentPanel,
│   │   │                            # SupplierScorecards + detailed delivery-evidence dialog
│   │   │                            # ExceptionCenter triage, evidence & decision history
│   │   ├── hooks/                   # useLiveShipments (WS state_sync + shipment_updated + inventory_updated)
│   │   ├── lib/                     # API/WS URL derivation, types, status metadata, IST formatters
│   │   ├── pages/                   # DashboardPage + DriverPage (real phone GPS)
│   │   ├── test/setup.ts
│   │   └── App.tsx
│   ├── public/
│   │   ├── landing/                 # Static landing page & self-contained scroll illustration
│   │   └── papertrail-mark.svg      # Supplied orange ASTRA paper-plane mark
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
| `LIVE_DEFAULT_SPEED_KMH` | `20` | Straight-line/off-route fallback ETA speed; stationary time adds delay |
| `ROUTING_PROVIDER` | `osrm` | `osrm` for road routes, `straight` to force offline fallback |
| `OSRM_BASE_URL` | `https://router.project-osrm.org` | Primary road-geometry and driving-duration provider |
| `VALHALLA_BASE_URL` | `https://valhalla1.openstreetmap.de` | Secondary road-routing provider when OSRM is unavailable |
| `ROUTING_WAIT_SECONDS` | `4` | Total wait allowed for each road-routing provider |
| `ROUTING_TIMEOUT_SECONDS` | `3` | HTTP timeout for each provider request |
| `ROUTING_MIN_INTERVAL_SECONDS` | `1` | Minimum interval between public routing requests; successful plans cache for 1 hour |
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
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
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

## Real Phone GPS Demo

Real phone telemetry works alongside the existing demo simulator. **Coordinates, timestamps, accuracy, and stationary time come from the phone.** OSRM, with Valhalla as a fallback, supplies road geometry and estimated driving duration when a shipment is created or a phone connects. The planned road route is cached; subsequent GPS fixes are projected onto it offline. Reconnecting during a provider outage preserves a previously verified road route. If the phone is off-route or every provider fails, the event explicitly reports a straight-line estimate. This is **not live traffic** and does not automatically reroute on every GPS ping. Unassigned shipments continue using the simulator and are labeled `DEMO SIM`.

1. Open the control room and click **New delivery**.
2. Choose a customer, supplier origin, stocked destination hub/SKU, quantity, coordinates, and promised time. The API creates the existing `Order → Promise → Shipment → ShipmentInventoryLink` records.
3. Copy the returned `/driver/SHP-3xx` link to a phone. You can also open any existing shipment's drawer and use its driver link.
4. On the phone, allow **precise location**, enter a device label, and tap **Start Live Delivery**. Keep the browser open and screen on.
5. The dashboard shows `LIVE GPS`, real coordinates/accuracy, ETA, and the `driver_connected → gps_ping` event trail. Road routes are solid lines; fallback routes are dashed. The simulator no longer writes GPS for that shipment.
6. Stop moving: after 20m movement threshold, stationary seconds accumulate and move ETA later. If ETA passes the unchanged promised time, status becomes `AT RISK` and CP2 risk/restock logic runs normally. Stopping GPS triggers the existing silence timer.
7. Tap **Confirm Delivered & Credit Stock** to record delivery and credit the linked hub exactly once. The drawer shows the proof timeline.
8. If needed, use **Release phone & resume simulation** in the shipment drawer. **Reset Demo** deletes operator-created shipments and phone claims, restores the 15 seeded shipments, and preserves custom hubs, their inventory, and their demand history. Seeded hubs return to their active baseline.

### Hub Management

Click **Warehouses** to add a hub with name, region, coordinates, and an initial SKU inventory lane. Forecasts for new hubs are labeled `COLD START` and use the configured demand baseline; no historical demand is fabricated. You can edit hub details or deactivate/reactivate it. Inactive hubs stop simulated burn, live forecasts, new shipments, demand surges, and new restocks while retaining their history. Permanent deletion is restricted to unused custom hubs after deactivation and explicit confirmation; referenced or seeded hubs must be deactivated instead.

For local phone testing, run the backend with `--host 0.0.0.0`, set `VITE_API_URL=http://<your-computer-LAN-IP>:8000`, add `http://<your-computer-LAN-IP>:5173` to `CORS_ORIGINS`, and open `http://<your-computer-LAN-IP>:5173/driver/SHP-101` on the same Wi-Fi. Production HTTPS is recommended because mobile browsers restrict precise geolocation on insecure origins.

---

## Checkpoint 4: Exception Resolution

The **Exceptions** workspace turns delayed/silent shipments, stockout forecasts, and demo supplier outages into deduplicated operational cases. Operators can assign ownership, start work, record notes, resolve with a reason, and reopen with a reason. Each decision is timestamped in an append-only activity trail.

- Cases include live evidence and direct links to the existing delivery drawer or stock/restocking workspace.
- Resolution does **not** imply physical recovery. The case separately shows whether its underlying signal remains active.
- Version-checked updates return `409` on conflicting edits. Resolved history and signal-clear timestamps survive restarts.
- Signal observations and decisions are additive and cleared by **Reset Demo** on both SQLite and Postgres.
- API: `GET /api/exceptions`, `GET /api/exceptions/{id}`, and `PATCH /api/exceptions/{id}`. List filters support `include_resolved`, `status`, `severity`, and `kind`.

See `docs/checkpoint-4.md` for the selected scope and implementation decisions. No external Checkpoint 4 specification was present in the repository.

## End-to-End Demo Walkthrough (CP1 + CP2 + CP3 + CP4)

1. **Live Truck Movement & Hub Pins (CP1 + CP2):** Open `http://localhost:5173` (or `/landing/` for the landing page). Trucks drive across Bengaluru & Karnataka while bordered `HUB` pins display each regional hub's stock health.
2. **Delay Truck → Instant Stockout Prediction:** Open **Demo scenarios**, select `SHP-101`, and click **Simulate a delay**. `SHP-101` stamps `AT RISK` (`+90m`), **Promises on Track %** drops, and the **Stock & restocking** tab badge immediately alerts on `HUB-ECITY` (`SKU-COPY-20` jumps to `CRITICAL` with a `P50`/`P90` forecast deficit and a ranked restock recommendation).
3. **Compare Sources & Approve Dispatch:** Switch to **Stock & restocking**, inspect the 48h SVG depletion curve, and review the restock rationale. Choose a supplier reorder or donor-hub transfer, compare cost, travel time, and current dispatch reliability, then click **Approve restock**. A live replenishment (`Restock` or `Transfer`) truck appears on the map; follow it in the shipment drawer and use **View delivery** in recent restocks. On delivery, the destination is credited exactly once.
4. **Inspect Supplier Evidence (CP3):** Open **Supplier scorecard** in **Stock & restocking**. Compare observed scores, completed deliveries, on-time rates, delay/silence incidents, and current risk. Select **View scorecard** for the latest delivery evidence and telemetry provenance. Hub transfers do not count as supplier deliveries; a missing score means no completed supplier history, not zero performance.
5. **Silence, Recovery, Demand Surge & Supplier Outage:** Click **Pause location updates** (wait `15s` for `SILENT`), then **Resume movement** to restore telemetry. Use **Demo: increase demand**, or **Demo: make unavailable** beside a supplier to test alternate suppliers or lateral hub transfers. Current outages and delayed shipments update separately from historical scores.
6. **Resolve an Exception (CP4):** Open **Exceptions**, select a case, review its live evidence, assign an owner, and start work. Resolve it with a decision note; the underlying signal remains separately visible until the shipment, stock forecast, or supplier state actually recovers. Resolved history remains available through **Include resolved**.
7. **Stock Check & Ask Ops Agent:** Click **Check stock** to review low-stock products and delivery risks. Stock checks allow up to 90 seconds; exception scans and other requests allow up to 60 seconds. Enable **Restock automatically** with a spend cap for guarded dispatching, or ask *"What if Mysuru mill goes offline?"* in **Ask about your stock**.
8. **Reset Demo:** Click **Reset demo**, review the confirmation, and reset CP1 shipments (`15` on-time, `100.0%`), seeded CP2 inventory, forecasts, supplier outages, restock queues, and CP4 observations/decisions. Supplier evidence then reflects the restored seeded shipment history. Custom hubs and their inventory/demand history are preserved.

---

## API & WebSocket Reference

### REST Endpoints
- `GET /health` — Health check (`{"status": "ok"}`)
- `POST /api/events` — Idempotent event ingestion (`EventIn` -> `EventIngestResult`; `404` unknown shipment, `422` invalid/out-of-range coords or ETA; credits inventory once on `delivered`)
- `GET /api/shipments` — All active & seeded shipments (`shipment_kind`, `hub_id`, `sku_id`, `telemetry_source`) + KPIs
- `POST /api/shipments` — Create an operator order/promise/shipment with destination inventory link (`201`, `422` invalid hub/SKU/supplier)
- `POST /api/live/{id}/connect` — Attach a phone to a shipment and ingest its first real GPS fix
- `POST /api/live/{id}/ping` — Ingest real coordinates/accuracy, compute remaining road ETA or explicit straight-line fallback/off-route estimate including stationary time
- `POST /api/live/{id}/deliver` — Confirm phone delivery through the existing single-credit inventory flow
- `POST /api/live/{id}/release` — Release phone ownership and allow simulator recovery
- `GET /api/shipments/{id}` — Shipment details + chronological append-only `events` timeline
- `GET /api/inventory` — Full CP2 dashboard snapshot (hubs with active/custom lifecycle, SKUs, suppliers, inventory items with forecasts, restock recommendations, `AgentRun` traces, autopilot policy)
- `GET /api/suppliers/scorecards` — Completed-delivery evidence and observed demo scores for all suppliers; current dispatch reliability is separate
- `GET /api/suppliers/{supplier_id}/scorecard` — One supplier's scorecard, recent delivery evidence, and telemetry provenance (`404` unknown supplier)
- `GET /api/exceptions` — Live exception cases and summary; filters: `include_resolved`, `status`, `severity`, `kind`
- `GET /api/exceptions/{exception_id}` — One case's evidence, workflow state, and decision history (`404` unknown case)
- `PATCH /api/exceptions/{exception_id}` — Assign ownership, start work, add a note, resolve, or reopen with `expected_version` (`409` stale version, `422` invalid decision)
- `POST /api/hubs` — Create a custom hub with an initial inventory lane (`201`, `409` duplicate/invalid configuration)
- `PATCH /api/hubs/{id}` — Edit name/region/coordinates or activate/deactivate a hub; deactivation pauses its operational forecasts and closes pending recommendations
- `DELETE /api/hubs/{id}?cascade=true` — Permanently delete an unused, inactive custom hub after explicit confirmation (`409` for seeded/referenced hubs or missing confirmation)
- `GET /api/inventory/{hub_id}/{sku_id}/forecast` — Hourly `P50`/`P90` depletion curve and drivers
- `POST /api/restocks/run` — Run `Observe → Predict → Optimize → Act` cycle on demand
- `POST /api/restocks/{rec_id}/approve` — Approve (with optional quantity/source override) & dispatch a live CP1 replenishment shipment
- `POST /api/restocks/{rec_id}/dismiss` — Dismiss a pending recommendation
- `POST /api/agent/autopilot` — Enable/disable Autopilot and update max spend cap
- `POST /api/agent/ask` — Query the Ops Agent (optional Gemini/OpenAI with deterministic fallback)
- `POST /api/chaos/delay/{id}` / `silence/{id}` / `resume/{id}` / `duplicate/{id}` — Shipment telemetry chaos & recovery controls
- `POST /api/chaos/demand-surge` — Toggle 3x demand surge on a `(hub_id, sku_id)`
- `POST /api/chaos/supplier-outage/{supplier_id}` — Toggle supplier disruption & trigger agent reroute
- `POST /api/chaos/reset` — Atomically resets CP1 + CP2 operational state and CP4 observations/decisions, then broadcasts `state_sync`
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
- Set `DATABASE_URL` (Supabase Postgres) and `CORS_ORIGINS` (for this deployment, `https://papertrail-astra.vercel.app`).

### Frontend (Vercel — `frontend/vercel.json`)
- Set Vercel Root Directory to `frontend`.
- Set `VITE_API_URL` to your Render backend URL (for this deployment, `https://papertrail-api-dvnd.onrender.com`). `VITE_WS_URL` derives `wss://.../ws/live` automatically.
- `/` serves the React dashboard; `/landing/` serves the static landing page, whose **Open dashboard** button links back to `/`. `vercel.json` preserves both routes.
- Optionally set `VITE_CARTO_API_KEY` for CARTO Dark Matter vector tiles.

---

## Known Limitations
- **Single-instance in-memory simulator & WS manager:** Designed for single-process deployment (per CP1 constraints); horizontal multi-worker scaling would require shared state/pubsub. Postgres uses at most 8 application connections and simulator bursts are capped at 4 concurrent event posts to fit the observed 15-client Supabase free session-pool budget.
- **Phone browser limitations:** Keep the driver page in the foreground with location enabled; mobile OS/browser policies may pause GPS when locked/backgrounded. A wake lock is requested where supported. Render cold starts may delay the first upload; the page retries and reconnects automatically.
- **ETA and scope:** OSRM/Valhalla road routes and duration are estimates, not live traffic. Public routing services have no uptime SLA; requests are throttled, cached, and fail over between providers. Straight-line geometry is used only when every provider fails, and an existing road is preserved on phone reconnect. Off-route phones use straight-line ETA rather than silently claiming a road estimate. Automatic rerouting is not yet implemented. These endpoints are demo/public by design; add authentication before using them for real customer operations.
- **Supabase:** `live_tracking`, `shipment_route_plans`, `hub_states`, `exception_cases`, and `exception_activities` remain additive. Existing simulated routes backfill at startup without a reset. Batch silence events keep their full shipment IDs in the event log; the bounded agent-run trigger stores a shipment count. The production fleet backfill and live map were smoke-tested on Supabase; use the normal demo reset only when deliberately restoring the seeded operational baseline.
- **Frontend tests mock `maplibre-gl`:** React/Vitest tests verify UI, KPIs, drawer, Chaos Panel, and WS reconnect in `jsdom`; WebGL map rendering should be visually verified in Chrome.
