from datetime import datetime, timedelta, timezone


def _auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _register(client, name: str, email: str) -> str:
    r = client.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": "Password123!"},
    )
    assert r.status_code == 201, r.text
    return r.json()["access_token"]


def _admin_token(client) -> str:
    r = client.post(
        "/api/auth/login",
        json={"email": "admin@example.com", "password": "AdminPass123!"},
    )
    assert r.status_code == 200
    return r.json()["access_token"]


def test_priority_queue_ordering_and_recommendations_and_transfer(client, admin_user):
    admin_tok = _admin_token(client)

    # Create priority rule
    rule_r = client.post(
        "/api/admin/priority-rules",
        headers=_auth_header(admin_tok),
        json={
            "code": "SENIOR",
            "name": "Senior Citizen",
            "weight": 20,
            "aging_minutes": 10,
            "aging_boost": 5,
            "requires_verification": False,
        },
    )
    assert rule_r.status_code == 201

    c1 = client.post(
        "/api/counters",
        headers=_auth_header(admin_tok),
        json={"name": "Main Counter 1", "service_type": "standard"},
    ).json()["id"]
    c2 = client.post(
        "/api/counters",
        headers=_auth_header(admin_tok),
        json={"name": "Main Counter 2", "service_type": "standard"},
    ).json()["id"]

    reg_tok = _register(client, "Regular User", "reg@example.com")
    sen_tok = _register(client, "Senior User", "sen@example.com")

    # Regular joins first at c1
    t_reg = client.post(
        "/api/queue/tokens",
        headers=_auth_header(reg_tok),
        json={
            "counter_id": c1,
            "customer_name": "Regular User",
            "product_count": 5,
            "priority_category": "REGULAR",
            "is_virtual": True,
        },
    )
    assert t_reg.status_code == 201
    assert t_reg.json()["is_virtual"] is True

    # Senior joins second at c1 -> should jump ahead of Regular
    t_sen = client.post(
        "/api/queue/tokens",
        headers=_auth_header(sen_tok),
        json={
            "counter_id": c1,
            "customer_name": "Senior User",
            "product_count": 2,
            "priority_category": "SENIOR",
        },
    )
    assert t_sen.status_code == 201
    assert t_sen.json()["position"] == 1

    # Alternative counter recommendation should prefer empty c2 over c1
    recs = client.get(
        "/api/queue/recommendations?items_count=3",
        headers=_auth_header(reg_tok),
    )
    assert recs.status_code == 200
    rec_list = recs.json()
    assert rec_list[0]["counter_id"] == c2
    assert rec_list[0]["is_recommended"] is True

    # Regular transfers safely to c2 without creating duplicate active tokens
    xfer = client.post(
        f"/api/queue/tokens/{t_reg.json()['id']}/transfer",
        headers=_auth_header(reg_tok),
        json={"target_counter_id": c2},
    )
    assert xfer.status_code == 200
    assert xfer.json()["counter_id"] == c2
    assert xfer.json()["number"].startswith("C2-")

    my_toks = client.get(
        "/api/queue/my-tokens", headers=_auth_header(reg_tok)
    ).json()
    assert len(my_toks) == 1

    # Allocation recommendation detects unassigned c1 with active queue
    alloc = client.get(
        "/api/admin/allocation-recommendations", headers=_auth_header(admin_tok)
    )
    assert alloc.status_code == 200
    assert any(a["action"] == "ASSIGN_STAFF" for a in alloc.json())


def test_appointments_capacity_duplicate_and_checkin(client, admin_user):
    admin_tok = _admin_token(client)
    c1 = client.post(
        "/api/counters",
        headers=_auth_header(admin_tok),
        json={"name": "Appt Counter", "service_type": "standard"},
    ).json()["id"]

    now = datetime.now(timezone.utc)
    slot_r = client.post(
        "/api/appointments/slots",
        headers=_auth_header(admin_tok),
        json={
            "counter_id": c1,
            "service_type": "standard",
            "start_time": (now + timedelta(minutes=5)).isoformat(),
            "end_time": (now + timedelta(minutes=35)).isoformat(),
            "capacity": 1,
        },
    )
    assert slot_r.status_code == 201
    slot_id = slot_r.json()["id"]

    u1_tok = _register(client, "Appt One", "appt1@example.com")
    u2_tok = _register(client, "Appt Two", "appt2@example.com")

    # First booking succeeds
    b1 = client.post(
        "/api/appointments",
        headers=_auth_header(u1_tok),
        json={"slot_id": slot_id, "product_count": 4},
    )
    assert b1.status_code == 201
    appt_id = b1.json()["id"]

    # Duplicate booking by same customer rejected
    dup = client.post(
        "/api/appointments",
        headers=_auth_header(u1_tok),
        json={"slot_id": slot_id, "product_count": 2},
    )
    assert dup.status_code == 409

    # Capacity reached -> second customer rejected
    full = client.post(
        "/api/appointments",
        headers=_auth_header(u2_tok),
        json={"slot_id": slot_id, "product_count": 2},
    )
    assert full.status_code == 409

    # Check-in within window creates a queue token
    chk = client.post(
        f"/api/appointments/{appt_id}/check-in",
        headers=_auth_header(u1_tok),
    )
    assert chk.status_code == 200, chk.text
    assert chk.json()["number"].startswith("C1-")


