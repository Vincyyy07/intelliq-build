import json
from datetime import datetime, timedelta, timezone

from app.models import ServiceRecord, Token, TokenStatus
from app.services.no_show_engine import process_expired_called_tokens


def _auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _login(client, email: str, password: str) -> str:
    resp = client.post("/api/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    return resp.json()["access_token"]


def _register_customer(client, name: str, email: str) -> tuple[str, str]:
    resp = client.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": "Password123!"},
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    return body["access_token"], body["user"]["id"]


def test_counter_qr_token_staff_lifecycle_and_duplicate_prevention(
    client, admin_user
):
    admin_tok = _login(client, "admin@example.com", "AdminPass123!")

    # Admin creates staff & counter
    staff_resp = client.post(
        "/api/users/staff",
        headers=_auth_header(admin_tok),
        json={
            "name": "Staff Alpha",
            "email": "staff.alpha@example.com",
            "password": "StaffPassword123!",
        },
    )
    assert staff_resp.status_code == 201
    staff_id = staff_resp.json()["id"]
    staff_tok = _login(client, "staff.alpha@example.com", "StaffPassword123!")

    counter_resp = client.post(
        "/api/counters",
        headers=_auth_header(admin_tok),
        json={"name": "Express Checkout 1", "service_type": "express"},
    )
    assert counter_resp.status_code == 201
    counter_id = counter_resp.json()["id"]

    assign_resp = client.post(
        f"/api/counters/{counter_id}/assign",
        headers=_auth_header(admin_tok),
        json={"staff_id": staff_id},
    )
    assert assign_resp.status_code == 200
    assert assign_resp.json()["staff_id"] == staff_id

    # Fetch signed QR and validate it as customer
    c1_tok, _ = _register_customer(client, "Cust One", "cust1@example.com")
    c2_tok, _ = _register_customer(client, "Cust Two", "cust2@example.com")

    qr_resp = client.get(
        f"/api/counters/{counter_id}/qr", headers=_auth_header(c1_tok)
    )
    assert qr_resp.status_code == 200
    qr_payload = qr_resp.json()["qr_payload"]

    # Tampered QR signature rejected
    tampered = json.loads(qr_payload)
    tampered["sig"] = "0000000000000000"
    bad_scan = client.post(
        "/api/queue/scan/validate",
        headers=_auth_header(c1_tok),
        json={"qr_payload": json.dumps(tampered)},
    )
    assert bad_scan.status_code == 403

    # Valid QR scan succeeds
    scan_ok = client.post(
        "/api/queue/scan/validate",
        headers=_auth_header(c1_tok),
        json={"qr_payload": qr_payload},
    )
    assert scan_ok.status_code == 200
    scan_token = scan_ok.json()["scan_token"]

    # Customer 1 generates token
    t1 = client.post(
        "/api/queue/tokens",
        headers=_auth_header(c1_tok),
        json={
            "counter_id": counter_id,
            "customer_name": "Cust One",
            "product_count": 5,
            "scan_token": scan_token,
        },
    )
    assert t1.status_code == 201, t1.text
    t1_data = t1.json()
    assert t1_data["number"] == "C1-001"
    assert t1_data["position"] == 1
    assert t1_data["people_ahead"] == 0

    # Duplicate active token prevented
    dup = client.post(
        "/api/queue/tokens",
        headers=_auth_header(c1_tok),
        json={
            "counter_id": counter_id,
            "customer_name": "Cust One",
            "product_count": 2,
        },
    )
    assert dup.status_code == 409

    # Customer 2 joins behind Customer 1
    t2 = client.post(
        "/api/queue/tokens",
        headers=_auth_header(c2_tok),
        json={
            "counter_id": counter_id,
            "customer_name": "Cust Two",
            "product_count": 3,
        },
    )
    assert t2.status_code == 201
    assert t2.json()["number"] == "C1-002"
    assert t2.json()["position"] == 2
    assert t2.json()["people_ahead"] == 1

    # Customer 2 cannot cancel Customer 1's token
    bad_cancel = client.post(
        f"/api/queue/tokens/{t1_data['id']}/cancel",
        headers=_auth_header(c2_tok),
    )
    assert bad_cancel.status_code == 403

    # Staff calls, starts billing, completes Customer 1
    call_r = client.post(
        f"/api/staff/tokens/{t1_data['id']}/call", headers=_auth_header(staff_tok)
    )
    assert call_r.status_code == 200
    assert call_r.json()["status"] == "CALLED"

    start_r = client.post(
        f"/api/staff/tokens/{t1_data['id']}/start", headers=_auth_header(staff_tok)
    )
    assert start_r.status_code == 200
    assert start_r.json()["status"] == "BILLING"

    done_r = client.post(
        f"/api/staff/tokens/{t1_data['id']}/complete", headers=_auth_header(staff_tok)
    )
    assert done_r.status_code == 200
    assert done_r.json()["status"] == "SERVED"

    # Customer 2 is now position 1
    t2_after = client.get(
        f"/api/queue/tokens/{t2.json()['id']}", headers=_auth_header(c2_tok)
    )
    assert t2_after.status_code == 200
    assert t2_after.json()["position"] == 1
    assert t2_after.json()["people_ahead"] == 0

    # Staff pauses and resumes counter
    pause_r = client.post(
        f"/api/staff/counters/{counter_id}/pause", headers=_auth_header(staff_tok)
    )
    assert pause_r.status_code == 200
    assert pause_r.json()["status"] == "PAUSED"

    resume_r = client.post(
        f"/api/staff/counters/{counter_id}/resume", headers=_auth_header(staff_tok)
    )
    assert resume_r.status_code == 200
    assert resume_r.json()["status"] == "ACTIVE"


def test_automatic_no_show_and_recall(client, db_session, admin_user):
    admin_tok = _login(client, "admin@example.com", "AdminPass123!")
    staff_resp = client.post(
        "/api/users/staff",
        headers=_auth_header(admin_tok),
        json={
            "name": "Staff Beta",
            "email": "staff.beta@example.com",
            "password": "StaffPassword123!",
        },
    )
    staff_id = staff_resp.json()["id"]
    staff_tok = _login(client, "staff.beta@example.com", "StaffPassword123!")

    counter_id = client.post(
        "/api/counters",
        headers=_auth_header(admin_tok),
        json={"name": "Counter Beta", "service_type": "standard"},
    ).json()["id"]
    client.post(
        f"/api/counters/{counter_id}/assign",
        headers=_auth_header(admin_tok),
        json={"staff_id": staff_id},
    )

    cust_tok, _ = _register_customer(client, "NoShow Cust", "noshow@example.com")
    tok_id = client.post(
        "/api/queue/tokens",
        headers=_auth_header(cust_tok),
        json={
            "counter_id": counter_id,
            "customer_name": "NoShow Cust",
            "product_count": 4,
        },
    ).json()["id"]

    # Staff calls token
    called = client.post(
        f"/api/staff/tokens/{tok_id}/call", headers=_auth_header(staff_tok)
    )
    assert called.status_code == 200

    # Simulate grace period expiration in the backend scheduler
    future = datetime.now(timezone.utc) + timedelta(minutes=10)
    count = process_expired_called_tokens(db_session, now=future)
    assert count == 1

    tok_row = db_session.get(Token, tok_id if hasattr(tok_id, "hex") else __import__("uuid").UUID(tok_id))
    assert tok_row.status == TokenStatus.MISSED.value

    rec = db_session.query(ServiceRecord).filter_by(token_id=tok_row.id).first()
    assert rec is not None
    assert rec.outcome == TokenStatus.MISSED.value

    # Staff recalls missed token back to WAITING
    recall = client.post(
        f"/api/staff/tokens/{tok_id}/recall", headers=_auth_header(staff_tok)
    )
    assert recall.status_code == 200
    assert recall.json()["status"] == "WAITING"
