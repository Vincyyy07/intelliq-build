import pytest
from starlette.websockets import WebSocketDisconnect


def _auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_websocket_auth_ping_and_live_broadcast(client, admin_user):
    # Unauthenticated WS connection is rejected
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/queue"):
            pass

    reg = client.post(
        "/api/auth/register",
        json={
            "name": "WS Customer",
            "email": "ws@example.com",
            "password": "Password123!",
        },
    )
    assert reg.status_code == 201
    cust_tok = reg.json()["access_token"]
    cust_id = reg.json()["user"]["id"]

    admin_tok = client.post(
        "/api/auth/login",
        json={"email": "admin@example.com", "password": "AdminPass123!"},
    ).json()["access_token"]
    counter_id = client.post(
        "/api/counters",
        headers=_auth_header(admin_tok),
        json={"name": "WS Counter", "service_type": "standard"},
    ).json()["id"]

    with client.websocket_connect(f"/ws/queue?token={cust_tok}") as ws:
        hello = ws.receive_json()
        assert hello["type"] == "connected"
        assert hello["user_id"] == cust_id

        ws.send_text("ping")
        pong = ws.receive_json()
        assert pong["type"] == "pong"

        # Creating a token triggers both notification and queue_updated broadcasts
        tok_resp = client.post(
            "/api/queue/tokens",
            headers=_auth_header(cust_tok),
            json={
                "counter_id": counter_id,
                "customer_name": "WS Customer",
                "product_count": 3,
            },
        )
        assert tok_resp.status_code == 201

        events = [ws.receive_json(), ws.receive_json()]
        types = {e["type"] for e in events}
        assert "notification" in types
        assert "queue_updated" in types


def test_persistent_notifications_list_and_mark_read(client, admin_user):
    reg = client.post(
        "/api/auth/register",
        json={
            "name": "Notif Customer",
            "email": "notif@example.com",
            "password": "Password123!",
        },
    )
    cust_tok = reg.json()["access_token"]

    admin_tok = client.post(
        "/api/auth/login",
        json={"email": "admin@example.com", "password": "AdminPass123!"},
    ).json()["access_token"]
    counter_id = client.post(
        "/api/counters",
        headers=_auth_header(admin_tok),
        json={"name": "Notif Counter", "service_type": "express"},
    ).json()["id"]

    client.post(
        "/api/queue/tokens",
        headers=_auth_header(cust_tok),
        json={
            "counter_id": counter_id,
            "customer_name": "Notif Customer",
            "product_count": 2,
        },
    )

    list_resp = client.get(
        "/api/notifications", headers=_auth_header(cust_tok)
    )
    assert list_resp.status_code == 200
    notices = list_resp.json()
    assert len(notices) >= 1
    assert notices[0]["is_read"] is False

    nid = notices[0]["id"]
    mark_one = client.patch(
        f"/api/notifications/{nid}/read", headers=_auth_header(cust_tok)
    )
    assert mark_one.status_code == 200
    assert mark_one.json()["is_read"] is True

    unread = client.get(
        "/api/notifications?unread_only=true", headers=_auth_header(cust_tok)
    )
    assert unread.status_code == 200
    assert all(n["id"] != nid for n in unread.json())

    mark_all = client.patch(
        "/api/notifications/read-all", headers=_auth_header(cust_tok)
    )
    assert mark_all.status_code == 200
