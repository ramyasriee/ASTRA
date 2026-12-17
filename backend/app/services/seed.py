from datetime import timedelta
import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.tables import Event, Order, Promise, Shipment, Supplier, utc_now

SUPPLIERS = [
    {"id": "SUP-01", "name": "Hammermill Northeast Mill", "location": "Erie, PA"},
    {"id": "SUP-02", "name": "Wausau Paper Depot", "location": "Albany, NY"},
    {"id": "SUP-03", "name": "Mohawk Fine Papers", "location": "Cohoes, NY"},
    {"id": "SUP-04", "name": "Pendleton Pulp & Bond", "location": "Allentown, PA"},
    {"id": "SUP-05", "name": "Adirondack Recycled Co.", "location": "Syracuse, NY"},
]

SEED_SHIPMENTS = [
    {
        "id": "SHP-101",
        "order_id": "ORD-5001",
        "supplier_id": "SUP-01",
        "customer": "Stone & Son Suit Warehouse",
        "product": "20lb Hammermill Copy Paper (Pallets)",
        "quantity": 180,
        "value": 9400.0,
        "origin": "Scranton, PA",
        "destination": "New York, NY",
        "due_offset_min": 95,
        "eta_offset_min": 65,
        "route": [
            [41.4089, -75.6624],
            [41.1582, -75.3490],
            [40.9176, -74.9182],
            [40.8615, -74.3821],
            [40.7128, -74.0060],
        ],
    },
    {
        "id": "SHP-102",
        "order_id": "ORD-5002",
        "supplier_id": "SUP-04",
        "customer": "Lackawanna County Print Office",
        "product": "Legal Bond 8.5x14 Reams",
        "quantity": 240,
        "value": 12600.0,
        "origin": "Allentown, PA",
        "destination": "Philadelphia, PA",
        "due_offset_min": 80,
        "eta_offset_min": 55,
        "route": [
            [40.6084, -75.4902],
            [40.4210, -75.3410],
            [40.2398, -75.2804],
            [40.0750, -75.2110],
            [39.9526, -75.1652],
        ],
    },
    {
        "id": "SHP-103",
        "order_id": "ORD-5003",
        "supplier_id": "SUP-02",
        "customer": "Stamford Financial Services",
        "product": "Bright White Cardstock 110lb",
        "quantity": 120,
        "value": 7800.0,
        "origin": "Albany, NY",
        "destination": "Stamford, CT",
        "due_offset_min": 110,
        "eta_offset_min": 85,
        "route": [
            [42.6526, -73.7562],
            [42.2481, -73.7909],
            [41.7004, -73.9209],
            [41.3095, -73.6812],
            [41.0534, -73.5387],
        ],
    },
    {
        "id": "SHP-104",
        "order_id": "ORD-5004",
        "supplier_id": "SUP-03",
        "customer": "Nashua Tech Publishing",
        "product": "Glossy Brochure Stock",
        "quantity": 310,
        "value": 18200.0,
        "origin": "Albany, NY",
        "destination": "Nashua, NH",
        "due_offset_min": 120,
        "eta_offset_min": 95,
        "route": [
            [42.6526, -73.7562],
            [42.4501, -73.2454],
            [42.2626, -72.6009],
            [42.5584, -71.8023],
            [42.7654, -71.4676],
        ],
    },
    {
        "id": "SHP-105",
        "order_id": "ORD-5005",
        "supplier_id": "SUP-05",
        "customer": "Utica Community Schools",
        "product": "Recycled 30% Copy Paper",
        "quantity": 400,
        "value": 15400.0,
        "origin": "Syracuse, NY",
        "destination": "Utica, NY",
        "due_offset_min": 65,
        "eta_offset_min": 40,
        "route": [
            [43.0481, -76.1474],
            [43.0764, -75.8701],
            [43.0928, -75.6499],
            [43.0985, -75.4510],
            [43.1009, -75.2327],
        ],
    },
    {
        "id": "SHP-106",
        "order_id": "ORD-5006",
        "supplier_id": "SUP-01",
        "customer": "Buffalo Sabres Front Office",
        "product": "Heavyweight Letterhead Stock",
        "quantity": 95,
        "value": 6100.0,
        "origin": "Erie, PA",
        "destination": "Buffalo, NY",
        "due_offset_min": 90,
        "eta_offset_min": 60,
        "route": [
            [42.1292, -80.0851],
            [42.3401, -79.6401],
            [42.4520, -79.3339],
            [42.6810, -79.0120],
            [42.8864, -78.8784],
        ],
    },
    {
        "id": "SHP-107",
        "order_id": "ORD-5007",
        "supplier_id": "SUP-04",
        "customer": "Pennsylvania Dept. of Revenue",
        "product": "Archival Acid-Free Bond",
        "quantity": 260,
        "value": 14900.0,
        "origin": "Scranton, PA",
        "destination": "Harrisburg, PA",
        "due_offset_min": 85,
        "eta_offset_min": 58,
        "route": [
            [41.4089, -75.6624],
            [41.2459, -75.8813],
            [41.0012, -76.3301],
            [40.6601, -76.6800],
            [40.2732, -76.8867],
        ],
    },
    {
        "id": "SHP-108",
        "order_id": "ORD-5008",
        "supplier_id": "SUP-01",
        "customer": "Carnegie Legal Partners",
        "product": "Cotton Watermarked Bond",
        "quantity": 140,
        "value": 11200.0,
        "origin": "Erie, PA",
        "destination": "Pittsburgh, PA",
        "due_offset_min": 100,
        "eta_offset_min": 75,
        "route": [
            [42.1292, -80.0851],
            [41.6378, -80.1514],
            [41.2330, -80.1450],
            [40.8612, -80.0250],
            [40.4406, -79.9959],
        ],
    },
    {
        "id": "SHP-109",
        "order_id": "ORD-5009",
        "supplier_id": "SUP-05",
        "customer": "Cornell University Press",
        "product": "100lb Book Text Cream",
        "quantity": 350,
        "value": 19500.0,
        "origin": "Syracuse, NY",
        "destination": "Ithaca, NY",
        "due_offset_min": 70,
        "eta_offset_min": 45,
        "route": [
            [43.0481, -76.1474],
            [42.8410, -76.2450],
            [42.6001, -76.1870],
            [42.5020, -76.3401],
            [42.4430, -76.5019],
        ],
    },
    {
        "id": "SHP-110",
        "order_id": "ORD-5010",
        "supplier_id": "SUP-03",
        "customer": "Rochester Medical Imaging",
        "product": "Coated Laser Printer Stock",
        "quantity": 210,
        "value": 13400.0,
        "origin": "Syracuse, NY",
        "destination": "Rochester, NY",
        "due_offset_min": 75,
        "eta_offset_min": 50,
        "route": [
            [43.0481, -76.1474],
            [43.0598, -76.4801],
            [43.0301, -76.9510],
            [43.0810, -77.3120],
            [43.1566, -77.6088],
        ],
    },
    {
        "id": "SHP-111",
        "order_id": "ORD-5011",
        "supplier_id": "SUP-02",
        "customer": "Binghamton Herald Print",
        "product": "Newsprint & Tabloid Rolls",
        "quantity": 280,
        "value": 10800.0,
        "origin": "Scranton, PA",
        "destination": "Binghamton, NY",
        "due_offset_min": 60,
        "eta_offset_min": 38,
        "route": [
            [41.4089, -75.6624],
            [41.6101, -75.6801],
            [41.8250, -75.7120],
            [41.9701, -75.7601],
            [42.0987, -75.9180],
        ],
    },
    {
        "id": "SHP-112",
        "order_id": "ORD-5012",
        "supplier_id": "SUP-04",
        "customer": "Newark Port Logistics",
        "product": "Thermal Shipping Labels",
        "quantity": 500,
        "value": 8900.0,
        "origin": "Allentown, PA",
        "destination": "Newark, NJ",
        "due_offset_min": 80,
        "eta_offset_min": 52,
        "route": [
            [40.6084, -75.4902],
            [40.6762, -75.1501],
            [40.6410, -74.7450],
            [40.6800, -74.4100],
            [40.7357, -74.1724],
        ],
    },
    {
        "id": "SHP-113",
        "order_id": "ORD-5013",
        "supplier_id": "SUP-01",
        "customer": "Prince Family Paper Partners",
        "product": "24lb Premium Multipurpose",
        "quantity": 190,
        "value": 11700.0,
        "origin": "Scranton, PA",
        "destination": "Baltimore, MD",
        "due_offset_min": 130,
        "eta_offset_min": 100,
        "route": [
            [41.4089, -75.6624],
            [40.8201, -76.2101],
            [40.2732, -76.8867],
            [39.9626, -76.7277],
            [39.2904, -76.6122],
        ],
    },
    {
        "id": "SHP-114",
        "order_id": "ORD-5014",
        "supplier_id": "SUP-02",
        "customer": "Boston Beacon Media",
        "product": "Satin Presentation Paper",
        "quantity": 225,
        "value": 16200.0,
        "origin": "Albany, NY",
        "destination": "Boston, MA",
        "due_offset_min": 125,
        "eta_offset_min": 95,
        "route": [
            [42.6526, -73.7562],
            [42.4480, -73.2450],
            [42.1015, -72.5898],
            [42.2626, -71.8023],
            [42.3601, -71.0589],
        ],
    },
    {
        "id": "SHP-115",
        "order_id": "ORD-5015",
        "supplier_id": "SUP-03",
        "customer": "Vance Refrigeration HQ",
        "product": "Invoice Carbonless 3-Part",
        "quantity": 160,
        "value": 7400.0,
        "origin": "Utica, NY",
        "destination": "Scranton, PA",
        "due_offset_min": 105,
        "eta_offset_min": 78,
        "route": [
            [43.1009, -75.2327],
            [42.7320, -75.4510],
            [42.3450, -75.7201],
            [41.9420, -75.8101],
            [41.4089, -75.6624],
        ],
    },
]


