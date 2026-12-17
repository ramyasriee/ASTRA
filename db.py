"""SQLite persistence and realistic seed data for ChainPulse Logistics."""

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
            """
        )

        if force_reset:
            conn.executescript(
                """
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
    hubs = [
        ("HUB-LA", "LAX-01", "Pacific Gateway Port Hub", "Los Angeles", "CA", "West", 140, 265, 18000, 14, 16, "Elena Rostova", "Operational"),
        ("HUB-DAL", "DAL-02", "South Central Fulfillment DC", "Dallas", "TX", "South", 455, 305, 15000, 11, 14, "Marcus Vance", "Operational"),
        ("HUB-CHI", "ORD-03", "Midwest Cross-Dock Hub", "Chicago", "IL", "Midwest", 585, 175, 16500, 13, 16, "Priya Nair", "Operational"),
        ("HUB-ATL", "ATL-04", "Southeast Distribution Center", "Atlanta", "GA", "Southeast", 665, 295, 14000, 9, 12, "Devon Brooks", "Operational"),
        ("HUB-EWR", "EWR-05", "Atlantic Coast Express Hub", "Newark", "NJ", "Northeast", 795, 170, 17500, 15, 18, "Hannah Kim", "Operational"),
    ]
    conn.executemany(
        """
        INSERT INTO hubs (id, code, name, city, state, region, map_x, map_y, capacity_units, active_docks, total_docks, manager, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        hubs,
    )

    sku_catalog = [
        ("SKU-IND-101", "Industrial Servo Controller", "Automation", 420.0),
        ("SKU-SEN-204", "IoT Cold-Chain Sensor Kit", "Electronics", 145.0),
        ("SKU-BAT-310", "Lithium Fleet Battery Pack", "Power", 680.0),
        ("SKU-VAL-408", "Pneumatic Flow Valve", "Components", 95.0),
        ("SKU-PKG-512", "Smart RFID Pallet Tag (100x)", "Packaging", 62.0),
    ]

    inventory_rows = [
        # HUB-LA (high stock on imports)
        ("HUB-LA", "SKU-IND-101", "Industrial Servo Controller", "Automation", 2400, 320, 600, 420.0),
        ("HUB-LA", "SKU-SEN-204", "IoT Cold-Chain Sensor Kit", "Electronics", 3100, 450, 800, 145.0),
        ("HUB-LA", "SKU-BAT-310", "Lithium Fleet Battery Pack", "Power", 1850, 290, 500, 680.0),
        ("HUB-LA", "SKU-VAL-408", "Pneumatic Flow Valve", "Components", 2900, 210, 700, 95.0),
        ("HUB-LA", "SKU-PKG-512", "Smart RFID Pallet Tag (100x)", "Packaging", 3600, 400, 900, 62.0),
        # HUB-DAL
        ("HUB-DAL", "SKU-IND-101", "Industrial Servo Controller", "Automation", 1250, 280, 700, 420.0),
        ("HUB-DAL", "SKU-SEN-204", "IoT Cold-Chain Sensor Kit", "Electronics", 610, 190, 750, 145.0),  # Low stock
        ("HUB-DAL", "SKU-BAT-310", "Lithium Fleet Battery Pack", "Power", 1600, 310, 550, 680.0),
        ("HUB-DAL", "SKU-VAL-408", "Pneumatic Flow Valve", "Components", 2200, 180, 600, 95.0),
        ("HUB-DAL", "SKU-PKG-512", "Smart RFID Pallet Tag (100x)", "Packaging", 2450, 350, 800, 62.0),
        # HUB-CHI
        ("HUB-CHI", "SKU-IND-101", "Industrial Servo Controller", "Automation", 1950, 340, 650, 420.0),
        ("HUB-CHI", "SKU-SEN-204", "IoT Cold-Chain Sensor Kit", "Electronics", 2100, 220, 700, 145.0),
        ("HUB-CHI", "SKU-BAT-310", "Lithium Fleet Battery Pack", "Power", 430, 140, 500, 680.0),  # Low stock
        ("HUB-CHI", "SKU-VAL-408", "Pneumatic Flow Valve", "Components", 2850, 390, 650, 95.0),
        ("HUB-CHI", "SKU-PKG-512", "Smart RFID Pallet Tag (100x)", "Packaging", 2700, 210, 750, 62.0),
        # HUB-ATL
        ("HUB-ATL", "SKU-IND-101", "Industrial Servo Controller", "Automation", 1420, 210, 600, 420.0),
        ("HUB-ATL", "SKU-SEN-204", "IoT Cold-Chain Sensor Kit", "Electronics", 1780, 260, 650, 145.0),
        ("HUB-ATL", "SKU-BAT-310", "Lithium Fleet Battery Pack", "Power", 1310, 180, 450, 680.0),
        ("HUB-ATL", "SKU-VAL-408", "Pneumatic Flow Valve", "Components", 540, 120, 650, 95.0),  # Low stock
        ("HUB-ATL", "SKU-PKG-512", "Smart RFID Pallet Tag (100x)", "Packaging", 2150, 300, 700, 62.0),
        # HUB-EWR
        ("HUB-EWR", "SKU-IND-101", "Industrial Servo Controller", "Automation", 720, 290, 800, 420.0),  # Low stock
        ("HUB-EWR", "SKU-SEN-204", "IoT Cold-Chain Sensor Kit", "Electronics", 2420, 380, 750, 145.0),
        ("HUB-EWR", "SKU-BAT-310", "Lithium Fleet Battery Pack", "Power", 1980, 240, 600, 680.0),
        ("HUB-EWR", "SKU-VAL-408", "Pneumatic Flow Valve", "Components", 2640, 410, 700, 95.0),
        ("HUB-EWR", "SKU-PKG-512", "Smart RFID Pallet Tag (100x)", "Packaging", 3320, 490, 850, 62.0),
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
            {"label": f"Order Manifest Verified ({origin})", "done": True, "time": _utc_iso(-28)},
            {"label": f"Departed Dock ({origin})", "done": stage != "Pending Dispatch", "time": _utc_iso(-22)},
            {
                "label": "Linehaul Corridor Transit",
                "done": stage in ("Inspection / Hold", "Out for Delivery", "Delivered"),
                "time": _utc_iso(-10),
            },
            {
                "label": "Hub Gate & QA Scan" if not delayed else "Delay Hold / Reroute Check",
                "done": stage in ("Out for Delivery", "Delivered"),
                "time": _utc_iso(-3),
            },
            {"label": f"Arrived & Unloaded ({dest})", "done": stage == "Delivered", "time": _utc_iso(4)},
        ]
        return json.dumps(steps)

    shipments = [
        (
            "SHP-9041", "CP-88241-LAX", "HUB-LA", "HUB-DAL", "Apex Freight Line", "Linehaul Truck",
            "Critical", "In Transit", 0, 0.0, "", 62,
            "Industrial Servo Controller (320 units)", 320, 4820,
            _utc_iso(-18), _utc_iso(10), _utc_iso(10),
            mk_checkpoints("LAX-01", "DAL-02", "In Transit", False),
        ),
        (
            "SHP-9042", "CP-88242-DAL", "HUB-DAL", "HUB-CHI", "Midwest Rail Express", "Intermodal Rail",
            "High", "In Transit", 1, 5.5, "I-44 corridor severe crosswind advisory", 48,
            "Lithium Fleet Battery Pack (180 units)", 180, 6150,
            _utc_iso(-24), _utc_iso(6), _utc_iso(11.5),
            mk_checkpoints("DAL-02", "ORD-03", "In Transit", True),
        ),
        (
            "SHP-9043", "CP-88243-CHI", "HUB-CHI", "HUB-EWR", "Velocity Air Cargo", "Air Freight",
            "Critical", "Out for Delivery", 0, 0.0, "", 91,
            "IoT Cold-Chain Sensor Kit (600 units)", 600, 1450,
            _utc_iso(-14), _utc_iso(1.5), _utc_iso(1.2),
            mk_checkpoints("ORD-03", "EWR-05", "Out for Delivery", False),
        ),
        (
            "SHP-9044", "CP-88244-LA", "HUB-LA", "HUB-CHI", "TransCon Logistics", "Linehaul Truck",
            "Standard", "Inspection / Hold", 1, 3.0, "Mandatory weigh-station & seal audit", 74,
            "Pneumatic Flow Valve (450 units)", 450, 3290,
            _utc_iso(-32), _utc_iso(4), _utc_iso(7),
            mk_checkpoints("LAX-01", "ORD-03", "Inspection / Hold", True),
        ),
        (
            "SHP-9045", "CP-88245-ATL", "HUB-ATL", "HUB-EWR", "EastCoast Direct", "Linehaul Truck",
            "High", "In Transit", 0, 0.0, "", 55,
            "Smart RFID Pallet Tag (800 packs)", 800, 2100,
            _utc_iso(-11), _utc_iso(8), _utc_iso(8),
            mk_checkpoints("ATL-04", "EWR-05", "In Transit", False),
        ),
        (
            "SHP-9046", "CP-88246-EWR", "HUB-EWR", "HUB-ATL", "Atlantic Carriers", "Linehaul Truck",
            "Standard", "Pending Dispatch", 0, 0.0, "", 10,
            "Pneumatic Flow Valve (380 units)", 380, 2890,
            _utc_iso(-2), _utc_iso(24), _utc_iso(24),
            mk_checkpoints("EWR-05", "ATL-04", "Pending Dispatch", False),
        ),
        (
            "SHP-9047", "CP-88247-DAL", "HUB-DAL", "HUB-ATL", "Southern Star Fleet", "Refrigerated Van",
            "High", "Out for Delivery", 0, 0.0, "", 88,
            "IoT Cold-Chain Sensor Kit (240 units)", 240, 1120,
            _utc_iso(-16), _utc_iso(2), _utc_iso(2),
            mk_checkpoints("DAL-02", "ATL-04", "Out for Delivery", False),
        ),
        (
            "SHP-9048", "CP-88248-CHI", "HUB-CHI", "HUB-DAL", "Heartland Hauling", "Linehaul Truck",
            "Standard", "Delivered", 0, 0.0, "", 100,
            "Industrial Servo Controller (150 units)", 150, 2400,
            _utc_iso(-36), _utc_iso(-4), _utc_iso(-4.5),
            mk_checkpoints("ORD-03", "DAL-02", "Delivered", False),
        ),
        (
            "SHP-9049", "CP-88249-LA", "HUB-LA", "HUB-ATL", "TransCon Logistics", "Intermodal Rail",
            "High", "Pending Dispatch", 0, 0.0, "", 12,
            "Lithium Fleet Battery Pack (220 units)", 220, 7400,
            _utc_iso(-1), _utc_iso(38), _utc_iso(38),
            mk_checkpoints("LAX-01", "ATL-04", "Pending Dispatch", False),
        ),
        (
            "SHP-9050", "CP-88250-EWR", "HUB-EWR", "HUB-CHI", "Velocity Air Cargo", "Air Freight",
            "Critical", "Delivered", 0, 0.0, "", 100,
            "Industrial Servo Controller (200 units)", 200, 3100,
            _utc_iso(-22), _utc_iso(-6), _utc_iso(-6.3),
            mk_checkpoints("EWR-05", "ORD-03", "Delivered", False),
        ),
        (
            "SHP-9051", "CP-88251-ATL", "HUB-ATL", "HUB-DAL", "Southern Star Fleet", "Linehaul Truck",
            "Standard", "Inspection / Hold", 0, 0.0, "", 76,
            "Smart RFID Pallet Tag (500 packs)", 500, 1650,
            _utc_iso(-19), _utc_iso(5), _utc_iso(5),
            mk_checkpoints("ATL-04", "DAL-02", "Inspection / Hold", False),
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
        ("TRF-301", "HUB-LA", "HUB-EWR", "SKU-IND-101", "Industrial Servo Controller", 350, "In Transit", "Northeast stock below reorder threshold", "Hannah Kim", _utc_iso(-16), _utc_iso(-8)),
        ("TRF-302", "HUB-LA", "HUB-DAL", "SKU-SEN-204", "IoT Cold-Chain Sensor Kit", 400, "Approved", "Replenish South Central cold-chain reserve", "Marcus Vance", _utc_iso(-10), _utc_iso(-4)),
        ("TRF-303", "HUB-EWR", "HUB-CHI", "SKU-BAT-310", "Lithium Fleet Battery Pack", 250, "Requested", "Midwest fleet expansion demand spike", "Priya Nair", _utc_iso(-4), _utc_iso(-4)),
        ("TRF-304", "HUB-CHI", "HUB-ATL", "SKU-VAL-408", "Pneumatic Flow Valve", 300, "Completed", "Southeast assembly line replenishment", "Devon Brooks", _utc_iso(-48), _utc_iso(-12)),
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
        (38, 34, 93.4, 21.2, 4.1),
        (42, 39, 94.1, 20.8, 4.2),
        (45, 41, 92.8, 22.1, 4.3),
        (41, 40, 95.2, 19.6, 4.4),
        (49, 44, 91.5, 22.8, 4.2),
        (53, 48, 93.9, 20.4, 4.5),
        (47, 46, 96.1, 18.9, 4.6),
        (52, 49, 95.4, 19.3, 4.7),
        (56, 51, 94.2, 20.1, 4.6),
        (58, 54, 95.8, 19.1, 4.8),
        (61, 57, 94.9, 19.7, 4.9),
        (55, 53, 96.4, 18.5, 5.0),
        (63, 58, 93.1, 20.9, 4.8),
        (67, 61, 94.6, 19.4, 5.1),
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
        ("warning", "Weather Delay on DAL → ORD Corridor", "SHP-9042 delayed +5.5h due to I-44 crosswind advisory. Alternate rail slot available.", "SHP-9042", 0, _utc_iso(-3)),
        ("info", "Seal Audit Hold at Midwest Gate", "SHP-9044 undergoing mandatory weigh-station & seal inspection (+3.0h).", "SHP-9044", 0, _utc_iso(-2)),
        ("warning", "Low Stock Alert at EWR-05", "Industrial Servo Controller (SKU-IND-101) is below reorder point (720 / 800 min).", None, 0, _utc_iso(-1)),
    ]
    conn.executemany(
        """
        INSERT INTO alerts (severity, title, message, shipment_id, resolved, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        alerts,
    )
    conn.commit()


def fetch_dashboard() -> dict[str, Any]:
    with get_connection() as conn:
        hubs = [dict(r) for r in conn.execute("SELECT * FROM hubs ORDER BY id").fetchall()]
        inventory = [dict(r) for r in conn.execute("SELECT * FROM inventory ORDER BY hub_id, sku").fetchall()]
        shipments_raw = [dict(r) for r in conn.execute("SELECT * FROM shipments ORDER BY dispatched_at DESC").fetchall()]
        transfers = [dict(r) for r in conn.execute("SELECT * FROM transfers ORDER BY created_at DESC").fetchall()]
        kpi_daily = [dict(r) for r in conn.execute("SELECT * FROM kpi_daily ORDER BY day_index ASC").fetchall()]
        alerts = [dict(r) for r in conn.execute("SELECT * FROM alerts WHERE resolved = 0 ORDER BY id DESC").fetchall()]

    hub_map = {h["id"]: h for h in hubs}

    # Attach utilization per hub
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
    }


