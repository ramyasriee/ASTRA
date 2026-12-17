# PaperTrail — Supply Chain Control Room

> **We track promises, not trucks.** Every order is a delivery promise. PaperTrail answers: *Will we keep it? If not, why? Who is affected? How do we save it?*

Built for **EXCEPTIONS 2026 — Path 4: The Dunder Mifflin Supply Chain Disaster** (Checkpoint 1: Real-Time Shipment Visibility, configured for **Bengaluru & Karnataka, India**).

- **CP1 Deadline:** `[TBD]`
- **Team Size:** `[TBD]`

---

## Problem Statement
A paper shipment goes missing, suppliers delay deliveries, and customers threaten to cancel. PaperTrail turns raw, unreliable telemetry into promise-level visibility using an immutable append-only event log, real-time WebSocket streaming, automated silence detection, and an interactive control-room dashboard.

## Key Features
- **Append-only `events` table** (`UUID` unique, `JSONB` on Postgres / `JSON` on SQLite) as the single source of truth; `shipments` and `promises` hold projected current state.
- **Idempotent & monotonic ingestion:** Duplicate `event_id`s are safely ignored (`duplicate`); late out-of-order events (`occurred_at < last_event_at`) are stored for auditability without regressing state (`out_of_order_ignored`); delivered shipments ignore invalid movement/delay mutations (`ignored_delivered`).
- **Timer-based silence detection:** Background asyncio sweep marks active shipments `silent` if no ping arrives within `SILENCE_THRESHOLD_SECONDS` (`15s` default) and records a `silence_detected` event.
- **Continuous staggered simulator:** 15 seeded Bengaluru & Karnataka shipments depart in staggered waves and take ~6–8 minutes per route (`step_delta=0.004`, `1.5s` ticks), posting events through `POST /api/events`.
- **Resilient live dashboard:** Cream paper + manila-folder UI with dark MapLibre GL map (CARTO Dark Matter vector style when `VITE_CARTO_API_KEY` is set, automatic keyless raster fallback), red stamped alerts, **Promises on Track %** KPI, Chaos Controls, event-timeline drawer, and WS auto-reconnect with full state refetch.
- **Simulated data transparency:** All Checkpoint 1 telemetry is labeled `Simulated Feed` in the UI and `"simulated": true` in API/WS payloads.

---

## Architecture

```mermaid
flowchart LR
    Sim["In-Process Simulator<br/>(httpx -> POST /api/events)"] -->|HTTP POST| API["FastAPI API<br/>(/api/events, /api/shipments, /api/chaos)"]
    API --> Svc["Services Layer<br/>(ingestion, projection, silence_monitor)"]
    Svc --> DB[("SQLite / Supabase Postgres<br/>suppliers, orders, promises,<br/>shipments, events [append-only]")]
    Svc --> WS["WebSocket Manager<br/>(/ws/live)"]
    Timer["Silence Timer (3s sweep)<br/>(threshold = 15s default)"] --> Svc
    WS -->|Live JSON updates| UI["React + Vite + Tailwind<br/>+ MapLibre GL Control Room"]
    UI -->|Initial load &<br/>reconnect refetch| API
```

## Technology Stack
- **Frontend:** React 18, TypeScript, Vite 6, Tailwind CSS v4, MapLibre GL, Lucide Icons, Vitest + React Testing Library
- **Backend:** Python 3.11+, FastAPI, Uvicorn, Pydantic v2 / pydantic-settings, SQLAlchemy 2 (async), `aiosqlite`, `asyncpg`, `httpx`, `pytest`
- **Database:** SQLite locally (zero setup), PostgreSQL / Supabase via `DATABASE_URL`
- **Deployment:** Render (backend single instance via `render.yaml`) & Vercel (frontend via `frontend/vercel.json`)

---

## Folder Structure

