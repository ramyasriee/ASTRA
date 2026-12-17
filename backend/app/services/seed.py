from datetime import timedelta
import uuid

from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.tables import Event, Order, Promise, Shipment, Supplier, utc_now

SUPPLIERS = [
    {"id": "SUP-01", "name": "Peenya Paper & Pulp Hub", "location": "Peenya, Bengaluru"},
    {"id": "SUP-02", "name": "Mysuru Kraft & Mills", "location": "Mysuru, Karnataka"},
    {"id": "SUP-03", "name": "Bommasandra Fine Bond Co.", "location": "Bommasandra, Bengaluru"},
    {"id": "SUP-04", "name": "Tumakuru Packaging Depot", "location": "Tumakuru, Karnataka"},
    {"id": "SUP-05", "name": "Devanahalli Logistics Paper", "location": "Devanahalli, Bengaluru"},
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
    bind = session.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        await session.execute(
            text("TRUNCATE TABLE events, shipments, promises, orders, suppliers RESTART IDENTITY CASCADE")
        )
    else:
        await session.execute(delete(Event))
        await session.execute(delete(Shipment))
        await session.execute(delete(Promise))
        await session.execute(delete(Order))
        await session.execute(delete(Supplier))
        await session.flush()
    await _populate_seed_rows(session)


async def reset_demo_and_broadcast(session: AsyncSession, simulator: object, ws_manager: object) -> int:
    from app.services.ingestion import build_state_sync_message

    async with simulator.lock:  # type: ignore[attr-defined]
        simulator.reset()  # type: ignore[attr-defined]
        await reset_demo_data(session)
        sync_msg = await build_state_sync_message(session)
    await ws_manager.broadcast_json(sync_msg)  # type: ignore[attr-defined]
    return len(sync_msg["dashboard"]["shipments"])
