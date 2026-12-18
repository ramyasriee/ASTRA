from datetime import timedelta
import math
import uuid

from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.tables import (
    AgentControlState,
    AgentRun,
    DemandHistory,
    Event,
    ExceptionActivity,
    ExceptionCase,
    Hub,
    HubState,
    InventoryItem,
    LiveTracking,
    Order,
    Promise,
    RestockRecommendation,
    SKU,
    Shipment,
    ShipmentInventoryLink,
    ShipmentRoutePlan,
    Supplier,
    SupplierStatus,
    utc_now,
)
from app.config import Settings, get_settings
from app.services.routing import plan_route, save_route_plan

SUPPLIERS = [
    {"id": "SUP-01", "name": "Peenya Paper & Pulp Hub", "location": "Peenya, Bengaluru"},
    {"id": "SUP-02", "name": "Mysuru Kraft & Mills", "location": "Mysuru, Karnataka"},
    {"id": "SUP-03", "name": "Bommasandra Fine Bond Co.", "location": "Bommasandra, Bengaluru"},
    {"id": "SUP-04", "name": "Tumakuru Packaging Depot", "location": "Tumakuru, Karnataka"},
    {"id": "SUP-05", "name": "Devanahalli Logistics Paper", "location": "Devanahalli, Bengaluru"},
]

SUPPLIER_GEO = {
    "SUP-01": {"lat": 13.0285, "lng": 77.5197, "base_reliability": 0.96},
    "SUP-02": {"lat": 12.2958, "lng": 76.6394, "base_reliability": 0.94},
    "SUP-03": {"lat": 12.8170, "lng": 77.6904, "base_reliability": 0.98},
    "SUP-04": {"lat": 13.3379, "lng": 77.1173, "base_reliability": 0.93},
    "SUP-05": {"lat": 13.2473, "lng": 77.7130, "base_reliability": 0.97},
}

HUBS = [
    {"id": "HUB-ECITY", "name": "Electronic City South Hub", "region": "Bengaluru South", "lat": 12.8452, "lng": 77.6602},
    {"id": "HUB-WHITEFIELD", "name": "Whitefield East Tech Hub", "region": "Bengaluru East", "lat": 12.9698, "lng": 77.7500},
    {"id": "HUB-CENTRAL", "name": "MG Road & Majestic Central Hub", "region": "Bengaluru Central", "lat": 12.9756, "lng": 77.6066},
    {"id": "HUB-NORTH", "name": "Hebbal & Yelahanka North Hub", "region": "Bengaluru North", "lat": 13.0354, "lng": 77.5988},
    {"id": "HUB-WEST", "name": "Bidadi & Mysuru Road West Hub", "region": "Karnataka West", "lat": 12.7965, "lng": 77.3824},
]

SKUS = [
    {"id": "SKU-COPY-20", "name": "20lb Copy Paper (Standard)", "category": "Standard Paper", "unit": "cases", "unit_cost": 48.0, "pack_size": 20, "lead_time_hours": 3.0},
    {"id": "SKU-BOND-A4", "name": "Legal & Archival Bond", "category": "Business Bond", "unit": "reams", "unit_cost": 52.0, "pack_size": 25, "lead_time_hours": 3.5},
    {"id": "SKU-CARD-300", "name": "Cardstock 300gsm & Satin", "category": "Specialty Print", "unit": "packs", "unit_cost": 65.0, "pack_size": 15, "lead_time_hours": 4.0},
    {"id": "SKU-GLOSS-BRO", "name": "Coated Gloss & Laser Stock", "category": "Presentation", "unit": "reams", "unit_cost": 60.0, "pack_size": 20, "lead_time_hours": 3.5},
    {"id": "SKU-CREAM-100", "name": "100lb Book & Newsprint Rolls", "category": "Publishing", "unit": "rolls", "unit_cost": 55.0, "pack_size": 25, "lead_time_hours": 4.5},
    {"id": "SKU-LABEL-THM", "name": "Thermal Labels & Carbonless", "category": "Fulfillment", "unit": "boxes", "unit_cost": 34.0, "pack_size": 30, "lead_time_hours": 2.5},
]

