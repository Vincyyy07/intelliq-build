"""IntelliQ AI Assistant service (modular, role-scoped, tool-calling).

Answers natural-language questions across Customer, Staff, and Admin portals
using live PostgreSQL/SQLite records, existing analytics/forecasting/allocation
services, and the existing Gradient Boosting Regressor models (read-only).

Supports:
- Explicit role-gated tool calling (`_TOOL_REGISTRY`) with RBAC enforcement.
- Conversation history & follow-up context resolution.
- Optional Google Gemini function-calling integration when `GEMINI_API_KEY` is set
  in `backend/.env`, with automatic fallback to the deterministic local
  tool-calling engine (zero API key required, zero fabricated data).
"""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import (
    Appointment,
    AppointmentSlot,
    AppointmentStatus,
    BottleneckAlert,
    Counter,
    CounterStatus,
    PriorityRule,
    Token,
    TokenStatus,
    User,
    UserRole,
)
from app.services.allocation_engine import generate_allocation_recommendations
from app.services.counter_service import ACTIVE_TOKEN_STATUSES
from app.services.forecasting_engine import generate_peak_hour_forecast
from app.services.prediction_engine import (
    estimate_dynamic_wait_minutes,
    live_operational_context,
    predict_service_time_min,
    predict_waiting_time_min,
)
from app.services.queue_engine import (
    ordered_active_tokens,
    recommend_alternative_counters,
    token_to_response,
)

logger = logging.getLogger("intelliq.ai")


def _as_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _extract_item_count(text: str) -> int | None:
    match = re.search(
        r"\b(\d{1,3})\s*(?:items?|products?|things?|goods?)\b",
        text,
        flags=re.IGNORECASE,
    )
    if match:
        val = int(match.group(1))
        if 1 <= val <= 999:
            return val
    return None


def _extract_service_type(text: str, explicit_only: bool = False) -> str | None:
    low = text.lower()
    if "express" in low:
        return "express"
    if "bulk" in low:
        return "bulk"
    if "standard" in low:
        return "standard"
    return None if explicit_only else "standard"


def _load_json_safe(path: Path) -> dict[str, Any] | None:
    try:
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        pass
    return None


def get_ai_insights() -> dict[str, Any]:
    ml_dir = Path(__file__).resolve().parents[1] / "ml"
    eval_report = _load_json_safe(ml_dir / "evaluation_report.json")
    bench_report = _load_json_safe(ml_dir / "benchmarks" / "benchmark_results.json")
    explain_data = _load_json_safe(ml_dir / "outputs" / "explainability_data.json")
    settings = get_settings()

    top_features: dict[str, list[dict[str, Any]]] = {}
    if explain_data and "models" in explain_data:
        for key in ("service_time", "waiting_time"):
            perms = explain_data["models"].get(key, {}).get("permutation_importance", [])
            top_features[key] = perms[:5]

    return {
        "gemini_configured": bool(settings.GEMINI_API_KEY),
        "gemini_model": settings.GEMINI_MODEL if settings.GEMINI_API_KEY else None,
        "evaluation": eval_report,
        "best_by_target": bench_report.get("best_by_target") if bench_report else None,
        "top_features": top_features,
    }


# ============================================================================
# Role-Gated Backend Tool Implementations (reuse existing authoritative code)
# ============================================================================

def _tool_customer_token_status(db: Session, user: User, _: dict[str, Any]) -> dict[str, Any]:
    if user.role != UserRole.CUSTOMER.value:
        return {"error": "Permission denied: customer-only tool."}
    active_tok = db.scalar(
        select(Token).where(
            Token.customer_id == user.id,
            Token.status.in_(ACTIVE_TOKEN_STATUSES),
        )
    )
    if active_tok is None:
        return {"has_active_token": False, "message": "No active token found for this customer."}
    tr = token_to_response(db, active_tok)
    counter = db.get(Counter, active_tok.counter_id)
    turn_approaching = (
        tr.status in (TokenStatus.CALLED.value, TokenStatus.BILLING.value)
        or tr.people_ahead <= 1
        or (tr.estimated_wait_min is not None and tr.estimated_wait_min <= 3)
    )
    return {
        "has_active_token": True,
        "token_id": str(tr.id),
        "number": tr.number,
        "counter_number": counter.number if counter else None,
        "counter_name": counter.name if counter else None,
        "counter_status": counter.status if counter else None,
        "status": tr.status,
        "position": tr.position,
        "people_ahead": tr.people_ahead,
        "estimated_wait_min": tr.estimated_wait_min,
        "predicted_service_min": tr.predicted_service_min,
        "priority_category": tr.priority_category,
        "turn_approaching": turn_approaching,
        "explanation": (
            "Estimated wait combines live remaining checkout times ahead (65%) "
            "with the Gradient Boosting waiting-time model (35%)."
        ),
    }


def _tool_counter_recommendations(
    db: Session, user: User, args: dict[str, Any]
) -> dict[str, Any]:
    items_count = max(1, min(999, int(args.get("items_count") or 5)))
    service_type = args.get("service_type")
    recs = recommend_alternative_counters(
        db, items_count=items_count, service_type=service_type
    )
    counters = db.scalars(select(Counter).order_by(Counter.number.asc())).all()
    return {
        "active_counters_count": sum(
            1 for c in counters if c.status == CounterStatus.ACTIVE.value
        ),
        "total_counters_count": len(counters),
        "recommendations": [r.model_dump(mode="json") for r in recs[:5]],
    }


