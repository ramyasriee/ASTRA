import logging
from typing import Sequence

import httpx

from app.config import Settings
from app.models.schemas import (
    AskAgentResponse,
    InventoryItemOut,
    RestockRecommendationOut,
    ShipmentSummary,
    SupplierHealthOut,
)

logger = logging.getLogger(__name__)


def detect_configured_provider(settings: Settings) -> str | None:
    """Return the first configured optional LLM provider name, or None."""
    if settings.gemini_api_key and settings.gemini_api_key.strip():
        return "gemini"
    if settings.openai_api_key and settings.openai_api_key.strip():
        return "openai"
    return None


async def _call_llm_text(settings: Settings, system_prompt: str, user_prompt: str) -> tuple[str | None, str | None]:
    """Call Gemini or OpenAI via httpx with strict timeout; return (text, provider) or (None, None)."""
    provider = detect_configured_provider(settings)
    if provider is None:
        return None, None

    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            if provider == "gemini":
                url = (
                    f"https://generativelanguage.googleapis.com/v1beta/models/"
                    f"{settings.gemini_model}:generateContent?key={settings.gemini_api_key.strip()}"
                )
                payload = {
                    "systemInstruction": {"parts": [{"text": system_prompt}]},
                    "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
                    "generationConfig": {"temperature": 0.2, "maxOutputTokens": 260},
                }
                resp = await client.post(url, json=payload)
                resp.raise_for_status()
                data = resp.json()
                text = (
                    data.get("candidates", [{}])[0]
                    .get("content", {})
                    .get("parts", [{}])[0]
                    .get("text", "")
                    .strip()
                )
                return (text or None), ("gemini" if text else None)

            # OpenAI fallback
            url = "https://api.openai.com/v1/chat/completions"
            headers = {"Authorization": f"Bearer {settings.openai_api_key.strip()}"}
            payload = {
                "model": settings.openai_model,
                "temperature": 0.2,
                "max_tokens": 260,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
            }
            resp = await client.post(url, headers=headers, json=payload)
            resp.raise_for_status()
            data = resp.json()
            text = (
                data.get("choices", [{}])[0]
                .get("message", {})
                .get("content", "")
                .strip()
            )
            return (text or None), ("openai" if text else None)
    except Exception as exc:
        logger.warning("Optional LLM advisor fallback triggered (%s): %s", provider, exc)
        return None, None


async def enrich_recommendation_rationale(
    settings: Settings,
    context_summary: str,
    fallback_rationale: str,
) -> tuple[str, bool]:
    """Optionally polish a restock rationale with LLM synthesis, falling back safely."""
    text, _ = await _call_llm_text(
        settings=settings,
        system_prompt=(
            "You are PaperTrail Ops Agent for Dunder Mifflin Bengaluru/Karnataka. "
            "Write a concise 2-sentence supply chain restock rationale citing exact hub, SKU, and shipment IDs."
        ),
        user_prompt=context_summary,
    )
    if text:
        return text, True
    return fallback_rationale, False