SHIPMENT_INVENTORY_MAP: dict[str, tuple[str, str]] = {
    "SHP-101": ("HUB-ECITY", "SKU-COPY-20"),
    "SHP-102": ("HUB-WHITEFIELD", "SKU-BOND-A4"),
    "SHP-103": ("HUB-CENTRAL", "SKU-CARD-300"),
    "SHP-104": ("HUB-NORTH", "SKU-GLOSS-BRO"),
    "SHP-105": ("HUB-NORTH", "SKU-COPY-20"),
    "SHP-106": ("HUB-CENTRAL", "SKU-BOND-A4"),
    "SHP-107": ("HUB-WEST", "SKU-BOND-A4"),
    "SHP-108": ("HUB-WEST", "SKU-BOND-A4"),
    "SHP-109": ("HUB-WHITEFIELD", "SKU-CREAM-100"),
    "SHP-110": ("HUB-CENTRAL", "SKU-GLOSS-BRO"),
    "SHP-111": ("HUB-NORTH", "SKU-CREAM-100"),
    "SHP-112": ("HUB-ECITY", "SKU-LABEL-THM"),
    "SHP-113": ("HUB-NORTH", "SKU-COPY-20"),
    "SHP-114": ("HUB-WHITEFIELD", "SKU-CARD-300"),
    "SHP-115": ("HUB-WEST", "SKU-LABEL-THM"),
}

SEED_INVENTORY: list[dict[str, float | str]] = [
    # Tight hubs reliant on CP1 inbound trucks (flip Critical quickly on delay/silence)
    {"hub_id": "HUB-ECITY", "sku_id": "SKU-COPY-20", "on_hand": 155.0, "reserved": 25.0, "daily_burn": 120.0},
    {"hub_id": "HUB-WHITEFIELD", "sku_id": "SKU-BOND-A4", "on_hand": 165.0, "reserved": 30.0, "daily_burn": 135.0},
    {"hub_id": "HUB-CENTRAL", "sku_id": "SKU-CARD-300", "on_hand": 110.0, "reserved": 15.0, "daily_burn": 92.0},
    {"hub_id": "HUB-NORTH", "sku_id": "SKU-GLOSS-BRO", "on_hand": 240.0, "reserved": 30.0, "daily_burn": 115.0},
    # Balanced & active inbound hubs
    {"hub_id": "HUB-NORTH", "sku_id": "SKU-COPY-20", "on_hand": 420.0, "reserved": 40.0, "daily_burn": 110.0},
    {"hub_id": "HUB-CENTRAL", "sku_id": "SKU-BOND-A4", "on_hand": 360.0, "reserved": 25.0, "daily_burn": 95.0},
    {"hub_id": "HUB-WEST", "sku_id": "SKU-BOND-A4", "on_hand": 460.0, "reserved": 40.0, "daily_burn": 105.0},
    {"hub_id": "HUB-WHITEFIELD", "sku_id": "SKU-CREAM-100", "on_hand": 310.0, "reserved": 35.0, "daily_burn": 108.0},
    {"hub_id": "HUB-CENTRAL", "sku_id": "SKU-GLOSS-BRO", "on_hand": 340.0, "reserved": 20.0, "daily_burn": 90.0},
    {"hub_id": "HUB-NORTH", "sku_id": "SKU-CREAM-100", "on_hand": 390.0, "reserved": 25.0, "daily_burn": 100.0},
    {"hub_id": "HUB-ECITY", "sku_id": "SKU-LABEL-THM", "on_hand": 320.0, "reserved": 45.0, "daily_burn": 140.0},
    {"hub_id": "HUB-WHITEFIELD", "sku_id": "SKU-CARD-300", "on_hand": 330.0, "reserved": 20.0, "daily_burn": 82.0},
    {"hub_id": "HUB-WEST", "sku_id": "SKU-LABEL-THM", "on_hand": 290.0, "reserved": 20.0, "daily_burn": 88.0},
    # Surplus peer hubs enabling fast inter-hub lateral transfers
    {"hub_id": "HUB-CENTRAL", "sku_id": "SKU-COPY-20", "on_hand": 540.0, "reserved": 20.0, "daily_burn": 85.0},
    {"hub_id": "HUB-WHITEFIELD", "sku_id": "SKU-GLOSS-BRO", "on_hand": 480.0, "reserved": 20.0, "daily_burn": 75.0},
    {"hub_id": "HUB-ECITY", "sku_id": "SKU-CREAM-100", "on_hand": 410.0, "reserved": 15.0, "daily_burn": 70.0},
]

