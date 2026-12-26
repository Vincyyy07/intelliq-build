def _auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_ml_prediction_endpoints_and_history(client, admin_user):
    # Register customer
    reg = client.post(
        "/api/auth/register",
        json={
            "name": "ML Tester",
            "email": "mltester@example.com",
            "password": "Password123!",
        },
    )
    assert reg.status_code == 201
    cust_tok = reg.json()["access_token"]

    # Service-time prediction uses trained Gradient Boosting model
    svc_resp = client.post(
        "/api/predictions/service-time",
        headers=_auth_header(cust_tok),
        json={"items_count": 12, "service_type": "standard", "hour": 11},
    )
    assert svc_resp.status_code == 200, svc_resp.text
    svc_data = svc_resp.json()
    assert svc_data["used_ml_model"] is True
    assert svc_data["predicted_minutes"] > 0

    # Waiting-time prediction increases with queue length
    w_short = client.post(
        "/api/predictions/waiting-time",
        headers=_auth_header(cust_tok),
        json={"queue_length": 1, "items_count": 5, "service_type": "express"},
    ).json()
    w_long = client.post(
        "/api/predictions/waiting-time",
        headers=_auth_header(cust_tok),
        json={"queue_length": 10, "items_count": 20, "service_type": "bulk"},
    ).json()
    assert w_short["used_ml_model"] is True
    assert w_long["used_ml_model"] is True
    assert w_long["predicted_minutes"] > w_short["predicted_minutes"]

    # Evaluation report endpoint
    eval_resp = client.get(
        "/api/predictions/evaluation", headers=_auth_header(cust_tok)
    )
    assert eval_resp.status_code == 200
    eval_data = eval_resp.json()
    assert eval_data["service_time_model"]["metrics"]["r2"] > 0.8
    assert eval_data["waiting_time_model"]["metrics"]["r2"] > 0.8

    # Prediction history is restricted to staff/admin
    cust_hist = client.get(
        "/api/predictions/history", headers=_auth_header(cust_tok)
    )
    assert cust_hist.status_code == 403

    admin_tok = client.post(
        "/api/auth/login",
        json={"email": "admin@example.com", "password": "AdminPass123!"},
    ).json()["access_token"]
    admin_hist = client.get(
        "/api/predictions/history", headers=_auth_header(admin_tok)
    )
    assert admin_hist.status_code == 200
    assert len(admin_hist.json()) >= 3