async def _populate_seed_rows(session: AsyncSession) -> None:
    now = utc_now()

    for sup in SUPPLIERS:
        session.add(Supplier(**sup))

    for idx, item in enumerate(SEED_SHIPMENTS):
        due_at = now + timedelta(minutes=item["due_offset_min"])
        eta = now + timedelta(minutes=item["eta_offset_min"])
        route = item["route"]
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
        session.add(
            Event(
                event_id=str(uuid.uuid4()),
                shipment_id=item["id"],
                type="dispatched",
                payload={"lat": start_lat, "lng": start_lng, "eta": eta.isoformat()},
                occurred_at=now,
                received_at=now,
            )
        )

    await session.commit()


async def seed_if_empty(session: AsyncSession) -> bool:
    count = (await session.execute(select(func.count()).select_from(Shipment))).scalar_one()
    if count > 0:
        return False
    await _populate_seed_rows(session)
    return True


async def reset_demo_data(session: AsyncSession) -> None:
    await session.execute(delete(Event))
    await session.execute(delete(Shipment))
    await session.execute(delete(Promise))
    await session.execute(delete(Order))
    await session.execute(delete(Supplier))
    await session.commit()
    await _populate_seed_rows(session)


async def reset_demo_and_broadcast(session: AsyncSession, simulator: object, ws_manager: object) -> int:
    from app.services.ingestion import build_state_sync_message

    simulator.reset()  # type: ignore[attr-defined]
    await reset_demo_data(session)
    sync_msg = await build_state_sync_message(session)
    await ws_manager.broadcast_json(sync_msg)  # type: ignore[attr-defined]
    return len(sync_msg["dashboard"]["shipments"])