SEED_SHIPMENTS = [
    {
        "id": "SHP-101",
        "order_id": "ORD-5001",
        "supplier_id": "SUP-01",
        "customer": "Koramangala Tech Press",
        "product": "20lb Copy Paper (Pallets)",
        "quantity": 180,
        "value": 9400.0,
        "origin": "Peenya, Bengaluru",
        "destination": "Electronic City, Bengaluru",
        "due_offset_min": 95,
        "eta_offset_min": 65,
        "route": [
            [13.0285, 77.5197],
            [12.9980, 77.5512],
            [12.9592, 77.5840],
            [12.9121, 77.6285],
            [12.8452, 77.6602],
        ],
    },
    {
        "id": "SHP-102",
        "order_id": "ORD-5002",
        "supplier_id": "SUP-03",
        "customer": "Whitefield IT Park Print Center",
        "product": "Legal Bond A4/A3 Reams",
        "quantity": 240,
        "value": 12600.0,
        "origin": "Bommasandra, Bengaluru",
        "destination": "Whitefield, Bengaluru",
        "due_offset_min": 80,
        "eta_offset_min": 55,
        "route": [
            [12.8170, 77.6904],
            [12.8685, 77.6850],
            [12.9166, 77.6974],
            [12.9482, 77.7215],
            [12.9698, 77.7500],
        ],
    },
    {
        "id": "SHP-103",
        "order_id": "ORD-5003",
        "supplier_id": "SUP-02",
        "customer": "MG Road Legal Chambers",
        "product": "Bright White Cardstock 300gsm",
        "quantity": 120,
        "value": 7800.0,
        "origin": "Mysuru, Karnataka",
        "destination": "MG Road, Bengaluru",
        "due_offset_min": 110,
        "eta_offset_min": 85,
        "route": [
            [12.2958, 76.6394],
            [12.5218, 76.8951],
            [12.7209, 77.2799],
            [12.8850, 77.4520],
            [12.9756, 77.6066],
        ],
    },
    {
        "id": "SHP-104",
        "order_id": "ORD-5004",
        "supplier_id": "SUP-04",
        "customer": "Manyata Tech Publishing",
        "product": "Glossy Brochure Stock",
        "quantity": 310,
        "value": 18200.0,
        "origin": "Tumakuru, Karnataka",
        "destination": "Hebbal, Bengaluru",
        "due_offset_min": 120,
        "eta_offset_min": 95,
        "route": [
            [13.3379, 77.1173],
            [13.2105, 77.2601],
            [13.0972, 77.3941],
            [13.0580, 77.5110],
            [13.0354, 77.5988],
        ],
    },
    {
        "id": "SHP-105",
        "order_id": "ORD-5005",
        "supplier_id": "SUP-05",
        "customer": "Yelahanka Aerospace Print",
        "product": "Recycled 30% Copy Paper",
        "quantity": 400,
        "value": 15400.0,
        "origin": "Devanahalli, Bengaluru",
        "destination": "Yelahanka, Bengaluru",
        "due_offset_min": 65,
        "eta_offset_min": 40,
        "route": [
            [13.2473, 77.7130],
            [13.2080, 77.6690],
            [13.1682, 77.6380],
            [13.1320, 77.6150],
            [13.1007, 77.5963],
        ],
    },
    {
        "id": "SHP-106",
        "order_id": "ORD-5006",
        "supplier_id": "SUP-01",
        "customer": "Vidhana Soudha Stationery Wing",
        "product": "Heavyweight Letterhead Stock",
        "quantity": 95,
        "value": 6100.0,
        "origin": "Nelamangala, Karnataka",
        "destination": "Majestic, Bengaluru",
        "due_offset_min": 90,
        "eta_offset_min": 60,
        "route": [
            [13.0998, 77.3936],
            [13.0650, 77.4580],
            [13.0350, 77.5080],
            [13.0050, 77.5480],
            [12.9767, 77.5713],
        ],
    },
    {
        "id": "SHP-107",
        "order_id": "ORD-5007",
        "supplier_id": "SUP-02",
        "customer": "Bidadi Industrial Logistics",
        "product": "Archival Acid-Free Bond",
        "quantity": 260,
        "value": 14900.0,
        "origin": "Mandya, Karnataka",
        "destination": "Bidadi, Karnataka",
        "due_offset_min": 85,
        "eta_offset_min": 58,
        "route": [
            [12.5218, 76.8951],
            [12.5890, 77.0150],
            [12.6520, 77.1450],
            [12.7209, 77.2799],
            [12.7965, 77.3824],
        ],
    },
    {
        "id": "SHP-108",
        "order_id": "ORD-5008",
        "supplier_id": "SUP-04",
        "customer": "Hassan Medical Records Press",
        "product": "Cotton Watermarked Bond",
        "quantity": 140,
        "value": 11200.0,
        "origin": "Hassan, Karnataka",
        "destination": "Kunigal, Karnataka",
        "due_offset_min": 100,
        "eta_offset_min": 75,
        "route": [
            [13.0033, 76.1004],
            [12.9680, 76.3320],
            [12.9620, 76.5950],
            [12.9900, 76.8200],
            [13.0238, 77.0268],
        ],
    },
    {
        "id": "SHP-109",
        "order_id": "ORD-5009",
        "supplier_id": "SUP-05",
        "customer": "Kolar Gold Fields Packaging",
        "product": "100lb Book Text Cream",
        "quantity": 350,
        "value": 19500.0,
        "origin": "Hoskote, Bengaluru",
        "destination": "Kolar, Karnataka",
        "due_offset_min": 70,
        "eta_offset_min": 45,
        "route": [
            [13.0707, 77.7981],
            [13.0890, 77.8820],
            [13.1050, 77.9680],
            [13.1210, 78.0490],
            [13.1367, 78.1292],
        ],
    },
    {
        "id": "SHP-110",
        "order_id": "ORD-5010",
        "supplier_id": "SUP-01",
        "customer": "Indiranagar Design Studio",
        "product": "Coated Laser Printer Stock",
        "quantity": 210,
        "value": 13400.0,
        "origin": "Yeshwanthpur, Bengaluru",
        "destination": "Indiranagar, Bengaluru",
        "due_offset_min": 75,
        "eta_offset_min": 50,
        "route": [
            [13.0238, 77.5529],
            [13.0120, 77.5810],
            [12.9980, 77.6050],
            [12.9870, 77.6240],
            [12.9784, 77.6408],
        ],
    },
    {
        "id": "SHP-111",
        "order_id": "ORD-5011",
        "supplier_id": "SUP-05",
        "customer": "Chikkaballapur Agri Co-op",
        "product": "Newsprint & Tabloid Rolls",
        "quantity": 280,
        "value": 10800.0,
        "origin": "Devanahalli, Bengaluru",
        "destination": "Chikkaballapur, Karnataka",
        "due_offset_min": 60,
        "eta_offset_min": 38,
        "route": [
            [13.2473, 77.7130],
            [13.2950, 77.7180],
            [13.3420, 77.7210],
            [13.3910, 77.7245],
            [13.4355, 77.7315],
        ],
    },
    {
        "id": "SHP-112",
        "order_id": "ORD-5012",
        "supplier_id": "SUP-03",
        "customer": "Attibele Border Warehousing",
        "product": "Thermal Shipping Labels",
        "quantity": 500,
        "value": 8900.0,
        "origin": "Silk Board, Bengaluru",
        "destination": "Attibele, Bengaluru",
        "due_offset_min": 80,
        "eta_offset_min": 52,
        "route": [
            [12.9177, 77.6238],
            [12.8890, 77.6440],
            [12.8452, 77.6602],
            [12.8105, 77.7150],
            [12.7782, 77.7707],
        ],
    },
    {
        "id": "SHP-113",
        "order_id": "ORD-5013",
        "supplier_id": "SUP-04",
        "customer": "Doddaballapura Apparel Park",
        "product": "24lb Premium Multipurpose",
        "quantity": 190,
        "value": 11700.0,
        "origin": "Tumakuru, Karnataka",
        "destination": "Doddaballapura, Karnataka",
        "due_offset_min": 130,
        "eta_offset_min": 100,
        "route": [
            [13.3379, 77.1173],
            [13.3250, 77.2240],
            [13.3110, 77.3380],
            [13.3010, 77.4450],
            [13.2927, 77.5390],
        ],
    },
    {
        "id": "SHP-114",
        "order_id": "ORD-5014",
        "supplier_id": "SUP-03",
        "customer": "KR Puram Metro Print Hub",
        "product": "Satin Presentation Paper",
        "quantity": 225,
        "value": 16200.0,
        "origin": "Jayanagar, Bengaluru",
        "destination": "KR Puram, Bengaluru",
        "due_offset_min": 125,
        "eta_offset_min": 95,
        "route": [
            [12.9250, 77.5938],
            [12.9480, 77.6240],
            [12.9690, 77.6510],
            [12.9890, 77.6740],
            [13.0012, 77.6961],
        ],
    },
    {
        "id": "SHP-115",
        "order_id": "ORD-5015",
        "supplier_id": "SUP-02",
        "customer": "Ramanagara Silk Board Office",
        "product": "Invoice Carbonless 3-Part",
        "quantity": 160,
        "value": 7400.0,
        "origin": "Ramanagara, Karnataka",
        "destination": "Kengeri, Bengaluru",
        "due_offset_min": 105,
        "eta_offset_min": 78,
        "route": [
            [12.7209, 77.2799],
            [12.7710, 77.3380],
            [12.8250, 77.3920],
            [12.8710, 77.4410],
            [12.9173, 77.4832],
        ],
    },
]


