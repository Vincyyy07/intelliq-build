"""IntelliQ AI Agent service.

Goes beyond read-only Q&A (`ai_assistant.py`) by inspecting live DB state and
ML predictions, building a transparent reasoning/tool trace, and proposing
role-scoped executable actions. State-changing actions execute ONLY after
explicit user confirmation via `execute_agent_action`, reusing the existing
authoritative backend services so all RBAC, ownership, validation, audit logs,
and WebSocket broadcasts stay enforced.
"""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import (
    Appointment,
    AppointmentSlot,
    AppointmentStatus,
    BottleneckAlert,
    Counter,
    CounterStatus,
    Token,
    TokenStatus,
    User,
    UserRole,
)
from app.schemas.appointment import AppointmentCreateRequest
from app.schemas.queue import TokenCreateRequest
from app.services.ai_assistant import (
    _as_utc,
    _build_role_context,
    _call_gemini,
    _extract_item_count,
    _extract_service_type,
    _local_ai_reply,
)
from app.services.appointment_engine import (
    book_appointment,
    cancel_appointment,
    check_in_appointment,
)
from app.services.bottleneck_engine import (
    resolve_bottleneck_alert,
    scan_and_record_bottlenecks,
)
from app.services.counter_service import ACTIVE_TOKEN_STATUSES, set_counter_status
from app.services.queue_engine import (
    generate_token,
    ordered_active_tokens,
    recommend_alternative_counters,
    token_to_response,
    transfer_token,
    transition_token,
)


def _extract_counter_number(text: str) -> int | None:
    match = re.search(r"\bcounter\s*0*(\d{1,2})\b", text, flags=re.IGNORECASE)
    if match:
        return int(match.group(1))
    return None


def _find_best_open_slot(
    db: Session, user_id: uuid.UUID, preferred_service: str | None = None
) -> AppointmentSlot | None:
    now = datetime.now(timezone.utc)
    booked_slot_ids = {
        a.slot_id
        for a in db.scalars(
            select(Appointment).where(
                Appointment.customer_id == user_id,
                Appointment.status.in_(
                    (AppointmentStatus.BOOKED.value, AppointmentStatus.CHECKED_IN.value)
                ),
            )
        ).all()
    }
    slots = db.scalars(
        select(AppointmentSlot).order_by(AppointmentSlot.start_time.asc())
    ).all()
    candidates = [
        s
        for s in slots
        if s.status == "OPEN"
        and s.booked_count < s.capacity
        and _as_utc(s.end_time) > now
        and s.id not in booked_slot_ids
    ]
    if not candidates:
        return None
    if preferred_service:
        matched = [s for s in candidates if s.service_type.lower() == preferred_service]
        if matched:
            return matched[0]
    return candidates[0]


def _make_action(
    action_type: str,
    title: str,
    description: str,
    params: dict[str, Any],
    confirm_label: str = "Approve & execute",
    danger: bool = False,
) -> dict[str, Any]:
    return {
        "id": uuid.uuid4().hex[:12],
        "action_type": action_type,
        "title": title,
        "description": description,
        "params": params,
        "confirm_label": confirm_label,
        "danger": danger,
    }


