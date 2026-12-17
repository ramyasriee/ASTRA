# PaperTrail — Dunder Mifflin Supply Chain Control Room

> **We track promises, not trucks.** Every order is a delivery promise. PaperTrail answers: *Will we keep it? If not, why? Who is affected? How do we save it?*

Built for **EXCEPTIONS 2026 — Path 4: The Dunder Mifflin Supply Chain Disaster** (Checkpoint 1: Real-Time Visibility).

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

### Core Engineering Invariants
- **Append-only `events` table**: Source of truth (`event_id` UUID unique). `shipments` and `promises` hold projected current state.
- **Idempotent ingestion**: Re-sending the same `event_id` returns `{"status": "duplicate", "applied": false}` with zero state mutation.
- **Out-of-order protection**: Late events (`occurred_at < shipment.last_event_at`) are recorded in `events` for auditability without regressing `shipments` status or coordinates.
- **Timer-based silence detection**: Background sweep marks active shipments `silent` if no ping arrives within `SILENCE_THRESHOLD_SECONDS` (default `15s`).
- **Auto-reconnect + full state refetch**: WebSocket client reconnects with exponential backoff and refetches `GET /api/shipments` on reconnect.
- **Simulated data transparency**: All telemetry in Checkpoint 1 is simulated and explicitly labeled `Simulated Feed` in the UI and `"simulated": true` in API responses.

---

## Project Structure

```text
├── backend/
│   ├── app/
│   │   ├── api/routes.py        # Thin FastAPI HTTP endpoints
│   │   ├── models/tables.py     # SQLAlchemy ORM (SQLite + Postgres JSONB portable)
│   │   ├── models/schemas.py    # Pydantic request/response contracts
│   │   ├── services/ingestion.py# Idempotent ingestion, projection, silence timer
│   │   ├── services/seed.py     # 15 Dunder Mifflin Bengaluru/Karnataka routes + reset
│   │   ├── simulator/runner.py  # In-process async simulator via POST /api/events
│   │   ├── ws/manager.py        # Native WebSocket connection & broadcast manager
│   │   ├── config.py            # Env-driven Pydantic settings
│   │   ├── db.py                # Async SQLAlchemy engine & session factory
│   │   └── main.py              # FastAPI app, /ws/live, lifespan tasks
│   ├── tests/
│   │   ├── test_vertical_slice.py
│   │   └── test_cp1_acceptance.py
│   ├── pytest.ini
│   └── requirements.txt
├── frontend/
│   └── src/
│       ├── components/          # HeaderKPI, LiveMap, ShipmentList, ShipmentDrawer, ChaosPanel
│       ├── hooks/               # useLiveShipments (WS + auto-reconnect + refetch)
│       ├── lib/                 # API client & TypeScript interfaces
│       ├── pages/               # DashboardPage
│       └── App.tsx
├── .env.example
├── .gitignore
└── README.md
```

---

## Quickstart (Fresh Clone)

### Prerequisites
- Python **3.11+**
- Node.js **20+** and `npm`

### 1. Configure Environment (optional for local SQLite)
Copy `.env.example` to `.env` in the repo root (or in `backend/.env` if running from `backend/`):
```bash
cp .env.example .env
```
To connect to **Supabase Postgres**, set `DATABASE_URL` in `.env`:
```env
DATABASE_URL=postgresql+asyncpg://postgres:<PASSWORD>@db.<PROJECT>.supabase.co:5432/postgres
```

### 2. Start the Backend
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
The backend automatically initializes the database, seeds **15 Dunder Mifflin paper shipments**, starts the **silence timer**, and starts the **in-process simulator** posting GPS pings to `POST /api/events`.

### 3. Start the Frontend
In a second terminal:
```bash
cd frontend
npm install
npm run dev
```
Open **http://localhost:5173**.

---

## Running Automated Tests

```bash
cd backend
.venv\Scripts\python.exe -m pytest -v
```
Frontend typecheck and production build:
```bash
cd frontend
npm run typecheck
npm run build
```

---

## Demo Walkthrough (CP1 Acceptance Checks)

1. **Live Truck Movement**: Open `http://localhost:5173`. All 15 trucks move across the dark Bengaluru & Karnataka MapLibre map without refreshing; header `Promises on Track %` reflects real state.
2. **Silence Detection**: Select a shipment in **Chaos Controls** and click **Silence Truck**. Within `15s` (`SILENCE_THRESHOLD_SECONDS`), the truck turns amber on the map, gets a red `SILENT` stamp, and logs `silence_detected` in its detail drawer timeline.
3. **Delay -> At Risk**: Click **Delay Truck**. An `eta_delayed` event is posted via `POST /api/events`, pushing `eta > due_at`. The card immediately gets a red `AT RISK` stamp and `Promises on Track %` drops.
4. **Duplicate Event Idempotency**: Click **Send Duplicate Event**. The feedback banner shows `{"status":"duplicate","applied":false}` and the drawer timeline stays unchanged.
5. **Out-of-Order Protection**: Post an older `occurred_at` event to `POST /api/events`:
   ```bash
   curl -X POST http://localhost:8000/api/events -H "Content-Type: application/json" \
     -d '{"event_id":"00000000-0000-0000-0000-000000000099","shipment_id":"SHP-101","type":"gps_ping","payload":{"lat":12.9716,"lng":77.5946,"eta":"2099-01-01T00:00:00Z"},"occurred_at":"2020-01-01T00:00:00Z"}'
   ```
   It returns `out_of_order_ignored`, appears in the audit timeline, and does **not** regress the truck's current position or status.
6. **Backend Restart Recovery**: Stop `uvicorn`, wait 2 seconds, and restart it. The UI shows `Reconnecting...`, then automatically switches back to `WS Live` and refetches full state without a browser reload.
7. **Reset Demo**: Click **Reset Demo** in the Chaos panel to restore all 15 promises to `on_time`.

---

## Checkpoint 1 Submission Checklist
- [ ] All 8 backend `pytest` tests passing
- [ ] Frontend `npm run typecheck` and `npm run build` passing
- [ ] End-to-end live demo verified in browser (`http://localhost:5173`)
- [ ] No `.env` or secrets committed (`git status` clean)
- [ ] Pushed to GitHub `main`