async def _populate_cp2_seed_rows(session: AsyncSession, now=None, existing_hubs=None, existing_skus=None) -> None:
    """Seed CP2 hubs, canonical SKUs, inventory posture, 30-day history, and shipment links."""
    now = now or utc_now()
    sku_by_id = {sku["id"]: sku for sku in SKUS}

    for sup in SUPPLIERS:
        geo = SUPPLIER_GEO[sup["id"]]
        session.add(
            SupplierStatus(
                supplier_id=sup["id"],
                lat=geo["lat"],
                lng=geo["lng"],
                base_reliability=geo["base_reliability"],
                outage_active=False,
                updated_at=now,
            )
        )

    for hub in HUBS:
        if existing_hubs is None:
            session.add(Hub(**hub))
        else:
            existing = next((h for h in existing_hubs if h.id == hub["id"]), None)
            if existing is None:
                session.add(Hub(**hub))
            else:
                existing.name = hub["name"]
                existing.region = hub["region"]
                existing.lat = hub["lat"]
                existing.lng = hub["lng"]
                session.add(existing)

    for sku in SKUS:
        if existing_skus is None:
            session.add(SKU(**sku))
        else:
            existing = next((s for s in existing_skus if s.id == sku["id"]), None)
            if existing is None:
                session.add(SKU(**sku))
            else:
                for field, value in sku.items():
                    setattr(existing, field, value)
                session.add(existing)

    await session.flush()

    session.add(
        AgentControlState(
            id="default",
            autopilot_enabled=False,
            autopilot_max_cost=15000.0,
            autopilot_min_probability=0.70,
            updated_at=now,
        )
    )

    for idx, inv in enumerate(SEED_INVENTORY):
        hub_id = str(inv["hub_id"])
        sku_id = str(inv["sku_id"])
        daily_burn = float(inv["daily_burn"])
        lead_days = float(sku_by_id[sku_id]["lead_time_hours"]) / 24.0
        safety_stock = round(daily_burn * max(0.35, lead_days * 1.4), 1)
        reorder_point = round(safety_stock + daily_burn * (lead_days + 0.5), 1)

        session.add(
            InventoryItem(
                id=f"{hub_id}:{sku_id}",
                hub_id=hub_id,
                sku_id=sku_id,
                on_hand=float(inv["on_hand"]),
                reserved=float(inv["reserved"]),
                safety_stock=safety_stock,
                reorder_point=reorder_point,
                daily_burn_baseline=daily_burn,
                demand_multiplier=1.0,
                updated_at=now,
            )
        )

        # Deterministic 30-day seasonal history (weekday surge + gentle upward trend)
        for day_idx in range(30):
            weekday_factor = 1.12 if (day_idx % 7) in (1, 2, 3, 4) else 0.84
            trend_factor = 0.94 + (day_idx / 29.0) * 0.12
            wave = 1.0 + 0.08 * math.sin((day_idx + idx) * 0.7)
            units = round(daily_burn * weekday_factor * trend_factor * wave, 2)
            session.add(
                DemandHistory(
                    hub_id=hub_id,
                    sku_id=sku_id,
                    day_index=day_idx,
                    recorded_date=now - timedelta(days=30 - day_idx),
                    units_consumed=units,
                )
            )

    for item in SEED_SHIPMENTS:
        hub_id, sku_id = SHIPMENT_INVENTORY_MAP[item["id"]]
        session.add(
            ShipmentInventoryLink(
                shipment_id=item["id"],
                hub_id=hub_id,
                sku_id=sku_id,
                source_hub_id=None,
                shipment_kind="customer_delivery",
                quantity=float(item["quantity"]),
                credited=False,
            )
        )


