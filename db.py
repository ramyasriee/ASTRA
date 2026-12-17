"""SQLite persistence, Dunder Mifflin paper supply chain seed data, and live event stream."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DB_PATH = DATA_DIR / "logistics.db"

PIPELINE_STAGES = [
    "Pending Dispatch",
    "In Transit",
    "Inspection / Hold",
    "Out for Delivery",
    "Delivered",
]


def _utc_iso(offset_hours: float = 0.0) -> str:
    dt = datetime.now(timezone.utc) + timedelta(hours=offset_hours)
    return dt.replace(microsecond=0).isoformat()


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    try:
        yield conn
    finally:
        conn.close()


def _log_event(conn: sqlite3.Connection, level: str, shipment_id: str | None, message: str) -> None:
    conn.execute(
        "INSERT INTO events (level, shipment_id, message, created_at) VALUES (?, ?, ?, ?)",
        (level, shipment_id, message, _utc_iso(0)),
    )


def init_db(force_reset: bool = False) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    with get_connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS hubs (
                id TEXT PRIMARY KEY,
                code TEXT NOT NULL,
                name TEXT NOT NULL,
                city TEXT NOT NULL,
                state TEXT NOT NULL,
                region TEXT NOT NULL,
                map_x REAL NOT NULL,
                map_y REAL NOT NULL,
                capacity_units INTEGER NOT NULL,
                active_docks INTEGER NOT NULL,
                total_docks INTEGER NOT NULL,
                manager TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'Operational'
            );

            CREATE TABLE IF NOT EXISTS inventory (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                hub_id TEXT NOT NULL REFERENCES hubs(id) ON DELETE CASCADE,
                sku TEXT NOT NULL,
                name TEXT NOT NULL,
                category TEXT NOT NULL,
                qty_on_hand INTEGER NOT NULL,
                qty_reserved INTEGER NOT NULL,
                reorder_point INTEGER NOT NULL,
                unit_cost REAL NOT NULL,
                UNIQUE(hub_id, sku)
            );

            CREATE TABLE IF NOT EXISTS shipments (
                id TEXT PRIMARY KEY,
                tracking_code TEXT NOT NULL UNIQUE,
                origin_hub_id TEXT NOT NULL REFERENCES hubs(id),
                dest_hub_id TEXT NOT NULL REFERENCES hubs(id),
                carrier TEXT NOT NULL,
                transport_mode TEXT NOT NULL,
                priority TEXT NOT NULL,
                stage TEXT NOT NULL,
                is_delayed INTEGER NOT NULL DEFAULT 0,
                delay_hours REAL NOT NULL DEFAULT 0,
                delay_reason TEXT DEFAULT '',
                progress_pct INTEGER NOT NULL DEFAULT 0,
                sku_summary TEXT NOT NULL,
                total_units INTEGER NOT NULL,
                weight_kg INTEGER NOT NULL,
                dispatched_at TEXT NOT NULL,
                scheduled_eta TEXT NOT NULL,
                projected_eta TEXT NOT NULL,
                checkpoints_json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS transfers (
                id TEXT PRIMARY KEY,
                from_hub_id TEXT NOT NULL REFERENCES hubs(id),
                to_hub_id TEXT NOT NULL REFERENCES hubs(id),
                sku TEXT NOT NULL,
                sku_name TEXT NOT NULL,
                quantity INTEGER NOT NULL,
                status TEXT NOT NULL,
                reason TEXT NOT NULL,
                requested_by TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS kpi_daily (
                day_label TEXT PRIMARY KEY,
                day_index INTEGER NOT NULL,
                dispatched_count INTEGER NOT NULL,
                delivered_count INTEGER NOT NULL,
                on_time_pct REAL NOT NULL,
                avg_transit_hrs REAL NOT NULL,
                inventory_turnover REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS alerts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                severity TEXT NOT NULL,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                shipment_id TEXT,
                resolved INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                level TEXT NOT NULL,
                shipment_id TEXT,
                message TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )

        if force_reset:
            conn.executescript(
                """
                DELETE FROM events;
                DELETE FROM alerts;
                DELETE FROM kpi_daily;
                DELETE FROM transfers;
                DELETE FROM shipments;
                DELETE FROM inventory;
                DELETE FROM hubs;
                """
            )
            _seed_data(conn)
        else:
            existing_hubs = conn.execute("SELECT COUNT(*) FROM hubs").fetchone()[0]
            if existing_hubs == 0:
                _seed_data(conn)


def _seed_data(conn: sqlite3.Connection) -> None:
    # Dunder Mifflin Paper Co. Regional Branches & Mills
    hubs = [
        ("HUB-SCR", "SCR-01", "Scranton Paper Mill & Flagship Warehouse", "Scranton", "PA", "Northeast", 465, 255, 18000, 14, 16, "Darryl Philbin", "Operational"),
        ("HUB-NYC", "NYC-02", "Manhattan Corporate Paper Hub", "New York", "NY", "Metro", 715, 290, 16500, 13, 16, "David Wallace", "Operational"),
        ("HUB-STM", "STM-03", "Stamford Coastal Fulfillment DC", "Stamford", "CT", "East", 785, 225, 14500, 10, 12, "Karen Filippelli", "Operational"),
        ("HUB-UTC", "UTC-04", "Utica Upstate Paper Depot", "Utica", "NY", "Upstate", 545, 145, 14000, 9, 12, "Stanley Hudson", "Operational"),
        ("HUB-BUF", "BUF-05", "Buffalo Great Lakes Cross-Dock", "Buffalo", "NY", "West NY", 205, 165, 16000, 12, 14, "Michael Scott", "Operational"),
    ]
    conn.executemany(
        """
        INSERT INTO hubs (id, code, name, city, state, region, map_x, map_y, capacity_units, active_docks, total_docks, manager, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        hubs,
    )

    inventory_rows = [
        # SCR-01
        ("HUB-SCR", "DM-CPY-20", "20lb Multipurpose Copy Paper (Cases)", "Copy Paper", 3200, 420, 800, 42.0),
        ("HUB-SCR", "DM-GLS-85", "8.5x11 Glossy Presentation Reams", "Specialty", 2400, 310, 700, 68.0),
        ("HUB-SCR", "DM-CRD-110", "Heavyweight Recycled Cardstock", "Cardstock", 2150, 290, 600, 84.0),
        ("HUB-SCR", "DM-LGL-14", "Legal Ledger Paper Rolls", "Ledger", 2800, 250, 650, 56.0),
        ("HUB-SCR", "DM-LBL-500", "Thermal Shipping Label Packs", "Packaging", 3400, 380, 900, 34.0),
        # NYC-02
        ("HUB-NYC", "DM-CPY-20", "20lb Multipurpose Copy Paper (Cases)", "Copy Paper", 710, 240, 900, 42.0),  # Low stock
        ("HUB-NYC", "DM-GLS-85", "8.5x11 Glossy Presentation Reams", "Specialty", 2300, 390, 700, 68.0),
        ("HUB-NYC", "DM-CRD-110", "Heavyweight Recycled Cardstock", "Cardstock", 1950, 210, 600, 84.0),
        ("HUB-NYC", "DM-LGL-14", "Legal Ledger Paper Rolls", "Ledger", 2100, 320, 650, 56.0),
        ("HUB-NYC", "DM-LBL-500", "Thermal Shipping Label Packs", "Packaging", 2650, 400, 800, 34.0),
        # STM-03
        ("HUB-STM", "DM-CPY-20", "20lb Multipurpose Copy Paper (Cases)", "Copy Paper", 1850, 280, 700, 42.0),
        ("HUB-STM", "DM-GLS-85", "8.5x11 Glossy Presentation Reams", "Specialty", 540, 180, 650, 68.0),  # Low stock
        ("HUB-STM", "DM-CRD-110", "Heavyweight Recycled Cardstock", "Cardstock", 1600, 220, 550, 84.0),
        ("HUB-STM", "DM-LGL-14", "Legal Ledger Paper Rolls", "Ledger", 1920, 190, 600, 56.0),
        ("HUB-STM", "DM-LBL-500", "Thermal Shipping Label Packs", "Packaging", 2240, 250, 750, 34.0),
        # UTC-04
        ("HUB-UTC", "DM-CPY-20", "20lb Multipurpose Copy Paper (Cases)", "Copy Paper", 2100, 220, 700, 42.0),
        ("HUB-UTC", "DM-GLS-85", "8.5x11 Glossy Presentation Reams", "Specialty", 1740, 260, 600, 68.0),
        ("HUB-UTC", "DM-CRD-110", "Heavyweight Recycled Cardstock", "Cardstock", 480, 140, 550, 84.0),  # Low stock
        ("HUB-UTC", "DM-LGL-14", "Legal Ledger Paper Rolls", "Ledger", 1890, 200, 600, 56.0),
        ("HUB-UTC", "DM-LBL-500", "Thermal Shipping Label Packs", "Packaging", 2050, 210, 700, 34.0),
        # BUF-05
        ("HUB-BUF", "DM-CPY-20", "20lb Multipurpose Copy Paper (Cases)", "Copy Paper", 2680, 340, 800, 42.0),
        ("HUB-BUF", "DM-GLS-85", "8.5x11 Glossy Presentation Reams", "Specialty", 1980, 240, 650, 68.0),
        ("HUB-BUF", "DM-CRD-110", "Heavyweight Recycled Cardstock", "Cardstock", 1820, 210, 550, 84.0),
        ("HUB-BUF", "DM-LGL-14", "Legal Ledger Paper Rolls", "Ledger", 520, 160, 650, 56.0),  # Low stock
        ("HUB-BUF", "DM-LBL-500", "Thermal Shipping Label Packs", "Packaging", 2950, 320, 850, 34.0),
    ]
    conn.executemany(
        """
        INSERT INTO inventory (hub_id, sku, name, category, qty_on_hand, qty_reserved, reorder_point, unit_cost)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        inventory_rows,
    )

    def mk_checkpoints(origin: str, dest: str, stage: str, delayed: bool) -> str:
        steps = [
            {"label": f"Paper Manifest Signed ({origin})", "done": True, "time": _utc_iso(-24)},
            {"label": f"Palletized & Departed ({origin})", "done": stage != "Pending Dispatch", "time": _utc_iso(-18)},
            {
                "label": "I-81 / I-80 Corridor Transit",
                "done": stage in ("Inspection / Hold", "Out for Delivery", "Delivered"),
                "time": _utc_iso(-9),
            },
            {
                "label": "Moisture & Weight QA Check" if not delayed else "Delay Hold / Reroute Check",
                "done": stage in ("Out for Delivery", "Delivered"),
                "time": _utc_iso(-2),
            },
            {"label": f"Dock Unloaded ({dest})", "done": stage == "Delivered", "time": _utc_iso(3)},
        ]
        return json.dumps(steps)

    shipments = [
        (
            "DM-4011", "TRK-SCR-8841", "HUB-SCR", "HUB-NYC", "Dunder Fleet Line", "Box Truck",
            "Critical", "In Transit", 0, 0.0, "", 64,
            "20lb Multipurpose Copy Paper (480 cases)", 480, 5200,
            _utc_iso(-12), _utc_iso(5), _utc_iso(5),
            mk_checkpoints("SCR-01", "NYC-02", "In Transit", False),
        ),
        (
            "DM-4012", "TRK-BUF-8842", "HUB-BUF", "HUB-SCR", "Keystone Freight", "Linehaul Truck",
            "High", "In Transit", 1, 4.5, "I-90 snow squall slowing freight corridor", 48,
            "Legal Ledger Paper Rolls (300 rolls)", 300, 4150,
            _utc_iso(-18), _utc_iso(4), _utc_iso(8.5),
            mk_checkpoints("BUF-05", "SCR-01", "In Transit", True),
        ),
        (
            "DM-4013", "TRK-SCR-8843", "HUB-SCR", "HUB-STM", "Vance Refrigeration", "Climate Van",
            "Critical", "Out for Delivery", 0, 0.0, "", 92,
            "8.5x11 Glossy Presentation Reams (650 reams)", 650, 1980,
            _utc_iso(-10), _utc_iso(1.2), _utc_iso(1.0),
            mk_checkpoints("SCR-01", "STM-03", "Out for Delivery", False),
        ),
        (
            "DM-4014", "TRK-UTC-8844", "HUB-UTC", "HUB-NYC", "Empire Paper Express", "Linehaul Truck",
            "Standard", "Inspection / Hold", 1, 2.5, "Weigh-station pallet wrap inspection", 75,
            "Heavyweight Recycled Cardstock (360 pallets)", 360, 4890,
            _utc_iso(-20), _utc_iso(3), _utc_iso(5.5),
            mk_checkpoints("UTC-04", "NYC-02", "Inspection / Hold", True),
        ),
        (
            "DM-4015", "TRK-NYC-8845", "HUB-NYC", "HUB-STM", "Metro Rapid Courier", "Box Truck",
            "High", "In Transit", 0, 0.0, "", 58,
            "Thermal Shipping Label Packs (900 packs)", 900, 1420,
            _utc_iso(-6), _utc_iso(4), _utc_iso(4),
            mk_checkpoints("NYC-02", "STM-03", "In Transit", False),
        ),
        (
            "DM-4016", "TRK-STM-8846", "HUB-STM", "HUB-UTC", "Northeast Rail Cargo", "Intermodal Rail",
            "Standard", "Pending Dispatch", 0, 0.0, "", 10,
            "20lb Multipurpose Copy Paper (400 cases)", 400, 4400,
            _utc_iso(-1), _utc_iso(16), _utc_iso(16),
            mk_checkpoints("STM-03", "UTC-04", "Pending Dispatch", False),
        ),
        (
            "DM-4017", "TRK-BUF-8847", "HUB-BUF", "HUB-UTC", "Lakeside Carriers", "Box Truck",
            "High", "Out for Delivery", 0, 0.0, "", 89,
            "Heavyweight Recycled Cardstock (280 units)", 280, 3100,
            _utc_iso(-14), _utc_iso(1.5), _utc_iso(1.5),
            mk_checkpoints("BUF-05", "UTC-04", "Out for Delivery", False),
        ),
        (
            "DM-4018", "TRK-SCR-8848", "HUB-SCR", "HUB-BUF", "Dunder Fleet Line", "Linehaul Truck",
            "Standard", "Delivered", 0, 0.0, "", 100,
            "20lb Multipurpose Copy Paper (520 cases)", 520, 5600,
            _utc_iso(-28), _utc_iso(-3), _utc_iso(-3.4),
            mk_checkpoints("SCR-01", "BUF-05", "Delivered", False),
        ),
        (
            "DM-4019", "TRK-NYC-8849", "HUB-NYC", "HUB-BUF", "Empire Paper Express", "Intermodal Rail",
            "High", "Pending Dispatch", 0, 0.0, "", 12,
            "Legal Ledger Paper Rolls (340 rolls)", 340, 4650,
            _utc_iso(-1), _utc_iso(22), _utc_iso(22),
            mk_checkpoints("NYC-02", "BUF-05", "Pending Dispatch", False),
        ),
        (
            "DM-4020", "TRK-STM-8850", "HUB-STM", "HUB-NYC", "Metro Rapid Courier", "Box Truck",
            "Critical", "Delivered", 0, 0.0, "", 100,
            "8.5x11 Glossy Presentation Reams (420 reams)", 420, 1650,
            _utc_iso(-18), _utc_iso(-4), _utc_iso(-4.2),
            mk_checkpoints("STM-03", "NYC-02", "Delivered", False),
        ),
        (
            "DM-4021", "TRK-SCR-8851", "HUB-SCR", "HUB-UTC", "Keystone Freight", "Linehaul Truck",
            "Standard", "Inspection / Hold", 0, 0.0, "", 78,
            "Thermal Shipping Label Packs (700 packs)", 700, 1180,
            _utc_iso(-15), _utc_iso(4), _utc_iso(4),
            mk_checkpoints("SCR-01", "UTC-04", "Inspection / Hold", False),
        ),
    ]

    conn.executemany(
        """
        INSERT INTO shipments (
            id, tracking_code, origin_hub_id, dest_hub_id, carrier, transport_mode,
            priority, stage, is_delayed, delay_hours, delay_reason, progress_pct,
            sku_summary, total_units, weight_kg, dispatched_at, scheduled_eta,
            projected_eta, checkpoints_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        shipments,
    )

    transfers = [
        ("TRF-301", "HUB-SCR", "HUB-NYC", "DM-CPY-20", "20lb Multipurpose Copy Paper (Cases)", 450, "In Transit", "NYC Corporate HQ stock below reorder point", "David Wallace", _utc_iso(-14), _utc_iso(-6)),
        ("TRF-302", "HUB-SCR", "HUB-STM", "DM-GLS-85", "8.5x11 Glossy Presentation Reams", 350, "Approved", "Stamford Q4 client presentation surge", "Karen Filippelli", _utc_iso(-8), _utc_iso(-3)),
        ("TRF-303", "HUB-SCR", "HUB-UTC", "DM-CRD-110", "Heavyweight Recycled Cardstock", 300, "Requested", "Utica cardstock buffer replenishment", "Stanley Hudson", _utc_iso(-3), _utc_iso(-3)),
        ("TRF-304", "HUB-SCR", "HUB-BUF", "DM-LGL-14", "Legal Ledger Paper Rolls", 280, "Completed", "Buffalo legal ledger emergency restock", "Michael Scott", _utc_iso(-36), _utc_iso(-10)),
    ]
    conn.executemany(
        """
        INSERT INTO transfers (id, from_hub_id, to_hub_id, sku, sku_name, quantity, status, reason, requested_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        transfers,
    )

    today = datetime.now(timezone.utc).date()
    kpi_series = [
        (36, 33, 92.8, 14.2, 4.3),
        (41, 38, 93.6, 13.8, 4.4),
        (44, 40, 91.9, 14.9, 4.2),
        (39, 38, 95.1, 12.6, 4.5),
        (48, 43, 90.8, 15.2, 4.4),
        (52, 48, 93.4, 13.5, 4.6),
        (46, 45, 96.0, 12.1, 4.8),
        (51, 49, 95.2, 12.4, 4.9),
        (55, 50, 93.8, 13.2, 4.7),
        (57, 54, 95.5, 12.3, 5.0),
        (60, 56, 94.7, 12.8, 5.1),
        (54, 52, 96.2, 11.9, 5.2),
        (62, 57, 92.9, 13.9, 5.0),
        (66, 60, 94.4, 12.7, 5.3),
    ]
    kpi_rows = []
    for idx, (disp, deliv, otp, avg_t, turn) in enumerate(kpi_series):
        d = today - timedelta(days=len(kpi_series) - 1 - idx)
        kpi_rows.append((d.strftime("%b %d"), idx, disp, deliv, otp, avg_t, turn))

    conn.executemany(
        """
        INSERT INTO kpi_daily (day_label, day_index, dispatched_count, delivered_count, on_time_pct, avg_transit_hrs, inventory_turnover)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        kpi_rows,
    )

    alerts = [
        ("warning", "Snow Squall on BUF → SCR Corridor", "DM-4012 delayed +4.5h on I-90 corridor. Alternate route dispatch ready.", "DM-4012", 0, _utc_iso(-3)),
        ("info", "Weigh-Station Hold for DM-4014", "DM-4014 undergoing pallet-wrap audit (+2.5h) en route to NYC-02.", "DM-4014", 0, _utc_iso(-2)),
        ("warning", "Low Paper Stock at NYC-02", "20lb Multipurpose Copy Paper (DM-CPY-20) below reorder threshold (710 / 900 cases).", None, 0, _utc_iso(-1)),
    ]
    conn.executemany(
        """
        INSERT INTO alerts (severity, title, message, shipment_id, resolved, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        alerts,
    )

    seed_events = [
        ("info", "DM-4011", "DM-4011 (SCR-01 → NYC-02) GPS telemetry ping: 64% route completed"),
        ("warning", "DM-4012", "DM-4012 flagged +4.5h snow squall delay near I-90 exit 42"),
        ("success", "DM-4013", "DM-4013 (SCR-01 → STM-03) arrived at Stamford last-mile zone (92%)"),
        ("info", "DM-4015", "DM-4015 cleared George Washington Bridge checkpoint on schedule"),
    ]
    for lvl, sid, msg in seed_events:
        _log_event(conn, lvl, sid, msg)

    conn.commit()


def fetch_dashboard() -> dict[str, Any]:
    with get_connection() as conn:
        hubs = [dict(r) for r in conn.execute("SELECT * FROM hubs ORDER BY id").fetchall()]
        inventory = [dict(r) for r in conn.execute("SELECT * FROM inventory ORDER BY hub_id, sku").fetchall()]
        shipments_raw = [dict(r) for r in conn.execute("SELECT * FROM shipments ORDER BY dispatched_at DESC").fetchall()]
        transfers = [dict(r) for r in conn.execute("SELECT * FROM transfers ORDER BY created_at DESC").fetchall()]
        kpi_daily = [dict(r) for r in conn.execute("SELECT * FROM kpi_daily ORDER BY day_index ASC").fetchall()]
        alerts = [dict(r) for r in conn.execute("SELECT * FROM alerts WHERE resolved = 0 ORDER BY id DESC").fetchall()]
        events = [dict(r) for r in conn.execute("SELECT * FROM events ORDER BY id DESC LIMIT 18").fetchall()]

    hub_map = {h["id"]: h for h in hubs}

    hub_totals: dict[str, int] = {h["id"]: 0 for h in hubs}
    low_stock_count = 0
    total_inventory_value = 0.0
    for item in inventory:
        hub_totals[item["hub_id"]] = hub_totals.get(item["hub_id"], 0) + item["qty_on_hand"]
        total_inventory_value += item["qty_on_hand"] * item["unit_cost"]
        if item["qty_on_hand"] < item["reorder_point"]:
            low_stock_count += 1

    for h in hubs:
        used = hub_totals.get(h["id"], 0)
        h["used_units"] = used
        h["utilization_pct"] = round(min(100.0, (used / h["capacity_units"]) * 100.0), 1) if h["capacity_units"] else 0.0

    shipments = []
    for s in shipments_raw:
        s["checkpoints"] = json.loads(s.pop("checkpoints_json"))
        s["origin_code"] = hub_map[s["origin_hub_id"]]["code"]
        s["origin_city"] = f"{hub_map[s['origin_hub_id']]['city']}, {hub_map[s['origin_hub_id']]['state']}"
        s["dest_code"] = hub_map[s["dest_hub_id"]]["code"]
        s["dest_city"] = f"{hub_map[s['dest_hub_id']]['city']}, {hub_map[s['dest_hub_id']]['state']}"
        shipments.append(s)

    for t in transfers:
        t["from_code"] = hub_map[t["from_hub_id"]]["code"]
        t["to_code"] = hub_map[t["to_hub_id"]]["code"]

    active_shipments = [s for s in shipments if s["stage"] != "Delivered"]
    delayed_shipments = [s for s in shipments if s["is_delayed"] == 1 and s["stage"] != "Delivered"]
    delivered_count = len([s for s in shipments if s["stage"] == "Delivered"])
    on_time_active = len([s for s in shipments if s["is_delayed"] == 0])
    on_time_rate = round((on_time_active / len(shipments)) * 100.0, 1) if shipments else 100.0

    avg_transit = round(
        sum(k["avg_transit_hrs"] for k in kpi_daily[-7:]) / max(1, len(kpi_daily[-7:])), 1
    )

    return {
        "summary": {
            "active_shipments": len(active_shipments),
            "total_shipments": len(shipments),
            "delivered_shipments": delivered_count,
            "delayed_shipments": len(delayed_shipments),
            "on_time_rate_pct": on_time_rate,
            "avg_transit_hrs": avg_transit,
            "pending_transfers": len([t for t in transfers if t["status"] != "Completed"]),
            "low_stock_alerts": low_stock_count,
            "total_inventory_value": round(total_inventory_value, 2),
        },
        "hubs": hubs,
        "inventory": inventory,
        "shipments": shipments,
        "transfers": transfers,
        "kpi_daily": kpi_daily,
        "alerts": alerts,
        "events": events,
    }


def create_shipment(payload: dict[str, Any]) -> dict[str, Any]:
    origin_id = payload["origin_hub_id"]
    dest_id = payload["dest_hub_id"]
    if origin_id == dest_id:
        raise ValueError("Origin and destination hubs must be different.")

    carrier = payload.get("carrier", "Dunder Fleet Line").strip() or "Dunder Fleet Line"
    mode = payload.get("transport_mode", "Box Truck").strip() or "Box Truck"
    priority = payload.get("priority", "Standard")
    sku_summary = payload.get("sku_summary", "20lb Copy Paper Cases").strip() or "20lb Copy Paper Cases"
    total_units = max(1, int(payload.get("total_units", 100)))
    weight_kg = max(10, int(payload.get("weight_kg", total_units * 10)))
    eta_hours = max(2.0, float(payload.get("eta_hours", 12)))

    with get_connection() as conn:
        hubs = {r["id"]: dict(r) for r in conn.execute("SELECT * FROM hubs").fetchall()}
        if origin_id not in hubs or dest_id not in hubs:
            raise ValueError("Invalid origin or destination hub.")

        count = conn.execute("SELECT COUNT(*) FROM shipments").fetchone()[0] + 4011 + 1
        shp_id = f"DM-{count}"
        origin_code = hubs[origin_id]["code"]
        dest_code = hubs[dest_id]["code"]
        tracking = f"TRK-{origin_code[:3]}-{count * 2 + 820}"

        checkpoints = [
            {"label": f"Paper Manifest Signed ({origin_code})", "done": True, "time": _utc_iso(0)},
            {"label": f"Palletized & Departed ({origin_code})", "done": False, "time": _utc_iso(1)},
            {"label": "Corridor Transit", "done": False, "time": _utc_iso(eta_hours * 0.5)},
            {"label": "Moisture & Weight QA Check", "done": False, "time": _utc_iso(eta_hours * 0.85)},
            {"label": f"Dock Unloaded ({dest_code})", "done": False, "time": _utc_iso(eta_hours)},
        ]

        conn.execute(
            """
            INSERT INTO shipments (
                id, tracking_code, origin_hub_id, dest_hub_id, carrier, transport_mode,
                priority, stage, is_delayed, delay_hours, delay_reason, progress_pct,
                sku_summary, total_units, weight_kg, dispatched_at, scheduled_eta,
                projected_eta, checkpoints_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0.0, '', 10, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                shp_id, tracking, origin_id, dest_id, carrier, mode, priority,
                "Pending Dispatch", sku_summary, total_units, weight_kg,
                _utc_iso(0), _utc_iso(eta_hours), _utc_iso(eta_hours), json.dumps(checkpoints),
            ),
        )
        _log_event(conn, "info", shp_id, f"Dispatched {shp_id} ({origin_code} → {dest_code}): {sku_summary}")
        conn.commit()
    return {"id": shp_id, "tracking_code": tracking}


def update_shipment(shipment_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM shipments WHERE id = ?", (shipment_id,)).fetchone()
        if not row:
            raise ValueError(f"Shipment {shipment_id} not found.")
        s = dict(row)
        checkpoints = json.loads(s["checkpoints_json"])
        action = payload.get("action")

        stage = s["stage"]
        is_delayed = s["is_delayed"]
        delay_hours = s["delay_hours"]
        delay_reason = s["delay_reason"]
        progress_pct = s["progress_pct"]
        projected_eta = s["projected_eta"]

        if action == "advance":
            idx = PIPELINE_STAGES.index(stage) if stage in PIPELINE_STAGES else 0
            if idx < len(PIPELINE_STAGES) - 1:
                stage = PIPELINE_STAGES[idx + 1]
                progress_map = {
                    "Pending Dispatch": 10,
                    "In Transit": 52,
                    "Inspection / Hold": 76,
                    "Out for Delivery": 90,
                    "Delivered": 100,
                }
                progress_pct = progress_map[stage]
                for c_idx, cp in enumerate(checkpoints):
                    if c_idx <= idx + 1:
                        cp["done"] = True
                if stage == "Delivered":
                    is_delayed = 0
                    delay_hours = 0.0
                    delay_reason = ""
                    conn.execute("UPDATE alerts SET resolved = 1 WHERE shipment_id = ?", (shipment_id,))
                _log_event(conn, "success" if stage == "Delivered" else "info", shipment_id, f"{shipment_id} advanced to '{stage}' ({progress_pct}%)")
        elif action == "mitigate":
            is_delayed = 0
            delay_hours = 0.0
            delay_reason = "Rerouted via expedited paper courier"
            projected_eta = s["scheduled_eta"]
            progress_pct = min(95, max(progress_pct, 60))
            if stage == "Inspection / Hold":
                stage = "Out for Delivery"
                progress_pct = 88
            conn.execute("UPDATE alerts SET resolved = 1 WHERE shipment_id = ?", (shipment_id,))
            _log_event(conn, "success", shipment_id, f"{shipment_id} delay mitigated — SLA restored via priority relay")
        elif action == "delay":
            extra_hrs = float(payload.get("delay_hours", 4.0))
            reason = payload.get("delay_reason", "Corridor weather / traffic delay")
            is_delayed = 1
            delay_hours = round(delay_hours + extra_hrs, 1)
            delay_reason = reason
            eta_dt = datetime.fromisoformat(projected_eta) + timedelta(hours=extra_hrs)
            projected_eta = eta_dt.isoformat()
            conn.execute(
                """
                INSERT INTO alerts (severity, title, message, shipment_id, resolved, created_at)
                VALUES ('critical', ?, ?, ?, 0, ?)
                """,
                (f"Delay Reported on {shipment_id}", f"{reason} (+{extra_hrs}h impact).", shipment_id, _utc_iso(0)),
            )
            _log_event(conn, "warning", shipment_id, f"{shipment_id} flagged +{extra_hrs}h delay: {reason}")
        elif action == "tick":
            # Real-time telemetry pulse for active shipments
            if stage != "Delivered" and progress_pct < 98:
                progress_pct = min(98, progress_pct + 4)
                _log_event(conn, "info", shipment_id, f"{shipment_id} GPS ping: {progress_pct}% corridor progress")
        elif "stage" in payload and payload["stage"] in PIPELINE_STAGES:
            stage = payload["stage"]
            idx = PIPELINE_STAGES.index(stage)
            progress_pct = [10, 52, 76, 90, 100][idx]
            for c_idx, cp in enumerate(checkpoints):
                cp["done"] = c_idx <= idx

        conn.execute(
            """
            UPDATE shipments
            SET stage = ?, is_delayed = ?, delay_hours = ?, delay_reason = ?,
                progress_pct = ?, projected_eta = ?, checkpoints_json = ?
            WHERE id = ?
            """,
            (stage, is_delayed, delay_hours, delay_reason, progress_pct, projected_eta, json.dumps(checkpoints), shipment_id),
        )
        conn.commit()
    return {"id": shipment_id, "stage": stage, "is_delayed": is_delayed, "progress_pct": progress_pct}


def pulse_live_telemetry() -> dict[str, Any]:
    """Advances GPS telemetry on one active in-transit shipment for real-time demo."""
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT id, progress_pct, stage FROM shipments
            WHERE stage IN ('In Transit', 'Out for Delivery') AND progress_pct < 98
            ORDER BY progress_pct ASC LIMIT 1
            """
        ).fetchone()
        if not row:
            return {"updated": None}
        sid = row["id"]
        new_pct = min(98, row["progress_pct"] + 5)
        conn.execute("UPDATE shipments SET progress_pct = ? WHERE id = ?", (new_pct, sid))
        _log_event(conn, "info", sid, f"Live GPS telemetry update: {sid} now at {new_pct}% route completion")
        conn.commit()
        return {"updated": sid, "progress_pct": new_pct}


def create_transfer(payload: dict[str, Any]) -> dict[str, Any]:
    from_hub = payload["from_hub_id"]
    to_hub = payload["to_hub_id"]
    sku = payload["sku"]
    qty = int(payload["quantity"])
    reason = payload.get("reason", "Regional paper stock rebalancing").strip() or "Regional paper stock rebalancing"

    if from_hub == to_hub:
        raise ValueError("Source and destination hubs must be different.")
    if qty <= 0:
        raise ValueError("Quantity must be greater than zero.")

    with get_connection() as conn:
        src_item = conn.execute(
            "SELECT * FROM inventory WHERE hub_id = ? AND sku = ?", (from_hub, sku)
        ).fetchone()
        if not src_item:
            raise ValueError("SKU not found in source warehouse.")
        available = src_item["qty_on_hand"] - src_item["qty_reserved"]
        if qty > available:
            raise ValueError(f"Insufficient available stock at {from_hub} (available: {available}).")

        dest_hub = conn.execute("SELECT manager FROM hubs WHERE id = ?", (to_hub,)).fetchone()
        if not dest_hub:
            raise ValueError("Destination hub not found.")

        count = conn.execute("SELECT COUNT(*) FROM transfers").fetchone()[0] + 301 + 1
        trf_id = f"TRF-{count}"
        now = _utc_iso(0)

        conn.execute(
            "UPDATE inventory SET qty_reserved = qty_reserved + ? WHERE hub_id = ? AND sku = ?",
            (qty, from_hub, sku),
        )
        conn.execute(
            """
            INSERT INTO transfers (id, from_hub_id, to_hub_id, sku, sku_name, quantity, status, reason, requested_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 'Requested', ?, ?, ?, ?)
            """,
            (trf_id, from_hub, to_hub, sku, src_item["name"], qty, reason, dest_hub["manager"], now, now),
        )
        _log_event(conn, "info", None, f"Created transfer {trf_id}: {qty}x {sku} ({from_hub} → {to_hub})")
        conn.commit()
    return {"id": trf_id, "status": "Requested"}


def advance_transfer(transfer_id: str) -> dict[str, Any]:
    order = ["Requested", "Approved", "In Transit", "Completed"]
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM transfers WHERE id = ?", (transfer_id,)).fetchone()
        if not row:
            raise ValueError(f"Transfer {transfer_id} not found.")
        t = dict(row)
        idx = order.index(t["status"]) if t["status"] in order else 0
        if idx >= len(order) - 1:
            return {"id": transfer_id, "status": t["status"]}

        next_status = order[idx + 1]
        if next_status == "Completed":
            conn.execute(
                """
                UPDATE inventory
                SET qty_on_hand = MAX(0, qty_on_hand - ?),
                    qty_reserved = MAX(0, qty_reserved - ?)
                WHERE hub_id = ? AND sku = ?
                """,
                (t["quantity"], t["quantity"], t["from_hub_id"], t["sku"]),
            )
            conn.execute(
                """
                UPDATE inventory
                SET qty_on_hand = qty_on_hand + ?
                WHERE hub_id = ? AND sku = ?
                """,
                (t["quantity"], t["to_hub_id"], t["sku"]),
            )

        conn.execute(
            "UPDATE transfers SET status = ?, updated_at = ? WHERE id = ?",
            (next_status, _utc_iso(0), transfer_id),
        )
        _log_event(conn, "success" if next_status == "Completed" else "info", None, f"Transfer {transfer_id} moved to '{next_status}'")
        conn.commit()
    return {"id": transfer_id, "status": next_status}


def simulate_disruption() -> dict[str, Any]:
    with get_connection() as conn:
        candidate = conn.execute(
            """
            SELECT * FROM shipments
            WHERE stage IN ('In Transit', 'Pending Dispatch') AND is_delayed = 0
            ORDER BY dispatched_at DESC LIMIT 1
            """
        ).fetchone()
        if not candidate:
            raise ValueError("All active shipments are already delayed or delivered. Reset demo to simulate again.")

        s = dict(candidate)
        delay_hrs = 5.5
        reason = "Dunder Mifflin truck breakdown / corridor bottleneck"
        new_eta = (datetime.fromisoformat(s["projected_eta"]) + timedelta(hours=delay_hrs)).isoformat()
        checkpoints = json.loads(s["checkpoints_json"])
        for cp in checkpoints:
            if not cp["done"]:
                cp["label"] = f"{cp['label']} [Bottleneck Alert]"
                break

        conn.execute(
            """
            UPDATE shipments
            SET is_delayed = 1, delay_hours = ?, delay_reason = ?, projected_eta = ?, checkpoints_json = ?
            WHERE id = ?
            """,
            (delay_hrs, reason, new_eta, json.dumps(checkpoints), s["id"]),
        )
        conn.execute(
            """
            INSERT INTO alerts (severity, title, message, shipment_id, resolved, created_at)
            VALUES ('critical', ?, ?, ?, 0, ?)
            """,
            (
                f"Paper Supply Disruption: {s['id']} ({s['origin_hub_id']} → {s['dest_hub_id']})",
                f"{reason}. Projected +{delay_hrs}h SLA breach unless rerouted.",
                s["id"],
                _utc_iso(0),
            ),
        )
        _log_event(conn, "warning", s["id"], f"DISRUPTION ALERT: {s['id']} delayed +{delay_hrs}h ({reason})")
        conn.commit()
    return {"affected_shipment_id": s["id"], "delay_hours": delay_hrs}