```text
├── backend/
│   ├── app/
│   │   ├── api/routes.py          # Thin FastAPI HTTP endpoints
│   │   ├── models/tables.py       # SQLAlchemy ORM (UUID + JSON/JSONB portable)
│   │   ├── models/schemas.py      # Pydantic request/response contracts
│   │   ├── services/ingestion.py  # Idempotent ingestion, projection, silence timer
│   │   ├── services/seed.py       # 15 Bengaluru/Karnataka routes + reset
│   │   ├── simulator/runner.py    # In-process staggered async simulator
│   │   ├── ws/manager.py          # Native WebSocket connection manager
│   │   ├── config.py              # Env-driven Pydantic settings
│   │   ├── db.py                  # Async SQLAlchemy engine & Postgres SSL/URL normalizer
│   │   └── main.py                # FastAPI app, /ws/live, CORS, lifespan tasks
│   ├── tests/
│   │   ├── test_vertical_slice.py
│   │   └── test_cp1_acceptance.py
│   ├── pytest.ini
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── __tests__/             # Vitest + React Testing Library specs
│   │   ├── components/            # HeaderKPI, LiveMap, ShipmentList, ShipmentDrawer, ChaosPanel
│   │   ├── hooks/                 # useLiveShipments (WS + auto-reconnect + refetch)
│   │   ├── lib/                   # API/WS URL derivation, status metadata, UTC formatters
│   │   ├── pages/                 # DashboardPage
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
| `SIMULATOR_SPEED` | `1.0` | Simulator route speed multiplier (`0.2`–`10.0`) |
| `SIMULATOR_TICK_SECONDS` | `1.5` | Seconds between simulator ping ticks |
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

## Chaos Panel & Demo Walkthrough

1. **Live Truck Movement:** Open `http://localhost:5173`. Trucks depart in staggered waves and advance smoothly across Bengaluru & Karnataka without refreshing.
2. **Delay Truck:** Select an active shipment in **Chaos Controls** and click **Delay Truck**. An `eta_delayed` event is posted to `POST /api/events`; the shipment turns `AT RISK` (red stamp) and **Promises on Track %** drops immediately.
3. **Silence Truck:** Select an active shipment and click **Silence Truck**. After `15s` (`SILENCE_THRESHOLD_SECONDS`), the background timer logs `silence_detected` and stamps the card `SILENT`.
4. **Send Duplicate Event:** Click **Send Duplicate Event**. The feedback banner shows `{"status":"duplicate","applied":false}` and the drawer timeline adds no duplicate row.
5. **Out-of-Order Event:** Post a stale `occurred_at` event:
   ```bash
   curl -X POST http://localhost:8000/api/events -H "Content-Type: application/json" \
     -d '{"event_id":"00000000-0000-0000-0000-000000000099","shipment_id":"SHP-101","type":"gps_ping","payload":{"lat":12.9716,"lng":77.5946,"eta":"2099-01-01T00:00:00Z"},"occurred_at":"2020-01-01T00:00:00Z"}'
   ```
   Returns `out_of_order_ignored`, records the event in the timeline, and does not regress current status or position.
6. **Reset Demo:** Click **Reset Demo** to wipe Chaos flags, re-seed all 15 shipments at `on_time` (`100.0%`), reset simulator departure ticks, and broadcast `state_sync` to all WebSocket clients.

---

## API & WebSocket Reference

### REST Endpoints
- `GET /health` — Health check (`{"status": "ok"}`)
- `POST /api/events` — Idempotent event ingestion (`EventIn` -> `EventIngestResult`; returns `404` for unknown shipment, `422` for malformed lat/lng/eta)
- `GET /api/shipments` — All 15 shipments + computed KPIs (`promises_on_track_pct`, status counts, `"simulated": true`)
- `GET /api/shipments/{id}` — Shipment details + chronological append-only `events` timeline
- `POST /api/chaos/delay/{id}` — Delays active shipment ETA by `+90m` (`409` if already `delivered`)
- `POST /api/chaos/silence/{id}` — Pauses simulator pings for shipment (`409` if already `delivered`)
- `POST /api/chaos/duplicate/{id}` — Re-sends last event `event_id` through `POST /api/events`
- `POST /api/chaos/reset` — Resets DB seed + simulator state + broadcasts `state_sync`
- `POST /api/simulator/speed` — Updates simulator speed (`0.2`–`10.0`)

### WebSocket `/ws/live`
- **On connect:** Server sends `{"type": "state_sync", "simulated": true, "dashboard": {...}}`.
- **On live event:** Server broadcasts `{"type": "shipment_updated", "simulated": true, "shipment": {...}, "kpis": {...}}` (or `{"type": "event_recorded", "simulated": true, "shipment_id": "..."}` for audit-only events).
- **Reconnect:** Client automatically reconnects with exponential backoff (`750ms`–`5000ms`) and calls `GET /api/shipments` on reconnect.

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