async def _populate_seed_rows(session: AsyncSession, existing_hubs=None, existing_suppliers=None, existing_skus=None, settings: Settings | None = None) -> None:
    now = utc_now()
    resolved_settings = settings or get_settings()

    for sup in SUPPLIERS:
        if existing_suppliers is None:
            session.add(Supplier(**sup))
        else:
            existing = next((s for s in existing_suppliers if s.id == sup["id"]), None)
            if existing is None:
                session.add(Supplier(**sup))
            else:
                existing.name = sup["name"]
                existing.location = sup["location"]
                session.add(existing)

    for idx, item in enumerate(SEED_SHIPMENTS):
        due_at = now + timedelta(minutes=item["due_offset_min"])
        eta = now + timedelta(minutes=item["eta_offset_min"])
        route = item["route"]
        origin = (float(route[0][0]), float(route[0][1]))
        destination = (float(route[-1][0]), float(route[-1][1]))
        planned = await plan_route(origin, destination, resolved_settings)
        route = (
            [[lat, lng] for lat, lng in planned.points]
            if planned.provider == "osrm_road_estimate"
            else [list(origin), list(destination)]
        )
        start_lat, start_lng = route[0]

        session.add(
            Order(
                id=item["order_id"],
                customer=item["customer"],
                product=item["product"],
                quantity=item["quantity"],
                value=item["value"],
            )
        )
        session.add(
            Promise(
                id=f"PRM-{5001 + idx}",
                order_id=item["order_id"],
                due_at=due_at,
                status="on_time",
            )
        )
        session.add(
            Shipment(
                id=item["id"],
                order_id=item["order_id"],
                supplier_id=item["supplier_id"],
                origin=item["origin"],
                destination=item["destination"],
                route=route,
                status="on_time",
                last_lat=start_lat,
                last_lng=start_lng,
                eta=eta,
                last_event_at=now,
            )
        )
        await session.flush()
        await save_route_plan(session, item["id"], planned)
        session.add(
            Event(
                event_id=str(uuid.uuid4()),
                shipment_id=item["id"],
                type="dispatched",
                payload={
                    "lat": start_lat,
                    "lng": start_lng,
                    "eta": eta.isoformat(),
                    "route_provider": planned.provider,
                    "route_distance_km": round(planned.distance_km, 3),
                    "route_duration_seconds": round(planned.duration_seconds, 1),
                    "live_traffic": False,
                },
                occurred_at=now,
                received_at=now,
            )
        )

    await session.flush()
    await _populate_cp2_seed_rows(session, now=now, existing_hubs=existing_hubs, existing_skus=existing_skus)
    await session.commit()


