def test_health_endpoint(client):
    resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] in {"ok", "degraded"}


def test_register_login_me_and_logout(client):
    reg = client.post(
        "/api/auth/register",
        json={
            "name": "Alice Customer",
            "email": "alice@example.com",
            "password": "Password123!",
            "phone": "555-0101",
        },
    )
    assert reg.status_code == 201, reg.text
    data = reg.json()
    assert data["user"]["email"] == "alice@example.com"
    assert data["user"]["role"] == "customer"
    assert data["access_token"]

    # Duplicate email rejected
    dup = client.post(
        "/api/auth/register",
        json={
            "name": "Alice Two",
            "email": "ALICE@example.com",
            "password": "Password123!",
        },
    )
    assert dup.status_code == 409

    # Wrong password rejected
    bad_login = client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "WrongPassword"},
    )
    assert bad_login.status_code == 401

    # Valid login
    login = client.post(
        "/api/auth/login",
        json={"email": "alice@example.com", "password": "Password123!"},
    )
    assert login.status_code == 200
    token = login.json()["access_token"]

    # /me with token
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200
    assert me.json()["email"] == "alice@example.com"

    # /me without token
    unauth = client.get("/api/auth/me")
    assert unauth.status_code == 401

    # logout
    out = client.post(
        "/api/auth/logout", headers={"Authorization": f"Bearer {token}"}
    )
    assert out.status_code == 200


def test_rbac_enforcement_for_admin_routes(client, admin_user):
    # Customer cannot list users or create staff
    reg = client.post(
        "/api/auth/register",
        json={
            "name": "Bob Customer",
            "email": "bob@example.com",
            "password": "Password123!",
        },
    )
    cust_token = reg.json()["access_token"]
    r1 = client.get(
        "/api/users", headers={"Authorization": f"Bearer {cust_token}"}
    )
    assert r1.status_code == 403

    r2 = client.post(
        "/api/users/staff",
        headers={"Authorization": f"Bearer {cust_token}"},
        json={
            "name": "Staff One",
            "email": "staff1@example.com",
            "password": "StaffPassword123!",
        },
    )
    assert r2.status_code == 403

    # Admin can create staff and list users
    admin_login = client.post(
        "/api/auth/login",
        json={"email": "admin@example.com", "password": "AdminPass123!"},
    )
    admin_token = admin_login.json()["access_token"]

    created_staff = client.post(
        "/api/users/staff",
        headers={"Authorization": f"Bearer {admin_token}"},
        json={
            "name": "Staff One",
            "email": "staff1@example.com",
            "password": "StaffPassword123!",
            "employee_code": "EMP-01",
        },
    )
    assert created_staff.status_code == 201
    assert created_staff.json()["role"] == "staff"

    listed = client.get(
        "/api/users", headers={"Authorization": f"Bearer {admin_token}"}
    )
    assert listed.status_code == 200
    assert len(listed.json()) == 3