def _tool_ml_prediction(
    db: Session, _: User, args: dict[str, Any]
) -> dict[str, Any]:
    items_count = max(1, min(999, int(args.get("items_count") or 5)))
    service_type = str(args.get("service_type") or "standard").lower()
    recs = recommend_alternative_counters(db, items_count=items_count)
    best_q = recs[0].queue_length if recs else 0
    avg_svc, counters_open, staff_avail = live_operational_context(db)
    pred_svc, used_svc, _ = predict_service_time_min(
        items_count=items_count, service_type=service_type
    )
    pred_wait, used_wait, _ = predict_waiting_time_min(
        queue_length=best_q,
        items_count=items_count,
        service_type=service_type,
        avg_service_time_min=avg_svc,
        counters_open=counters_open,
        staff_available=staff_avail,
    )
    return {
        "items_count": items_count,
        "service_type": service_type,
        "queue_length_used": best_q,
        "predicted_service_min": pred_svc,
        "predicted_wait_min": pred_wait,
        "used_ml_model": used_svc and used_wait,
        "model": "GradientBoostingRegressor (unchanged production model)",
    }


def _tool_customer_appointments(db: Session, user: User, _: dict[str, Any]) -> dict[str, Any]:
    if user.role != UserRole.CUSTOMER.value:
        return {"error": "Permission denied: customer-only tool."}
    now = datetime.now(timezone.utc)
    appts = db.scalars(
        select(Appointment)
        .where(
            Appointment.customer_id == user.id,
            Appointment.status == AppointmentStatus.BOOKED.value,
        )
        .order_by(Appointment.created_at.desc())
    ).all()
    items = []
    for a in appts[:5]:
        s = db.get(AppointmentSlot, a.slot_id)
        if not s:
            continue
        start_u, end_u = _as_utc(s.start_time), _as_utc(s.end_time)
        items.append(
            {
                "id": str(a.id),
                "start_time_utc": start_u.isoformat(),
                "end_time_utc": end_u.isoformat(),
                "service_type": s.service_type,
                "product_count": a.product_count,
                "check_in_open": (start_u - timedelta(minutes=30)) <= now <= end_u,
            }
        )
    open_slots_count = sum(
        1
        for s in db.scalars(select(AppointmentSlot)).all()
        if s.status == "OPEN"
        and s.booked_count < s.capacity
        and _as_utc(s.end_time) > now
    )
    return {
        "upcoming_appointments": items,
        "open_slots_count": open_slots_count,
    }


def _tool_priority_rules(db: Session, _: User, __: dict[str, Any]) -> dict[str, Any]:
    rules = db.scalars(
        select(PriorityRule)
        .where(PriorityRule.is_active.is_(True))
        .order_by(PriorityRule.weight.asc())
    ).all()
    return {
        "rules": [
            {
                "code": r.code,
                "name": r.name,
                "weight": r.weight,
                "aging_minutes": r.aging_minutes,
                "aging_boost": r.aging_boost,
                "requires_verification": r.requires_verification,
            }
            for r in rules
        ]
    }


def _tool_staff_queue_details(db: Session, user: User, _: dict[str, Any]) -> dict[str, Any]:
    if user.role not in (UserRole.STAFF.value, UserRole.ADMIN.value):
        return {"error": "Permission denied: staff/admin tool."}
    now = datetime.now(timezone.utc)
    counters = db.scalars(select(Counter).order_by(Counter.number.asc())).all()
    assigned = next((c for c in counters if c.staff_id == user.id), None)

    scope_counters = [assigned] if (user.role == UserRole.STAFF.value and assigned) else counters
    waiting_tokens: list[dict[str, Any]] = []
    counter_summaries: list[dict[str, Any]] = []
    total_waiting_workspace = 0

    for c in counters:
        q = ordered_active_tokens(db, c.id)
        w_cnt = sum(1 for t in q if t.status in (TokenStatus.WAITING.value, TokenStatus.CALLED.value))
        total_waiting_workspace += w_cnt
        if c in scope_counters:
            est_wait = estimate_dynamic_wait_minutes(
                db, c, q, items_count=1, service_type=c.service_type
            )
            billing = next((t for t in q if t.status == TokenStatus.BILLING.value), None)
            counter_summaries.append(
                {
                    "number": c.number,
                    "name": c.name,
                    "status": c.status,
                    "queue_length": len(q),
                    "waiting_count": w_cnt,
                    "estimated_wait_min": est_wait,
                    "billing_token": billing.number if billing else None,
                    "next_token": (
                        {
                            "number": q[0].number,
                            "customer_name": q[0].customer_name,
                            "status": q[0].status,
                            "product_count": q[0].product_count,
                            "priority_category": q[0].priority_category,
                        }
                        if q
                        else None
                    ),
                }
            )
            for t in q:
                if t.status in (TokenStatus.WAITING.value, TokenStatus.CALLED.value):
                    waited_min = round(
                        max(0.0, (now - _as_utc(t.arrival_at)).total_seconds() / 60.0), 1
                    )
                    waiting_tokens.append(
                        {
                            "number": t.number,
                            "customer_name": t.customer_name,
                            "counter_number": c.number,
                            "counter_name": c.name,
                            "status": t.status,
                            "priority_category": t.priority_category,
                            "waited_min": waited_min,
                        }
                    )

    waiting_tokens.sort(key=lambda x: x["waited_min"], reverse=True)
    return {
        "assigned_counter": counter_summaries[0] if (user.role == UserRole.STAFF.value and counter_summaries) else None,
        "counters": counter_summaries,
        "total_waiting_workspace": total_waiting_workspace,
        "longest_waiting_customer": waiting_tokens[0] if waiting_tokens else None,
    }