async def seed_if_empty(session: AsyncSession, settings: Settings | None = None) -> bool:
    shipment_count = (await session.execute(select(func.count()).select_from(Shipment))).scalar_one()
    if shipment_count == 0:
        await _populate_seed_rows(session, settings=settings)
        return True

    hub_count = (await session.execute(select(func.count()).select_from(Hub))).scalar_one()
    if hub_count == 0:
        await _populate_cp2_seed_rows(session)
        await session.commit()
        return True
    return False


async def reset_demo_data(session: AsyncSession, settings: Settings | None = None) -> None:
    """Reset operational demo data without destroying custom hub configuration.

    Custom hubs and their demand history survive. Seed hubs are restored in place;
    this avoids a destructive Postgres cascade on custom hub foreign keys.
    """
    seeded_hub_ids = {hub["id"] for hub in HUBS}
    seeded_sku_ids = {sku["id"] for sku in SKUS}
    seeded_supplier_ids = {supplier["id"] for supplier in SUPPLIERS}
    bind = session.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        await session.execute(
            text(
                "TRUNCATE TABLE exception_activities, exception_cases, agent_runs, restock_recommendations, live_tracking, shipment_route_plans, "
                "shipment_inventory_links, events, shipments, promises, orders, suppliers, supplier_statuses, "
                "agent_control_state RESTART IDENTITY CASCADE"
            )
        )
        await session.execute(delete(DemandHistory).where(DemandHistory.hub_id.in_(seeded_hub_ids)))
        await session.execute(delete(InventoryItem).where(InventoryItem.hub_id.in_(seeded_hub_ids)))
    else:
        await session.execute(delete(ExceptionActivity))
        await session.execute(delete(ExceptionCase))
        await session.execute(delete(AgentRun))
        await session.execute(delete(RestockRecommendation))
        await session.execute(delete(LiveTracking))
        await session.execute(delete(ShipmentRoutePlan))
        await session.execute(delete(ShipmentInventoryLink))
        await session.execute(delete(DemandHistory).where(DemandHistory.hub_id.in_(seeded_hub_ids)))
        await session.execute(delete(InventoryItem).where(InventoryItem.hub_id.in_(seeded_hub_ids)))
        await session.execute(delete(SupplierStatus))
        await session.execute(delete(AgentControlState))
        await session.execute(delete(Event))
        await session.execute(delete(Shipment))
        await session.execute(delete(Promise))
        await session.execute(delete(Order))
        await session.flush()
    seeded_hubs = (
        await session.execute(select(Hub).where(Hub.id.in_(seeded_hub_ids)))
    ).scalars().all()
    seeded_hub_states = (
        await session.execute(select(HubState).where(HubState.hub_id.in_(seeded_hub_ids)))
    ).scalars().all()
    for state in seeded_hub_states:
        state.active = True
        state.updated_at = utc_now()
    seeded_suppliers = (
        await session.execute(select(Supplier).where(Supplier.id.in_(seeded_supplier_ids)))
    ).scalars().all()
    seeded_skus = (
        await session.execute(select(SKU).where(SKU.id.in_(seeded_sku_ids)))
    ).scalars().all()
    session.expunge_all()
    await _populate_seed_rows(
        session,
        existing_hubs=list(seeded_hubs),
        existing_suppliers=list(seeded_suppliers),
        existing_skus=list(seeded_skus),
        settings=settings,
    )
    await session.commit()


async def reset_demo_and_broadcast(
    session: AsyncSession,
    simulator: object,
    ws_manager: object,
    settings: object | None = None,
) -> int:
    from app.services.ingestion import build_state_sync_message
    from app.services.restock_agent import run_restock_agent

    resolved_settings = settings or get_settings()
    async with simulator.lock:  # type: ignore[attr-defined]
        simulator.reset()  # type: ignore[attr-defined]
        await reset_demo_data(session, settings=resolved_settings)
        await run_restock_agent(
            session=session,
            trigger="demo_reset",
            settings=resolved_settings,  # type: ignore[arg-type]
            simulator=None,
            ws_manager=None,
        )
        sync_msg = await build_state_sync_message(session, resolved_settings)  # type: ignore[arg-type]
    await ws_manager.broadcast_json(sync_msg)  # type: ignore[attr-defined]
    return len(sync_msg["dashboard"]["shipments"])