def create_shipment(payload: dict[str, Any]) -> dict[str, Any]:
    origin_id = payload["origin_hub_id"]
    dest_id = payload["dest_hub_id"]
    if origin_id == dest_id:
        raise ValueError("Origin and destination hubs must be different.")

    carrier = payload.get("carrier", "Apex Freight Line").strip() or "Apex Freight Line"
    mode = payload.get("transport_mode", "Linehaul Truck").strip() or "Linehaul Truck"
    priority = payload.get("priority", "Standard")
    sku_summary = payload.get("sku_summary", "Mixed Pallet Cargo").strip() or "Mixed Pallet Cargo"
    total_units = max(1, int(payload.get("total_units", 100)))
    weight_kg = max(10, int(payload.get("weight_kg", total_units * 12)))
    eta_hours = max(4.0, float(payload.get("eta_hours", 18)))

    with get_connection() as conn:
        hubs = {r["id"]: dict(r) for r in conn.execute("SELECT * FROM hubs").fetchall()}
        if origin_id not in hubs or dest_id not in hubs:
            raise ValueError("Invalid origin or destination hub.")

        count = conn.execute("SELECT COUNT(*) FROM shipments").fetchone()[0] + 9041 + 1
        shp_id = f"SHP-{count}"
        origin_code = hubs[origin_id]["code"]
        dest_code = hubs[dest_id]["code"]
        tracking = f"CP-{count * 9 + 7000}-{origin_code[:3]}"

        checkpoints = [
            {"label": f"Order Manifest Verified ({origin_code})", "done": True, "time": _utc_iso(0)},
            {"label": f"Departed Dock ({origin_code})", "done": False, "time": _utc_iso(1)},
            {"label": "Linehaul Corridor Transit", "done": False, "time": _utc_iso(eta_hours * 0.5)},
            {"label": "Hub Gate & QA Scan", "done": False, "time": _utc_iso(eta_hours * 0.85)},
            {"label": f"Arrived & Unloaded ({dest_code})", "done": False, "time": _utc_iso(eta_hours)},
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
        elif action == "mitigate":
            is_delayed = 0
            delay_hours = 0.0
            delay_reason = "Expedited via priority relay carrier"
            projected_eta = s["scheduled_eta"]
            progress_pct = min(95, max(progress_pct, 60))
            if stage == "Inspection / Hold":
                stage = "Out for Delivery"
                progress_pct = 88
            conn.execute("UPDATE alerts SET resolved = 1 WHERE shipment_id = ?", (shipment_id,))
        elif action == "delay":
            extra_hrs = float(payload.get("delay_hours", 4.5))
            reason = payload.get("delay_reason", "Carrier route congestion")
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
    return {"id": shipment_id, "stage": stage, "is_delayed": is_delayed}


def create_transfer(payload: dict[str, Any]) -> dict[str, Any]:
    from_hub = payload["from_hub_id"]
    to_hub = payload["to_hub_id"]
    sku = payload["sku"]
    qty = int(payload["quantity"])
    reason = payload.get("reason", "Regional stock rebalancing").strip() or "Regional stock rebalancing"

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

        # Reserve stock on creation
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
            # Move reserved stock from source to destination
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
        delay_hrs = 6.5
        reason = "Port/corridor bottleneck detected by live telemetry"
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
                f"Disruption Alert: {s['id']} ({s['origin_hub_id']} → {s['dest_hub_id']})",
                f"{reason}. Projected +{delay_hrs}h SLA breach unless rerouted.",
                s["id"],
                _utc_iso(0),
            ),
        )
        conn.commit()
    return {"affected_shipment_id": s["id"], "delay_hours": delay_hrs}