def _tool_peak_hours_forecast(db: Session, user: User, _: dict[str, Any]) -> dict[str, Any]:
    if user.role not in (UserRole.STAFF.value, UserRole.ADMIN.value):
        return {"error": "Permission denied: staff/admin tool."}
    forecast = generate_peak_hour_forecast(db, persist=False)
    sorted_hours = sorted(
        forecast.hourly_series, key=lambda h: h.forecast_arrivals, reverse=True
    )
    return {
        "target_date": forecast.target_date,
        "methodology": forecast.methodology,
        "peak_hours": forecast.peak_hours,
        "top_hours": [
            {
                "hour_label": h.hour_label,
                "forecast_arrivals": h.forecast_arrivals,
                "recommended_counters": h.recommended_counters,
            }
            for h in sorted_hours[:4]
        ],
    }


def _tool_wait_reduction_suggestions(
    db: Session, user: User, _: dict[str, Any]
) -> dict[str, Any]:
    if user.role not in (UserRole.STAFF.value, UserRole.ADMIN.value):
        return {"error": "Permission denied: staff/admin tool."}
    alloc = generate_allocation_recommendations(db)
    alerts = db.scalars(
        select(BottleneckAlert)
        .where(BottleneckAlert.is_resolved.is_(False))
        .order_by(BottleneckAlert.created_at.desc())
        .limit(5)
    ).all()
    counters = db.scalars(select(Counter).order_by(Counter.number.asc())).all()
    loads = [
        (c.number, c.name, c.status, len(ordered_active_tokens(db, c.id)))
        for c in counters
    ]
    suggestions: list[str] = []
    for a in alloc[:3]:
        suggestions.append(f"**{a.action}** ({a.priority}): {a.reason}")
    for al in alerts[:3]:
        suggestions.append(f"Alert `[{al.severity}]` {al.message} — {al.recommendation}")
    if not suggestions:
        busy = [x for x in loads if x[2] == "ACTIVE" and x[3] >= 3]
        paused = [x for x in loads if x[2] == "PAUSED"]
        if busy and paused:
            suggestions.append(
                f"Reopen paused counter **Counter {paused[0][0]:02d} ({paused[0][1]})** "
                f"to relieve **Counter {busy[0][0]:02d} ({busy[0][1]})** ({busy[0][3]} active)."
            )
        else:
            suggestions.append(
                "Queues are currently balanced across active counters. "
                "Keep calling tokens promptly, encourage customers with shorter baskets to use express lanes, "
                "and watch for stalled billing checkouts."
            )
    return {
        "open_bottlenecks_count": len(alerts),
        "allocation_recommendations": [a.model_dump(mode="json") for a in alloc[:5]],
        "suggestions": suggestions,
    }


def _tool_today_analytics(db: Session, user: User, _: dict[str, Any]) -> dict[str, Any]:
    if user.role not in (UserRole.STAFF.value, UserRole.ADMIN.value):
        return {"error": "Permission denied: staff/admin tool."}
    now = datetime.now(timezone.utc)
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    all_tokens = db.scalars(select(Token)).all()
    window_tokens = [t for t in all_tokens if _as_utc(t.arrival_at) >= start]
    actual_waits = [
        max(0.0, (_as_utc(t.billing_at) - _as_utc(t.arrival_at)).total_seconds() / 60.0)
        for t in window_tokens
        if t.billing_at is not None
    ]
    predicted_waits = [float(t.entry_wait_min) for t in window_tokens]
    completed_today = sum(
        1
        for t in all_tokens
        if t.status == TokenStatus.SERVED.value
        and t.completed_at is not None
        and _as_utc(t.completed_at) >= start
    )
    missed_today = sum(
        1
        for t in all_tokens
        if t.status == TokenStatus.MISSED.value
        and t.completed_at is not None
        and _as_utc(t.completed_at) >= start
    )
    counters = db.scalars(select(Counter)).all()
    active_counters = sum(1 for c in counters if c.status == CounterStatus.ACTIVE.value)

    hourly_counts: dict[int, int] = {}
    for t in window_tokens:
        hr = _as_utc(t.arrival_at).hour
        hourly_counts[hr] = hourly_counts.get(hr, 0) + 1
    busiest_today = [
        {"hour": f"{h:02d}:00", "arrivals": cnt}
        for h, cnt in sorted(hourly_counts.items(), key=lambda x: x[1], reverse=True)[:3]
    ]

    return {
        "customers_visited_today": len({t.customer_id for t in window_tokens}),
        "total_tokens_today": len(window_tokens),
        "currently_waiting": sum(
            1
            for t in all_tokens
            if t.status in (TokenStatus.WAITING.value, TokenStatus.CALLED.value)
        ),
        "currently_billing": sum(
            1 for t in all_tokens if t.status == TokenStatus.BILLING.value
        ),
        "completed_today": completed_today,
        "missed_today": missed_today,
        "active_counters": active_counters,
        "total_counters": len(counters),
        "avg_predicted_wait_min": (
            round(sum(predicted_waits) / len(predicted_waits), 1)
            if predicted_waits
            else None
        ),
        "avg_actual_wait_min": (
            round(sum(actual_waits) / len(actual_waits), 1)
            if actual_waits
            else None
        ),
        "busiest_hours_today": busiest_today,
    }


