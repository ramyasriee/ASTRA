# ChainPulse — Supply Chain Logistics & Dispatch Control Tower

Zero-dependency **Python 3.15 + SQLite** backend with a self-contained interactive **Logistics & Dispatch Control Tower** web application.

## Features
- **Control Tower Overview**: Real-time KPI summary cards, interactive US corridor & hub network map (clickable hubs & live shipment routes), active exception alerts feed, and interactive 14-day KPI & hub inventory charts.
- **Shipment Pipeline**: Toggle between a 5-stage Kanban board (`Pending Dispatch` → `In Transit` → `Inspection / Hold` → `Out for Delivery` → `Delivered`) and a filterable Dispatch Table, plus a slide-over Checkpoint Inspector and `+ New Dispatch` modal.
- **Route & ETA Monitor**: Live SLA tracking comparing scheduled vs. projected ETAs, delay root-cause tags, and 1-click **Expedite / Reroute** mitigation.
- **Warehouse Transfers & Inventory**: Multi-hub SKU inventory matrix with low-stock warnings and an inter-warehouse transfer pipeline (`Requested` → `Approved` → `In Transit` → `Completed`) that automatically updates source and destination SQLite inventory balances on completion.
- **Hackathon Demo Controls**: `Simulate Disruption` button to trigger a live corridor bottleneck during your pitch, and `Reset Demo` to restore the seeded baseline.

## Run Locally
```powershell
cd C:\Users\G\.gemini\antigravity\scratch\supply-chain-logistics
C:\Users\G\AppData\Local\Python\bin\python.exe server.py
```
Then open `http://127.0.0.1:8080` in your browser.