async def plan_agent_turn(
    db: Session, user: User, message: str
) -> dict[str, Any]:
    cleaned = message.strip()
    low = cleaned.lower()
    now = datetime.now(timezone.utc)

    trace: list[str] = ["Loaded role-scoped live DB state"]
    actions: list[dict[str, Any]] = []
    links: list[dict[str, str]] = []
    reply_override: str | None = None

    items_count = _extract_item_count(cleaned) or 5
    has_explicit_service = any(s in low for s in ("express", "bulk", "standard"))
    svc_type = _extract_service_type(cleaned) if has_explicit_service else None
    counter_num_hint = _extract_counter_number(cleaned)

    # ------------------------------------------------------------------
    # CUSTOMER AGENT INTENTS
    # ------------------------------------------------------------------
    if user.role == UserRole.CUSTOMER.value:
        active_tok = db.scalar(
            select(Token).where(
                Token.customer_id == user.id,
                Token.status.in_(ACTIVE_TOKEN_STATUSES),
            )
        )
        recs = recommend_alternative_counters(
            db,
            items_count=items_count,
            service_type=svc_type,
            exclude_counter_id=active_tok.counter_id if active_tok else None,
        )
        trace.append("Evaluated live counter recommendations via ML ETA")

        # 1. Join fastest queue / generate token
        if any(k in low for k in ("join", "generate token", "get token", "enter queue", "take token")):
            if active_tok is not None:
                tr = token_to_response(db, active_tok)
                wait_txt = (
                    f"{tr.estimated_wait_min} min"
                    if tr.estimated_wait_min is not None
                    else "Paused"
                )
                reply_override = (
                    f"You already have active token **{tr.number}** (`{tr.status}`, "
                    f"position #{tr.position}, est. wait **{wait_txt}**). "
                    "You can transfer it to a faster counter or cancel it first."
                )
                links.append({"label": "View live token", "to": f"/customer/token/{tr.id}"})
                if tr.status == TokenStatus.WAITING.value and recs:
                    best = recs[0]
                    actions.append(
                        _make_action(
                            "transfer_token",
                            f"Transfer {tr.number} to Counter {best.counter_number:02d}",
                            f"Move to {best.counter_name} ({best.queue_length} in queue, est. wait {best.estimated_wait_min} min).",
                            {"token_id": str(tr.id), "target_counter_id": str(best.counter_id)},
                            confirm_label="Transfer token",
                        )
                    )
            else:
                target_rec = None
                if counter_num_hint is not None:
                    c_match = db.scalar(select(Counter).where(Counter.number == counter_num_hint))
                    if c_match and c_match.status == CounterStatus.ACTIVE.value:
                        all_recs = recommend_alternative_counters(db, items_count=items_count)
                        target_rec = next((r for r in all_recs if r.counter_id == c_match.id), None)
                if target_rec is None and recs:
                    target_rec = recs[0]
                if target_rec:
                    trace.append(f"Selected Counter {target_rec.counter_number:02d} ({target_rec.counter_name})")
                    actions.append(
                        _make_action(
                            "join_queue",
                            f"Join Counter {target_rec.counter_number:02d} ({target_rec.counter_name})",
                            f"Create a REGULAR token for {items_count} item(s). Live queue: {target_rec.queue_length}, est. wait: ~{target_rec.estimated_wait_min} min.",
                            {
                                "counter_id": str(target_rec.counter_id),
                                "product_count": items_count,
                                "service_type": target_rec.service_type,
                                "priority_category": "REGULAR",
                            },
                            confirm_label="Generate token",
                        )
                    )
                    reply_override = (
                        f"I found the best active option: **Counter {target_rec.counter_number:02d} ({target_rec.counter_name})** "
                        f"with **{target_rec.queue_length}** in queue and ~**{target_rec.estimated_wait_min} min** wait. "
                        f"Approve below to generate your token for **{items_count} item(s)**."
                    )
                else:
                    reply_override = "No active counters are currently available to join."

        # 2. Transfer token
        elif any(k in low for k in ("transfer", "switch counter", "move token", "change counter")):
            if not active_tok:
                reply_override = "You don't have an active token to transfer right now."
            elif active_tok.status != TokenStatus.WAITING.value:
                reply_override = f"Token **{active_tok.number}** is `{active_tok.status}` and can only be transferred while `WAITING`."
            else:
                target_rec = None
                if counter_num_hint is not None:
                    target_rec = next((r for r in recs if r.counter_number == counter_num_hint), None)
                if target_rec is None and recs:
                    target_rec = recs[0]
                if target_rec:
                    tr = token_to_response(db, active_tok)
                    trace.append(f"Prepared transfer to Counter {target_rec.counter_number:02d}")
                    actions.append(
                        _make_action(
                            "transfer_token",
                            f"Transfer {tr.number} to Counter {target_rec.counter_number:02d}",
                            f"Move from current counter to {target_rec.counter_name} ({target_rec.queue_length} in queue, est. wait ~{target_rec.estimated_wait_min} min).",
                            {"token_id": str(tr.id), "target_counter_id": str(target_rec.counter_id)},
                            confirm_label="Confirm transfer",
                        )
                    )
                    reply_override = (
                        f"Ready to transfer **{tr.number}** to **Counter {target_rec.counter_number:02d} ({target_rec.counter_name})** "
                        f"(est. wait ~**{target_rec.estimated_wait_min} min**). Approve the action card below to proceed."
                    )
                    links.append({"label": "View live token", "to": f"/customer/token/{tr.id}"})
                else:
                    reply_override = "No alternative active counters are available right now."

        # 3. Cancel active token
        elif any(k in low for k in ("cancel token", "cancel my token", "leave queue", "drop token")):
            if not active_tok:
                reply_override = "You don't have an active token to cancel."
            elif active_tok.status not in (TokenStatus.WAITING.value, TokenStatus.CALLED.value):
                reply_override = f"Token **{active_tok.number}** is `{active_tok.status}` and cannot be cancelled."
            else:
                actions.append(
                    _make_action(
                        "cancel_token",
                        f"Cancel token {active_tok.number}",
                        "Release your place in the queue immediately. This cannot be undone.",
                        {"token_id": str(active_tok.id)},
                        confirm_label="Cancel token",
                        danger=True,
                    )
                )
                reply_override = f"I prepared the cancellation for **{active_tok.number}**. Confirm below to release your spot."

        # 4. Book appointment
        elif any(k in low for k in ("book", "reserve", "schedule")):
            slot = _find_best_open_slot(db, user.id, svc_type)
            trace.append("Searched open future appointment slots in DB")
            if slot:
                start_u = _as_utc(slot.start_time)
                end_u = _as_utc(slot.end_time)
                rem = max(0, slot.capacity - slot.booked_count)
                actions.append(
                    _make_action(
                        "book_appointment",
                        f"Book {slot.service_type.title()} appointment",
                        f"{start_u.strftime('%b %d, %H:%M')}–{end_u.strftime('%H:%M UTC')} • {items_count} item(s) • {rem} spot(s) left.",
                        {
                            "slot_id": str(slot.id),
                            "product_count": items_count,
                            "priority_category": "REGULAR",
                        },
                        confirm_label="Book appointment",
                    )
                )
                reply_override = (
                    f"I found the earliest open **{slot.service_type}** slot: "
                    f"`{start_u.strftime('%Y-%m-%d %H:%M UTC')}` ({rem} spot(s) left). "
                    f"Approve below to book it for **{items_count} item(s)**."
                )
                links.append({"label": "All appointments", "to": "/customer/appointments"})
            else:
                reply_override = "There are no open appointment slots available to book right now."

        # 5. Check in appointment
        elif any(k in low for k in ("check in", "check-in", "checkin")):
            appts = db.scalars(
                select(Appointment)
                .where(
                    Appointment.customer_id == user.id,
                    Appointment.status == AppointmentStatus.BOOKED.value,
                )
                .order_by(Appointment.created_at.desc())
            ).all()
            trace.append("Checked appointment check-in windows")
            eligible = None
            for a in appts:
                s = db.get(AppointmentSlot, a.slot_id)
                if s and (_as_utc(s.start_time) - timedelta(minutes=30)) <= now <= _as_utc(s.end_time):
                    eligible = (a, s)
                    break
            if eligible:
                a, s = eligible
                actions.append(
                    _make_action(
                        "check_in_appointment",
                        "Check in to your appointment",
                        f"Convert appointment `{str(a.id)[:8]}…` ({s.service_type}, {a.product_count} items) into a live queue token.",
                        {"appointment_id": str(a.id)},
                        confirm_label="Check in now",
                    )
                )
                reply_override = "Your check-in window is open! Approve below to generate your queue token."
            else:
                reply_override = "No booked appointment is currently inside its check-in window (opens 30 min before start)."
                links.append({"label": "View appointments", "to": "/customer/appointments"})

        # 6. Cancel appointment
        elif any(k in low for k in ("cancel appointment", "cancel booking", "cancel my appointment")):
            appt = db.scalar(
                select(Appointment)
                .where(
                    Appointment.customer_id == user.id,
                    Appointment.status == AppointmentStatus.BOOKED.value,
                )
                .order_by(Appointment.created_at.desc())
            )
            if appt:
                s = db.get(AppointmentSlot, appt.slot_id)
                window_txt = (
                    f"{_as_utc(s.start_time).strftime('%Y-%m-%d %H:%M UTC')}" if s else "upcoming window"
                )
                actions.append(
                    _make_action(
                        "cancel_appointment",
                        "Cancel upcoming appointment",
                        f"Cancel booking `{str(appt.id)[:8]}…` for {window_txt} and release the slot capacity.",
                        {"appointment_id": str(appt.id)},
                        confirm_label="Cancel appointment",
                        danger=True,
                    )
                )
                reply_override = f"I found your upcoming appointment (`{window_txt}`). Confirm below to cancel it."
            else:
                reply_override = "You don't have any upcoming `BOOKED` appointments to cancel."

    # ------------------------------------------------------------------
    # STAFF AGENT INTENTS
    # ------------------------------------------------------------------
    elif user.role == UserRole.STAFF.value:
        my_counter = db.scalar(select(Counter).where(Counter.staff_id == user.id))
        if not my_counter:
            reply_override = "You don't have an assigned counter yet. Ask an admin to assign one."
        else:
            queue = ordered_active_tokens(db, my_counter.id)
            front = queue[0] if queue else None
            trace.append(f"Inspected Counter {my_counter.number:02d} queue ({len(queue)} active)")

            if "pause" in low:
                actions.append(
                    _make_action(
                        "set_counter_status",
                        f"Pause Counter {my_counter.number:02d}",
                        f"Pause {my_counter.name}. Existing customers keep their positions and get notified.",
                        {"counter_id": str(my_counter.id), "status": "PAUSED"},
                        confirm_label="Pause counter",
                        danger=True,
                    )
                )
                reply_override = f"Ready to pause **Counter {my_counter.number:02d} ({my_counter.name})**. Confirm below."
            elif "resume" in low or "reopen" in low:
                actions.append(
                    _make_action(
                        "set_counter_status",
                        f"Resume Counter {my_counter.number:02d}",
                        f"Reopen {my_counter.name} and resume live ETA updates.",
                        {"counter_id": str(my_counter.id), "status": "ACTIVE"},
                        confirm_label="Resume counter",
                    )
                )
                reply_override = f"Ready to resume **Counter {my_counter.number:02d} ({my_counter.name})**. Confirm below."
            elif any(k in low for k in ("call next", "call customer", "next customer")):
                if front and front.status == TokenStatus.WAITING.value:
                    actions.append(
                        _make_action(
                            "token_transition",
                            f"Call {front.number} ({front.customer_name})",
                            f"Notify {front.customer_name} to proceed to Counter {my_counter.number:02d} ({front.product_count} items).",
                            {"token_id": str(front.id), "target_status": "CALLED"},
                            confirm_label="Call customer",
                        )
                    )
                    reply_override = f"Next waiting token is **{front.number}** ({front.customer_name}). Approve below to call them."
                else:
                    reply_override = (
                        f"Front token is `{front.status}` ({front.number}); cannot call another waiting customer yet."
                        if front
                        else "No waiting customers in your queue right now."
                    )
            elif any(k in low for k in ("start billing", "begin billing", "bill")):
                if front and front.status == TokenStatus.CALLED.value:
                    actions.append(
                        _make_action(
                            "token_transition",
                            f"Start billing {front.number}",
                            f"Begin checkout for {front.customer_name} ({front.product_count} items).",
                            {"token_id": str(front.id), "target_status": "BILLING"},
                            confirm_label="Start billing",
                        )
                    )
                    reply_override = f"Ready to start billing **{front.number}** ({front.customer_name})."
                else:
                    reply_override = "No `CALLED` token is at the front of your queue to start billing."
            elif any(k in low for k in ("complete", "served", "finish", "done")):
                if front and front.status == TokenStatus.BILLING.value:
                    actions.append(
                        _make_action(
                            "token_transition",
                            f"Mark {front.number} as served",
                            f"Complete checkout for {front.customer_name} and advance the queue.",
                            {"token_id": str(front.id), "target_status": "SERVED"},
                            confirm_label="Mark served",
                        )
                    )
                    reply_override = f"Ready to complete checkout for **{front.number}** ({front.customer_name})."
                else:
                    reply_override = "No token is currently in `BILLING` at your counter."
            elif any(k in low for k in ("miss", "no-show", "no show")):
                if front and front.status == TokenStatus.CALLED.value:
                    actions.append(
                        _make_action(
                            "token_transition",
                            f"Mark {front.number} as missed",
                            f"Remove {front.customer_name} as a no-show (can still be recalled later).",
                            {"token_id": str(front.id), "target_status": "MISSED"},
                            confirm_label="Mark missed",
                            danger=True,
                        )
                    )
                    reply_override = f"Ready to mark **{front.number}** as `MISSED`."
                else:
                    reply_override = "Only a `CALLED` token at the front can be marked as missed."

    # ------------------------------------------------------------------
    # ADMIN AGENT INTENTS
    # ------------------------------------------------------------------
    elif user.role == UserRole.ADMIN.value:
        if any(k in low for k in ("scan", "detect bottleneck", "check bottleneck")):
            alerts = scan_and_record_bottlenecks(db)
            open_alerts = [a for a in alerts if not a.is_resolved]
            trace.append(f"Executed bottleneck scanner ({len(open_alerts)} open alert(s))")
            if open_alerts:
                top = open_alerts[0]
                reply_override = (
                    f"Bottleneck scan completed: **{len(open_alerts)}** unresolved alert(s).\n"
                    f"- **[{top.severity}]** {top.message} — *{top.recommendation}*"
                )
                actions.append(
                    _make_action(
                        "resolve_bottleneck",
                        f"Resolve alert: {top.reason_code.replace('_', ' ').title()}",
                        top.message,
                        {"alert_id": str(top.id)},
                        confirm_label="Mark resolved",
                    )
                )
            else:
                reply_override = "Bottleneck scan completed: **0** unresolved alerts. All counters look healthy."
            links.append({"label": "Queue monitor", "to": "/admin/monitor"})
        elif any(k in low for k in ("resolve", "clear alert", "dismiss alert")):
            alert = db.scalar(
                select(BottleneckAlert)
                .where(BottleneckAlert.is_resolved.is_(False))
                .order_by(BottleneckAlert.created_at.desc())
            )
            if alert:
                actions.append(
                    _make_action(
                        "resolve_bottleneck",
                        f"Resolve alert: {alert.reason_code.replace('_', ' ').title()}",
                        alert.message,
                        {"alert_id": str(alert.id)},
                        confirm_label="Mark resolved",
                    )
                )
                reply_override = f"Ready to resolve alert **{alert.reason_code}**."
            else:
                reply_override = "There are no unresolved bottleneck alerts."
        elif ("pause" in low or "resume" in low) and counter_num_hint is not None:
            counter = db.scalar(select(Counter).where(Counter.number == counter_num_hint))
            if counter:
                target_status = "PAUSED" if "pause" in low else "ACTIVE"
                actions.append(
                    _make_action(
                        "set_counter_status",
                        f"{'Pause' if target_status == 'PAUSED' else 'Resume'} Counter {counter.number:02d}",
                        f"Set {counter.name} status to {target_status}.",
                        {"counter_id": str(counter.id), "status": target_status},
                        confirm_label=f"Set {target_status}",
                        danger=(target_status == "PAUSED"),
                    )
                )
                reply_override = f"Ready to set **Counter {counter.number:02d} ({counter.name})** to `{target_status}`."
            else:
                reply_override = f"Counter {counter_num_hint:02d} was not found."

    # Fallback to grounded assistant Q&A when no action intent matched
    if reply_override is None:
        ctx, ctx_links = _build_role_context(db, user, cleaned)
        trace.append("Ran grounded live Q&A fallback")
        gemini_reply = await _call_gemini(cleaned, ctx)
        reply_text = gemini_reply or _local_ai_reply(cleaned, ctx)
        provider = "gemini" if gemini_reply else "intelliq-agent-local"
        if not links:
            links = ctx_links
    else:
        reply_text = reply_override
        provider = "intelliq-agent-local"

    return {
        "reply": reply_text,
        "provider": provider,
        "model": "IntelliQ Agent + GradientBoostingRegressor",
        "trace": trace,
        "proposed_actions": actions,
        "links": links[:3],
    }