def _tool_ml_model_accuracy(_: Session, user: User, __: dict[str, Any]) -> dict[str, Any]:
    if user.role not in (UserRole.STAFF.value, UserRole.ADMIN.value):
        return {"error": "Permission denied: staff/admin tool."}
    insights = get_ai_insights()
    ev = insights.get("evaluation") or {}
    return {
        "dataset": ev.get("dataset"),
        "train_period": ev.get("train_period"),
        "test_period": ev.get("test_period"),
        "test_rows": ev.get("test_rows"),
        "service_time_metrics": ev.get("service_time_model", {}).get("metrics"),
        "waiting_time_metrics": ev.get("waiting_time_model", {}).get("metrics"),
        "best_by_target": insights.get("best_by_target"),
    }


ToolFn = Callable[[Session, User, dict[str, Any]], dict[str, Any]]

_TOOL_REGISTRY: dict[str, tuple[set[str], str, ToolFn]] = {
    "get_customer_token_status": (
        {UserRole.CUSTOMER.value},
        "Retrieve the authenticated customer's active token, counter, queue position, people ahead, and estimated wait time.",
        _tool_customer_token_status,
    ),
    "get_counter_recommendations": (
        {UserRole.CUSTOMER.value, UserRole.STAFF.value, UserRole.ADMIN.value},
        "Rank active checkout counters by live estimated wait time using the existing recommendation service.",
        _tool_counter_recommendations,
    ),
    "predict_wait_and_service_time": (
        {UserRole.CUSTOMER.value, UserRole.STAFF.value, UserRole.ADMIN.value},
        "Run the existing Gradient Boosting Regressor models to estimate service time and waiting time for a given item count and service type.",
        _tool_ml_prediction,
    ),
    "get_customer_appointments": (
        {UserRole.CUSTOMER.value},
        "Retrieve the authenticated customer's upcoming appointments and open slot count.",
        _tool_customer_appointments,
    ),
    "get_priority_rules": (
        {UserRole.CUSTOMER.value, UserRole.STAFF.value, UserRole.ADMIN.value},
        "Read active queue priority rules and anti-starvation aging configuration from the database.",
        _tool_priority_rules,
    ),
    "get_staff_queue_details": (
        {UserRole.STAFF.value, UserRole.ADMIN.value},
        "Inspect live waiting counts, billing tokens, counter statuses, and the longest-waiting customer.",
        _tool_staff_queue_details,
    ),
    "get_peak_hours_forecast": (
        {UserRole.STAFF.value, UserRole.ADMIN.value},
        "Retrieve peak queue hour forecasts from the existing forecasting engine.",
        _tool_peak_hours_forecast,
    ),
    "get_wait_reduction_suggestions": (
        {UserRole.STAFF.value, UserRole.ADMIN.value},
        "Generate live operational wait-time reduction suggestions from allocation recommendations and bottleneck alerts.",
        _tool_wait_reduction_suggestions,
    ),
    "get_today_analytics_overview": (
        {UserRole.STAFF.value, UserRole.ADMIN.value},
        "Retrieve today's live database analytics: customers visited, completed, missed, waiting, avg predicted & actual wait, and busiest hours.",
        _tool_today_analytics,
    ),
    "get_ml_model_accuracy": (
        {UserRole.STAFF.value, UserRole.ADMIN.value},
        "Read the held-out evaluation report metrics (MAE, RMSE, R²) for the deployed Gradient Boosting models.",
        _tool_ml_model_accuracy,
    ),
}


def execute_tool(
    db: Session, user: User, tool_name: str, args: dict[str, Any] | None = None
) -> dict[str, Any]:
    entry = _TOOL_REGISTRY.get(tool_name)
    if entry is None:
        return {"error": f"Unknown tool: {tool_name}"}
    allowed_roles, _, fn = entry
    if user.role not in allowed_roles:
        return {"error": f"Role '{user.role}' is not permitted to call '{tool_name}'."}
    return fn(db, user, args or {})