def test_seven_day_slots_and_staff_admin_appointment_management(client, admin_user):
    admin_tok = _admin_token(client)

    c1 = client.post(
        "/api/counters",
        headers=_auth_header(admin_tok),
        json={"name": "Express Appt", "service_type": "express"},
    ).json()["id"]

    # Create a staff member
    staff_res = client.post(
        "/api/users/staff",
        headers=_auth_header(admin_tok),
        json={
            "name": "Staff Appt",
            "email": "staff_appt@example.com",
            "password": "Password123!",
            "employee_code": "STF-APPT-1",
        },
    )
    assert staff_res.status_code == 201, staff_res.text
    staff_tok = client.post(
        "/api/auth/login",
        json={"email": "staff_appt@example.com", "password": "Password123!"},
    ).json()["access_token"]

    cust_tok = _register(client, "Cust Appt", "cust_appt@example.com")

    # Listing slots automatically provisions 7 days of slots (7 * 12 = 84 slots)
    slots_r = client.get(
        "/api/appointments/slots?include_full=true",
        headers=_auth_header(cust_tok),
    )
    assert slots_r.status_code == 200
    slots = slots_r.json()
    assert len(slots) >= 72  # 7 days * 12 hourly slots (84)

    # Pick a future open slot
    now = datetime.now(timezone.utc)
    future_slot = next(
        s
        for s in slots
        if datetime.fromisoformat(s["start_time"].replace("Z", "+00:00")) > now
    )

    # Customer books
    booked = client.post(
        "/api/appointments",
        headers=_auth_header(cust_tok),
        json={"slot_id": future_slot["id"], "product_count": 3},
    )
    assert booked.status_code == 201
    appt_id = booked.json()["id"]
    assert booked.json()["status"] == "BOOKED"

    # Staff lists all appointments (enriched with customer_name)
    all_r = client.get("/api/appointments", headers=_auth_header(staff_tok))
    assert all_r.status_code == 200
    row = next(a for a in all_r.json() if a["id"] == appt_id)
    assert row["customer_name"] == "Cust Appt"

    # Staff accepts appointment -> CONFIRMED
    acc = client.post(
        f"/api/appointments/{appt_id}/accept",
        headers=_auth_header(staff_tok),
    )
    assert acc.status_code == 200, acc.text
    assert acc.json()["status"] == "CONFIRMED"

    # Staff checks in customer -> CHECKED_IN + token created
    chk = client.post(
        f"/api/appointments/{appt_id}/staff-check-in",
        headers=_auth_header(staff_tok),
    )
    assert chk.status_code == 200, chk.text
    assert chk.json()["number"].startswith("C1-")

    # Admin marks completed -> COMPLETED
    comp = client.post(
        f"/api/appointments/{appt_id}/complete",
        headers=_auth_header(admin_tok),
    )
    assert comp.status_code == 200, comp.text
    assert comp.json()["status"] == "COMPLETED"

    # Admin closes and reopens a slot
    close_r = client.patch(
        f"/api/appointments/slots/{future_slot['id']}",
        headers=_auth_header(admin_tok),
        json={"status": "CLOSED"},
    )
    assert close_r.status_code == 200
    assert close_r.json()["status"] == "CLOSED"

    open_r = client.patch(
        f"/api/appointments/slots/{future_slot['id']}",
        headers=_auth_header(admin_tok),
        json={"status": "OPEN"},
    )
    assert open_r.status_code == 200
    assert open_r.json()["status"] == "OPEN"