def _deterministic_ops_answer(
    question: str,
    items: Sequence[InventoryItemOut],
    shipments: Sequence[ShipmentSummary],
    recommendations: Sequence[RestockRecommendationOut],
    suppliers: Sequence[SupplierHealthOut],
) -> tuple[str, list[str], list[str]]:
    """Build a crisp data-grounded operational answer directly from live DB state."""
    q_lower = question.lower()
    at_risk_items = sorted(
        [i for i in items if i.forecast.risk_tier != "healthy"],
        key=lambda i: (-i.forecast.stockout_probability, i.forecast.runway_hours),
    )
    disrupted_shipments = [s for s in shipments if s.status in ("at_risk", "silent")]
    outage_suppliers = [s for s in suppliers if s.outage_active]
    pending_recs = [r for r in recommendations if r.status == "pending"]

    ref_hubs = sorted({i.hub_id for i in at_risk_items[:4]})
    ref_shipments = sorted({s.id for s in disrupted_shipments[:5]})

    # Handle targeted what-if questions (e.g., supplier outage or delay impact)
    mentioned_suppliers = [
        s for s in suppliers if s.supplier_id.lower() in q_lower or s.name.lower().split()[0] in q_lower
    ]
    mentioned_hubs = [
        i for i in items if i.hub_id.lower() in q_lower or i.hub_name.lower().split()[0] in q_lower
    ]

    lines: list[str] = []

    if mentioned_suppliers:
        sup = mentioned_suppliers[0]
        affected = [s for s in shipments if s.supplier_id == sup.supplier_id and s.status != "delivered"]
        alt_sups = [s for s in suppliers if s.supplier_id != sup.supplier_id and not s.outage_active]
        alt_label = alt_sups[0].name if alt_sups else "peer regional hubs"
        lines.append(
            f"Supplier impact check for {sup.name} ({sup.supplier_id}, reliability {int(sup.effective_reliability * 100)}%): "
            f"{len(affected)} active shipments ({', '.join(s.id for s in affected[:4]) or 'none'}) originate here."
        )
        lines.append(
            f"If {sup.supplier_id} stalls, PaperTrail automatically reroutes orders to {alt_label} "
            f"or triggers lateral hub transfers from surplus Bengaluru depots."
        )
        ref_shipments = sorted(set(ref_shipments + [s.id for s in affected]))

    if mentioned_hubs and not lines:
        focus = sorted(mentioned_hubs, key=lambda i: -i.forecast.stockout_probability)[0]
        lines.append(
            f"{focus.hub_name} — {focus.sku_name}: {focus.available:.0f} {focus.unit} available, "
            f"burning {focus.forecast.effective_daily_burn:.0f}/day (runway {focus.forecast.runway_hours:.1f}h, "
            f"stockout risk {int(focus.forecast.stockout_probability * 100)}%)."
        )
        if focus.forecast.risk_drivers:
            lines.append(f"Primary driver: {focus.forecast.risk_drivers[0]}.")
        ref_hubs = sorted(set(ref_hubs + [focus.hub_id]))

    if not lines:
        if at_risk_items:
            top = at_risk_items[0]
            lines.append(
                f"Top shortage exposure: {top.hub_name} ({top.sku_id}) is {top.forecast.risk_tier.upper()} "
                f"with {int(top.forecast.stockout_probability * 100)}% stockout probability and {top.forecast.runway_hours:.1f}h runway."
            )
        else:
            lines.append("All 16 hub-SKU lanes are currently healthy within the 48h forecast horizon.")

        if disrupted_shipments:
            lines.append(
                f"Active CP1 disruptions: {', '.join(f'{s.id} ({s.status})' for s in disrupted_shipments[:4])}."
            )
        if outage_suppliers:
            lines.append(
                f"Suppliers offline: {', '.join(s.supplier_id for s in outage_suppliers)} — excluded from routing."
            )

    if pending_recs:
        top_rec = pending_recs[0]
        lines.append(
            f"Recommended action [{top_rec.id}]: Dispatch {top_rec.recommended_qty} units to {top_rec.hub_id} "
            f"via {top_rec.source_name} ({top_rec.source_type}, ETA {top_rec.estimated_eta_minutes}m, "
            f"est. ${top_rec.estimated_cost:,.0f})."
        )
    elif not at_risk_items:
        lines.append("No pending restock orders needed right now.")

    return " ".join(lines), ref_hubs, ref_shipments


async def answer_ops_query(
    settings: Settings,
    question: str,
    items: Sequence[InventoryItemOut],
    shipments: Sequence[ShipmentSummary],
    recommendations: Sequence[RestockRecommendationOut],
    suppliers: Sequence[SupplierHealthOut],
) -> AskAgentResponse:
    """Answer an operator what-if/status query with optional LLM synthesis and deterministic fallback."""
    fallback_answer, ref_hubs, ref_shipments = _deterministic_ops_answer(
        question, items, shipments, recommendations, suppliers
    )

    at_risk_summary = "; ".join(
        f"{i.hub_id}/{i.sku_id}: tier={i.forecast.risk_tier}, prob={i.forecast.stockout_probability:.0%}, "
        f"runway={i.forecast.runway_hours}h, avail={i.available:.0f}"
        for i in items
        if i.forecast.risk_tier != "healthy"
    ) or "None"
    disrupted_summary = "; ".join(
        f"{s.id} ({s.status}, sup={s.supplier_id}, hub={s.hub_id}, sku={s.sku_id})"
        for s in shipments
        if s.status in ("at_risk", "silent")
    ) or "None"
    rec_summary = "; ".join(
        f"{r.id}: {r.recommended_qty} {r.sku_id} -> {r.hub_id} via {r.source_id} ({r.source_type}, ${r.estimated_cost:.0f}, {r.estimated_eta_minutes}m)"
        for r in recommendations[:4]
    ) or "None"

    llm_text, provider = await _call_llm_text(
        settings=settings,
        system_prompt=(
            "You are PaperTrail Ops Agent for Dunder Mifflin Karnataka. Answer the operator's question in 3 concise "
            "sentences using ONLY the provided live metrics, shipment IDs, and recommendations."
        ),
        user_prompt=(
            f"Question: {question}\n"
            f"At-risk inventory: {at_risk_summary}\n"
            f"Disrupted shipments: {disrupted_summary}\n"
            f"Pending restocks: {rec_summary}"
        ),
    )

    return AskAgentResponse(
        question=question,
        answer=llm_text or fallback_answer,
        llm_used=llm_text is not None,
        provider=provider,
        referenced_hubs=ref_hubs,
        referenced_shipments=ref_shipments,
    )