def _build_role_context(
    db: Session, user: User, message: str
) -> tuple[dict[str, Any], list[dict[str, str]]]:
    """Compatibility helper reused by `ai_agent.py`."""
    ctx: dict[str, Any] = {
        "role": user.role,
        "user_name": user.name,
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
    }
    links: list[dict[str, str]] = []

    items_hint = _extract_item_count(message)
    svc_hint = _extract_service_type(message, explicit_only=False)

    counters = db.scalars(select(Counter).order_by(Counter.number.asc())).all()
    ctx["counters"] = [
        {
            "number": c.number,
            "name": c.name,
            "service_type": c.service_type,
            "status": c.status,
            "queue_length": len(ordered_active_tokens(db, c.id)),
        }
        for c in counters
    ]
    ctx["recommendations"] = _tool_counter_recommendations(
        db, user, {"items_count": items_hint or 5}
    )["recommendations"]

    if items_hint is not None:
        ctx["live_prediction"] = _tool_ml_prediction(
            db, user, {"items_count": items_hint, "service_type": svc_hint}
        )

    if user.role == UserRole.CUSTOMER.value:
        tok = _tool_customer_token_status(db, user, {})
        if tok.get("has_active_token"):
            ctx["active_token"] = tok
            links.append({"label": "View live token", "to": f"/customer/token/{tok['token_id']}"})
        else:
            links.append({"label": "Scan checkout QR", "to": "/customer/scan"})
        appts = _tool_customer_appointments(db, user, {})
        ctx["upcoming_appointments"] = appts["upcoming_appointments"]
        ctx["open_appointment_slots_count"] = appts["open_slots_count"]
        ctx["priority_rules"] = _tool_priority_rules(db, user, {})["rules"]
        links.append({"label": "Appointments", "to": "/customer/appointments"})
    elif user.role == UserRole.STAFF.value:
        ctx["staff_queue"] = _tool_staff_queue_details(db, user, {})
        links.append({"label": "Open my queue", "to": "/staff/queue"})
    elif user.role == UserRole.ADMIN.value:
        ctx["analytics_today"] = _tool_today_analytics(db, user, {})
        ctx["model_accuracy"] = _tool_ml_model_accuracy(db, user, {})
        links.append({"label": "Queue monitor", "to": "/admin/monitor"})
        links.append({"label": "Analytics", "to": "/admin/analytics"})

    return ctx, links[:3]


def _gemini_tool_declarations(role: str) -> list[dict[str, Any]]:
    decls = []
    for name, (allowed_roles, desc, _) in _TOOL_REGISTRY.items():
        if role not in allowed_roles:
            continue
        params: dict[str, Any] = {"type": "OBJECT", "properties": {}}
        if name == "predict_wait_and_service_time":
            params["properties"] = {
                "items_count": {"type": "INTEGER", "description": "Number of checkout items (1-999)"},
                "service_type": {"type": "STRING", "description": "express, standard, or bulk"},
            }
        elif name == "get_counter_recommendations":
            params["properties"] = {
                "items_count": {"type": "INTEGER", "description": "Number of checkout items"},
            }
        decls.append({"name": name, "description": desc, "parameters": params})
    return decls


async def _call_gemini(
    message: str,
    ctx: dict[str, Any],
    history: list[dict[str, str]] | None = None,
) -> str | None:
    """Backward-compatible helper for `ai_agent.py`."""
    settings = get_settings()
    if not settings.GEMINI_API_KEY:
        return None
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{settings.GEMINI_MODEL}:generateContent?key={settings.GEMINI_API_KEY}"
    )
    hist_text = ""
    if history:
        turns = history[-6:]
        hist_text = "\nRECENT_HISTORY:\n" + "\n".join(
            f"{t.get('role', 'user').upper()}: {t.get('content', '')}" for t in turns
        )
    system_prompt = (
        "You are IntelliQ AI Assistant. Answer strictly from LIVE_CONTEXT JSON. "
        "Never fabricate tokens, wait times, or counts. Keep replies concise (2-5 lines)."
    )
    body = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {
                        "text": f"{system_prompt}\n\nLIVE_CONTEXT:\n{json.dumps(ctx, default=str)}{hist_text}\n\nUSER_QUESTION: {message}"
                    }
                ],
            }
        ]
    }
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.post(url, json=body)
            if resp.status_code != 200:
                return None
            candidates = resp.json().get("candidates") or []
            if candidates:
                parts = candidates[0].get("content", {}).get("parts") or []
                if parts and parts[0].get("text"):
                    return str(parts[0]["text"]).strip()
    except Exception as exc:
        logger.warning("Gemini call failed: %s", exc)
    return None


async def _call_gemini_with_tools(
    db: Session,
    user: User,
    message: str,
    history: list[dict[str, str]] | None = None,
) -> tuple[str | None, list[str]]:
    settings = get_settings()
    if not settings.GEMINI_API_KEY:
        return None, []

    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{settings.GEMINI_MODEL}:generateContent?key={settings.GEMINI_API_KEY}"
    )
    contents: list[dict[str, Any]] = []
    for turn in (history or [])[-8:]:
        role = "model" if turn.get("role") == "assistant" else "user"
        text = str(turn.get("content", "")).strip()
        if text:
            contents.append({"role": role, "parts": [{"text": text}]})
    contents.append({"role": "user", "parts": [{"text": message}]})

    payload: dict[str, Any] = {
        "system_instruction": {
            "parts": [
                {
                    "text": (
                        f"You are IntelliQ AI Assistant for a {user.role} user ({user.name}). "
                        "Always use the provided tools to fetch real database records and Gradient Boosting predictions. "
                        "Never invent queue positions, wait times, customer counts, or accuracy metrics. "
                        "Explain estimates concisely in 2-6 lines with markdown bold/code formatting."
                    )
                }
            ]
        },
        "contents": contents,
        "tools": [{"function_declarations": _gemini_tool_declarations(user.role)}],
    }

    tools_used: list[str] = []
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            for _ in range(3):
                resp = await client.post(url, json=payload)
                if resp.status_code != 200:
                    logger.warning("Gemini tool call HTTP %s: %s", resp.status_code, resp.text[:200])
                    return None, tools_used
                candidates = resp.json().get("candidates") or []
                if not candidates:
                    return None, tools_used
                model_content = candidates[0].get("content") or {}
                parts = model_content.get("parts") or []
                fn_calls = [p["functionCall"] for p in parts if "functionCall" in p]
                if not fn_calls:
                    texts = [p.get("text", "") for p in parts if "text" in p]
                    return ("\n".join(texts).strip() or None), tools_used

                contents.append(model_content)
                fn_responses = []
                for fc in fn_calls:
                    t_name = str(fc.get("name", ""))
                    t_args = fc.get("args") or {}
                    tools_used.append(t_name)
                    result = execute_tool(db, user, t_name, t_args)
                    fn_responses.append(
                        {
                            "functionResponse": {
                                "name": t_name,
                                "response": {"result": result},
                            }
                        }
                    )
                contents.append({"role": "user", "parts": fn_responses})
                payload["contents"] = contents
    except Exception as exc:
        logger.warning("Gemini tool calling failed, falling back to local engine: %s", exc)
    return None, tools_used