def execute_agent_action(
    db: Session, user: User, action_type: str, params: dict[str, Any]
) -> dict[str, Any]:
    """Execute a confirmed agent action through authoritative existing services."""

    if action_type == "join_queue":
        if user.role != UserRole.CUSTOMER.value:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only customers can join a queue.",
            )
        tok = generate_token(
            db,
            user,
            TokenCreateRequest(
                counter_id=uuid.UUID(str(params["counter_id"])),
                customer_name=user.name,
                product_count=int(params.get("product_count", 1)),
                service_type=params.get("service_type"),
                priority_category=str(params.get("priority_category", "REGULAR")),
                is_virtual=True,
            ),
        )
        return {
            "ok": True,
            "summary": f"Token **{tok.number}** created! Position #{tok.position}, estimated wait **{tok.estimated_wait_min} min**.",
            "links": [{"label": "View live token", "to": f"/customer/token/{tok.id}"}],
            "data": {"token_id": str(tok.id), "number": tok.number},
        }

    if action_type == "transfer_token":
        tok = transfer_token(
            db,
            user,
            uuid.UUID(str(params["token_id"])),
            uuid.UUID(str(params["target_counter_id"])),
        )
        return {
            "ok": True,
            "summary": f"Transferred to **{tok.number}**! New position #{tok.position}, estimated wait **{tok.estimated_wait_min} min**.",
            "links": [{"label": "View live token", "to": f"/customer/token/{tok.id}"}],
            "data": {"token_id": str(tok.id), "number": tok.number},
        }

    if action_type == "cancel_token":
        tok = transition_token(
            db, user, uuid.UUID(str(params["token_id"])), TokenStatus.CANCELLED
        )
        return {
            "ok": True,
            "summary": f"Token **{tok.number}** cancelled. Your place has been released.",
            "links": [{"label": "Book appointment", "to": "/customer/appointments"}],
            "data": {"token_id": str(tok.id), "status": tok.status},
        }

    if action_type == "book_appointment":
        if user.role != UserRole.CUSTOMER.value:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only customers can book appointments.",
            )
        appt = book_appointment(
            db,
            user,
            AppointmentCreateRequest(
                slot_id=uuid.UUID(str(params["slot_id"])),
                product_count=int(params.get("product_count", 1)),
                priority_category=str(params.get("priority_category", "REGULAR")),
                notes=params.get("notes"),
            ),
        )
        return {
            "ok": True,
            "summary": f"Appointment booked! ID: `{appt.id}` (`{appt.status}`).",
            "links": [{"label": "Manage appointments", "to": "/customer/appointments"}],
            "data": {"appointment_id": str(appt.id), "status": appt.status},
        }

    if action_type == "check_in_appointment":
        if user.role != UserRole.CUSTOMER.value:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only customers can check in to appointments.",
            )
        tok = check_in_appointment(db, user, uuid.UUID(str(params["appointment_id"])))
        return {
            "ok": True,
            "summary": f"Checked in! Generated token **{tok.number}** (position #{tok.position}, est. wait **{tok.estimated_wait_min} min**).",
            "links": [{"label": "View live token", "to": f"/customer/token/{tok.id}"}],
            "data": {"token_id": str(tok.id), "number": tok.number},
        }

    if action_type == "cancel_appointment":
        appt = cancel_appointment(db, user, uuid.UUID(str(params["appointment_id"])))
        return {
            "ok": True,
            "summary": f"Appointment `{str(appt.id)[:8]}…` cancelled and slot capacity released.",
            "links": [{"label": "View appointments", "to": "/customer/appointments"}],
            "data": {"appointment_id": str(appt.id), "status": appt.status},
        }

    if action_type == "token_transition":
        if user.role not in (UserRole.STAFF.value, UserRole.ADMIN.value):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only staff or admins can transition customer tokens.",
            )
        target = TokenStatus(str(params["target_status"]))
        tok = transition_token(db, user, uuid.UUID(str(params["token_id"])), target)
        return {
            "ok": True,
            "summary": f"Token **{tok.number}** updated to `{tok.status}`.",
            "links": [{"label": "Open queue", "to": "/staff/queue" if user.role == "staff" else "/admin/monitor"}],
            "data": {"token_id": str(tok.id), "status": tok.status},
        }

    if action_type == "set_counter_status":
        if user.role not in (UserRole.STAFF.value, UserRole.ADMIN.value):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only staff or admins can change counter status.",
            )
        target_status = CounterStatus(str(params["status"]))
        cnt = set_counter_status(
            db, user, uuid.UUID(str(params["counter_id"])), target_status
        )
        return {
            "ok": True,
            "summary": f"**Counter {cnt.number:02d} ({cnt.name})** is now `{cnt.status}`.",
            "links": [],
            "data": {"counter_id": str(cnt.id), "status": cnt.status},
        }

    if action_type == "resolve_bottleneck":
        if user.role != UserRole.ADMIN.value:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only admins can resolve bottleneck alerts.",
            )
        alert = resolve_bottleneck_alert(db, user, uuid.UUID(str(params["alert_id"])))
        return {
            "ok": True,
            "summary": f"Bottleneck alert `{alert.reason_code}` marked resolved.",
            "links": [{"label": "Analytics", "to": "/admin/analytics"}],
            "data": {"alert_id": str(alert.id), "is_resolved": alert.is_resolved},
        }

    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=f"Unsupported agent action: {action_type}",
    )
