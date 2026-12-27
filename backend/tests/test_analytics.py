def _auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_analytics_forecasts_and_bottleneck_detection(client, admin_user):
    admin_tok = client.post(
        "/api/auth/login",
        json={"email": "admin@example.com", "password": "AdminPass123!"},
    ).json()["access_token"]

    c1 = client.post(
        "/api/counters",
        headers=_auth_header(admin_tok),
        json={"name": "Busy Counter", "service_type": "standard"},
    ).json()["id"]

    # Create 4 customers in queue to trigger EXCESSIVE_QUEUE_LENGTH & UNSTAFFED_ACTIVE_COUNTER
    cust_tokens = []
    for i in range(4):
        reg = client.post(
            "/api/auth/register",
            json={
                "name": f"Queue Cust {i}",
                "email": f"qcust{i}@example.com",
                "password": "Password123!",
            },
        )
        tok = reg.json()["access_token"]
        cust_tokens.append(tok)
        client.post(
            "/api/queue/tokens",
            headers=_auth_header(tok),
            json={
                "counter_id": c1,
                "customer_name": f"Queue Cust {i}",
                "product_count": 6,
            },
        )

    # Customer cannot access analytics
    cust_forbidden = client.get(
        "/api/analytics/overview", headers=_auth_header(cust_tokens[0])
    )
    assert cust_forbidden.status_code == 403

    # Overview returns live metrics
    ov = client.get("/api/analytics/overview", headers=_auth_header(admin_tok))
    assert ov.status_code == 200
    ov_data = ov.json()
    assert ov_data["waiting"] == 4
    assert ov_data["active"] == 1
    assert len(ov_data["hours"]) == 24

    # Forecasts separate historical vs forecast values and blend live arrivals
    fc = client.get("/api/analytics/forecasts", headers=_auth_header(admin_tok))
    assert fc.status_code == 200
    fc_data = fc.json()
    assert len(fc_data["hourly_series"]) == 24
    assert len(fc_data["peak_hours"]) > 0
    assert fc_data["day_name"]
    assert fc_data["live_tokens_used"] == 4
    first_hour = fc_data["hourly_series"][0]
    assert "historical_avg_arrivals" in first_hour
    assert "weekday_avg_arrivals" in first_hour
    assert "live_arrivals" in first_hour
    assert "scheduled_appointments" in first_hour
    assert "forecast_arrivals" in first_hour
    assert sum(h["live_arrivals"] for h in fc_data["hourly_series"]) == 4

    # Target-date query parameter works for weekday-specific forecasting
    fc_sat = client.get(
        "/api/analytics/peak-hours?target_date=2026-12-26",
        headers=_auth_header(admin_tok),
    )
    assert fc_sat.status_code == 200
    assert fc_sat.json()["day_name"] == "Saturday"

    # Bottlenecks detected and resolvable
    bn = client.get("/api/analytics/bottlenecks", headers=_auth_header(admin_tok))
    assert bn.status_code == 200
    alerts = bn.json()
    codes = {a["reason_code"] for a in alerts}
    assert "EXCESSIVE_QUEUE_LENGTH" in codes
    assert "UNSTAFFED_ACTIVE_COUNTER" in codes

    first_id = alerts[0]["id"]
    res = client.post(
        f"/api/analytics/bottlenecks/{first_id}/resolve",
        headers=_auth_header(admin_tok),
    )
    assert res.status_code == 200
    assert res.json()["is_resolved"] is True