def _resolve_followup_items(message: str, history: list[dict[str, str]] | None) -> int | None:
    direct = _extract_item_count(message)
    if direct is not None:
        return direct
    if history and any(k in message.lower() for k in ("bulk", "express", "standard", "same", "that")):
        for turn in reversed(history[-6:]):
            if turn.get("role") == "user":
                prev_items = _extract_item_count(str(turn.get("content", "")))
                if prev_items is not None:
                    return prev_items
    return None


def _local_ai_reply(message: str, ctx: dict[str, Any]) -> str:
    """Backward-compatible wrapper used by `ai_agent.py`."""
    low = message.lower()
    if "live_prediction" in ctx and any(
        k in low for k in ("how long", "wait", "time", "predict", "estimate", "take")
    ):
        lp = ctx["live_prediction"]
        return (
            f"For **{lp['items_count']} {lp['service_type']} items** right now "
            f"(shortest active queue: **{lp['queue_length_used']}** ahead):\n"
            f"- **Predicted service time**: `{lp['predicted_service_min']} min`\n"
            f"- **Predicted waiting time**: `{lp['predicted_wait_min']} min`"
        )
    recs = ctx.get("recommendations", [])
    if recs:
        best = recs[0]
        return (
            f"Fastest active counter right now: **Counter {best['counter_number']:02d} "
            f"({best['counter_name']})** with **{best['queue_length']}** in queue and "
            f"est. wait ~**{best['estimated_wait_min']} min**."
        )
    return "Ask me about your token, waiting time, fastest counter, peak hours, or analytics."


def _local_tool_calling_reply(
    db: Session,
    user: User,
    message: str,
    history: list[dict[str, str]] | None = None,
) -> tuple[str, list[str], list[dict[str, str]]]:
    low = message.lower()
    tools_used: list[str] = []
    links: list[dict[str, str]] = []

    def call(name: str, args: dict[str, Any] | None = None) -> dict[str, Any]:
        tools_used.append(name)
        return execute_tool(db, user, name, args)

    items_hint = _resolve_followup_items(message, history)
    svc_hint = _extract_service_type(message, explicit_only=False)

    # Explicit item-count ML prediction (works for any role, including follow-ups like "what about bulk?")
    if items_hint is not None and any(
        k in low for k in ("how long", "wait", "time", "predict", "estimate", "take", "bulk", "express", "standard", "items", "products")
    ):
        lp = call("predict_wait_and_service_time", {"items_count": items_hint, "service_type": svc_hint})
        return (
            f"For **{lp['items_count']} {lp['service_type']} items** right now "
            f"(shortest active queue: **{lp['queue_length_used']}** ahead):\n"
            f"- **Predicted service time**: `{lp['predicted_service_min']} min`\n"
            f"- **Predicted waiting time**: `{lp['predicted_wait_min']} min`\n"
            f"- Powered by the existing **Gradient Boosting Regressor** models.",
            tools_used,
            links,
        )

    # ---------------------------- CUSTOMER ----------------------------
    if user.role == UserRole.CUSTOMER.value:
        if any(k in low for k in ("where is my token", "my token", "ahead", "position", "wait", "turn", "approach", "status", "how long")):
            tok = call("get_customer_token_status")
            if tok.get("has_active_token"):
                links.append({"label": "View live token", "to": f"/customer/token/{tok['token_id']}"})
                wait_txt = "Paused" if tok["estimated_wait_min"] is None else f"{tok['estimated_wait_min']} min"
                approach_txt = (
                    "Yes — your turn is **approaching or ready**! Please stay near the counter."
                    if tok["turn_approaching"]
                    else "Not just yet — you'll get a live notification as your turn gets close."
                )
                return (
                    f"Your token **{tok['number']}** is at **Counter {tok['counter_number']:02d} ({tok['counter_name']})** "
                    f"(`{tok['status']}`, priority `{tok['priority_category']}`):\n"
                    f"- **Current position**: **#{tok['position']}**\n"
                    f"- **Customers ahead of you**: **{tok['people_ahead']}**\n"
                    f"- **Estimated wait**: **{wait_txt}** (predicted checkout: `{tok['predicted_service_min']} min`)\n"
                    f"- **Turn approaching?**: {approach_txt}",
                    tools_used,
                    links,
                )
            recs = call("get_counter_recommendations", {"items_count": 5})["recommendations"]
            links.append({"label": "Scan checkout QR", "to": "/customer/scan"})
            if recs:
                b = recs[0]
                return (
                    f"You don't have an active token right now. The fastest open option is "
                    f"**Counter {b['counter_number']:02d} ({b['counter_name']})** with "
                    f"**{b['queue_length']}** in queue and ~**{b['estimated_wait_min']} min** wait.",
                    tools_used,
                    links,
                )
            return ("You don't have an active token right now, and no counters are active.", tools_used, links)

        if any(k in low for k in ("fastest", "best counter", "recommend", "transfer", "shorter", "counter")):
            recs = call("get_counter_recommendations", {"items_count": 5})["recommendations"]
            if not recs:
                return ("No active counters are currently available.", tools_used, links)
            lines = ["Fastest open counters right now (live ML wait estimates):"]
            for r in recs[:3]:
                star = " — Recommended" if r["is_recommended"] else ""
                lines.append(
                    f"- **Counter {r['counter_number']:02d} ({r['counter_name']})**: "
                    f"{r['queue_length']} in queue, ~**{r['estimated_wait_min']} min**{star}"
                )
            return ("\n".join(lines), tools_used, links)

        if any(k in low for k in ("appointment", "slot", "book", "reschedule", "check in", "check-in")):
            data = call("get_customer_appointments")
            links.append({"label": "Appointments", "to": "/customer/appointments"})
            appts = data["upcoming_appointments"]
            if appts:
                a = appts[0]
                chk = "Check-in is **open now**!" if a["check_in_open"] else "Check-in opens 30 min before start."
                return (
                    f"You have **{len(appts)}** upcoming appointment(s). Next: "
                    f"`{a['start_time_utc'][:16].replace('T', ' ')} UTC` ({a['product_count']} items, `{a['service_type']}`). "
                    f"{chk} ({data['open_slots_count']} open slots available.)",
                    tools_used,
                    links,
                )
            return (
                f"You have no upcoming appointments. There are **{data['open_slots_count']}** open slot(s) available right now.",
                tools_used,
                links,
            )

        if any(k in low for k in ("priority", "senior", "emergency", "aging")):
            rules = call("get_priority_rules")["rules"]
            lines = ["Active priority rules (from the database):"]
            for r in rules:
                lock = " (verification required)" if r["requires_verification"] else ""
                lines.append(
                    f"- **{r['name']}** (`{r['code']}`): weight `+{r['weight']}`, "
                    f"aging `+{r['aging_boost']}` every `{r['aging_minutes']} min`{lock}"
                )
            return ("\n".join(lines), tools_used, links)

    # ----------------------------- STAFF ------------------------------
    elif user.role == UserRole.STAFF.value:
        links.append({"label": "Open my queue", "to": "/staff/queue"})
        if any(k in low for k in ("longest", "oldest", "waited")):
            q = call("get_staff_queue_details")
            lw = q.get("longest_waiting_customer")
            if lw:
                return (
                    f"Longest-waiting customer: **{lw['customer_name']}** (`{lw['number']}`) "
                    f"at **Counter {lw['counter_number']:02d} ({lw['counter_name']})** — "
                    f"waiting **{lw['waited_min']} min** (`{lw['status']}`, priority `{lw['priority_category']}`).",
                    tools_used,
                    links,
                )
            return ("No customers are currently waiting in queue.", tools_used, links)

        if any(k in low for k in ("peak", "busiest", "rush", "forecast")):
            fc = call("get_peak_hours_forecast")
            peaks = ", ".join(f"`{h}`" for h in fc["peak_hours"]) if fc["peak_hours"] else "None predicted"
            top_lines = [
                f"- `{h['hour_label']}`: ~{h['forecast_arrivals']} arrivals (recommended **{h['recommended_counters']}** counter(s))"
                for h in fc["top_hours"][:3]
            ]
            return (
                f"Predicted **peak queue hours** for `{fc['target_date']}`: {peaks}\n"
                + "\n".join(top_lines),
                tools_used,
                links,
            )

        if any(k in low for k in ("reduce", "faster", "improve", "bottleneck", "tip", "suggestion", "help")):
            sug = call("get_wait_reduction_suggestions")
            return (
                "Live recommendations to reduce waiting time:\n"
                + "\n".join(f"- {s}" for s in sug["suggestions"][:4]),
                tools_used,
                links,
            )

        if any(k in low for k in ("how many", "waiting", "status", "queue", "next")):
            q = call("get_staff_queue_details")
            mc = q.get("assigned_counter")
            if mc:
                nxt = mc["next_token"]
                est_txt = "Paused" if mc["estimated_wait_min"] is None else f"{mc['estimated_wait_min']} min"
                nxt_txt = (
                    f"**{nxt['number']}** — {nxt['customer_name']} (`{nxt['status']}`, {nxt['product_count']} items)"
                    if nxt
                    else "None"
                )
                return (
                    f"**Counter {mc['number']:02d} ({mc['name']})** status: `{mc['status']}`\n"
                    f"- **Waiting at your counter**: **{mc['waiting_count']}** (workspace total: **{q['total_waiting_workspace']}**)\n"
                    f"- **Currently billing**: `{mc['billing_token'] or 'None'}`\n"
                    f"- **Next token**: {nxt_txt}\n"
                    f"- **Estimated wait**: **{est_txt}**",
                    tools_used,
                    links,
                )
            return (
                f"No counter is assigned to your account. Workspace currently has "
                f"**{q['total_waiting_workspace']}** customer(s) waiting across **{len(q['counters'])}** counters.",
                tools_used,
                links,
            )

    # ----------------------------- ADMIN ------------------------------
    elif user.role == UserRole.ADMIN.value:
        links.append({"label": "Analytics", "to": "/admin/analytics"})
        links.append({"label": "Queue monitor", "to": "/admin/monitor"})

        if any(k in low for k in ("accurate", "accuracy", "r2", "mae", "rmse", "model", "ai prediction", "gradient")):
            acc = call("get_ml_model_accuracy")
            s = acc.get("service_time_metrics") or {}
            w = acc.get("waiting_time_metrics") or {}
            return (
                f"**Gradient Boosting Regressor** accuracy on held-out test set "
                f"(`{acc.get('test_period')}`, `n={acc.get('test_rows')}`):\n"
                f"- **Service-Time**: MAE `{s.get('mae_min')} min`, RMSE `{s.get('rmse_min')} min`, R² **`{s.get('r2')}`**\n"
                f"- **Waiting-Time**: MAE `{w.get('mae_min')} min`, RMSE `{w.get('rmse_min')} min`, R² **`{w.get('r2')}`**",
                tools_used,
                links,
            )

        if any(k in low for k in ("busiest", "peak", "rush", "hour")):
            an = call("get_today_analytics_overview")
            fc = call("get_peak_hours_forecast")
            today_str = (
                ", ".join(f"`{h['hour']}` ({h['arrivals']})" for h in an["busiest_hours_today"])
                if an["busiest_hours_today"]
                else "No arrivals recorded yet today"
            )
            peak_str = ", ".join(f"`{h}`" for h in fc["peak_hours"]) if fc["peak_hours"] else "None"
            return (
                f"- **Busiest hours today (live DB)**: {today_str}\n"
                f"- **Forecast peak hours (`{fc['target_date']}`)**: {peak_str}",
                tools_used,
                links,
            )

        if any(k in low for k in ("bottleneck", "reduce", "allocat", "staff", "alert")):
            sug = call("get_wait_reduction_suggestions")
            return (
                f"Open bottlenecks: **{sug['open_bottlenecks_count']}**\n"
                + "\n".join(f"- {s}" for s in sug["suggestions"][:4]),
                tools_used,
                links,
            )

        if any(k in low for k in ("visit", "today", "performance", "average", "avg", "waiting")):
            an = call("get_today_analytics_overview")
            pred_txt = f"{an['avg_predicted_wait_min']} min" if an["avg_predicted_wait_min"] is not None else "No data yet"
            act_txt = f"{an['avg_actual_wait_min']} min" if an["avg_actual_wait_min"] is not None else "No data yet"
            return (
                f"**Today's live queue performance**:\n"
                f"- **Customers visited**: **{an['customers_visited_today']}** ({an['total_tokens_today']} tokens)\n"
                f"- **Waiting / Billing**: **{an['currently_waiting']}** waiting, **{an['currently_billing']}** billing\n"
                f"- **Completed / Missed**: **{an['completed_today']}** served, **{an['missed_today']}** missed\n"
                f"- **Active counters**: **{an['active_counters']} / {an['total_counters']}**\n"
                f"- **Avg. predicted wait**: `{pred_txt}` | **Avg. actual wait**: `{act_txt}`",
                tools_used,
                links,
            )

    # Fallback snapshot
    rec_data = call("get_counter_recommendations", {"items_count": 5})
    recs = rec_data["recommendations"]
    best_line = (
        f" Fastest counter: **Counter {recs[0]['counter_number']:02d} ({recs[0]['counter_name']})** "
        f"(~**{recs[0]['estimated_wait_min']} min**)."
        if recs
        else ""
    )
    return (
        f"Live snapshot: **{rec_data['active_counters_count']} / {rec_data['total_counters_count']}** "
        f"counters active.{best_line} Ask one of the suggested questions above for detailed live data.",
        tools_used,
        links,
    )


async def answer_assistant_query(
    db: Session,
    user: User,
    message: str,
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    cleaned = message.strip()
    gemini_reply, gemini_tools = await _call_gemini_with_tools(db, user, cleaned, history)
    if gemini_reply:
        _, links = _build_role_context(db, user, cleaned)
        return {
            "reply": gemini_reply,
            "provider": "gemini",
            "model": get_settings().GEMINI_MODEL,
            "tools_used": gemini_tools,
            "links": links,
            "context_used": {"role": user.role, "tool_calls": len(gemini_tools)},
        }

    reply, tools_used, links = _local_tool_calling_reply(db, user, cleaned, history)
    return {
        "reply": reply,
        "provider": "intelliq-ml-local",
        "model": "GradientBoostingRegressor + live DB tools",
        "tools_used": tools_used,
        "links": links[:3],
        "context_used": {"role": user.role, "tool_calls": len(tools_used)},
    }
