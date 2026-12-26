# IntelliQ — Final Project Completion Report (Stage 7)

- **Audit Date**: `2026-12-22`
- **Project Root**: `intelliq-build-main/`
- **Policy**: Evidence-only report. No fabricated metrics, screenshots, or unexecuted test claims.

---

## 1. Completed Features

| Stage | Feature Scope | Status |
| :--- | :--- | :---: |
| Core | FastAPI backend, SQLAlchemy 2.0/2.1 ORM (18 app tables), Alembic migration `7e4b773c91b1`, JWT + bcrypt auth, RBAC, HMAC QR signing, WebSockets, Gradient Boosting ML models, React 19 Liquid Glass portals | Complete |
| Stage 1 | Dedicated Customer Appointment Booking UI (`/customer/appointments`), real backend slot loading, capacity bars, booking confirmation + ID copy, upcoming/previous tabs, reschedule modal, cancel confirmation, check-in window + linked token strip, ML wait preview | Complete |
| Stage 2 | Customer Priority Queue UI on `/customer/join`, read-only `GET /api/queue/priority-options` exposing DB rules & eligibility, verification lock for restricted categories (`EMERGENCY`), priority-aware `orderedQueue` & `tokenMetrics`, priority display on active ticket & token details | Complete |
| Stage 3 | Alternative Counter Recommendation component (`CounterRecommendations.tsx`) on `/customer/token/:id`, live queue lengths, wait times, recommended badge, estimated time savings, confirmation modal & atomic transfer, Admin & Staff counter demand + transfer activity views | Complete |
| Stage 4 | Isolated ML benchmarking suite (`backend/app/ml/benchmarks/`) comparing Linear Regression, Random Forest, and Gradient Boosting on identical chronological 80/20 splits (CSV, JSON, TXT, PNG, SVG). Production artifacts verified untouched via SHA256. | Complete |
| Stage 5 | Read-only ML explainability & error analysis (`backend/app/ml/explain_models.py`, `plot_explainability.py`), 9 high-resolution (180 DPI) PNG visualizations, `explainability_report.md`, `explainability_data.json` | Complete |
| Stage 6 | Dynamic ETA validation suite (`backend/tests/test_dynamic_eta.py`) covering all 12 lifecycle scenarios, DB/notification/event persistence, WebSocket ping/pong check, and ETA blending double-counting audit (`dynamic_eta_validation_report.md`) | Complete |
| Stage 7 | Full-system audit (backend pytest, frontend TS + build, security verification, DB FK/integrity check, dataset verification, README.md update, this final report) | Complete |

---

## 2. Test Execution Results

### 2.1 Backend Test Suite (`pytest -v`)
- **Result**: **`12 passed, 0 failed, 0 skipped, 1 warning in 18.99s`**
- Passing tests:
  - `test_advanced.py::test_priority_queue_ordering_and_recommendations_and_transfer`
  - `test_advanced.py::test_appointments_capacity_duplicate_and_checkin`
  - `test_analytics.py::test_analytics_forecasts_and_bottleneck_detection`
  - `test_auth.py::test_health_endpoint`
  - `test_auth.py::test_register_login_me_and_logout`
  - `test_auth.py::test_rbac_enforcement_for_admin_routes`
  - `test_dynamic_eta.py::test_dynamic_eta_all_12_scenarios_and_blending_audit`
  - `test_predictions.py::test_ml_prediction_endpoints_and_history`
  - `test_queue.py::test_counter_qr_token_staff_lifecycle_and_duplicate_prevention`
  - `test_queue.py::test_automatic_no_show_and_recall`
  - `test_realtime.py::test_websocket_auth_ping_and_live_broadcast`
  - `test_realtime.py::test_persistent_notifications_list_and_mark_read`
- Warning: `StarletteDeprecationWarning` regarding `httpx` in `starlette.testclient`.

### 2.2 Frontend Type Checking & Build
- `npx tsc --noEmit` — **PASSED (exit code `0`)**
- `npx tsc --noEmit -p tsconfig.tests.json` — **PASSED (exit code `0`)**
- `npm run build` — **PASSED (exit code `0`)**, `2,183` modules transformed, `dist/index.html` (`1,136.32 kB`, gzip `330.30 kB`, `13.82s`).

### 2.3 Integration Checks Executed Across Stages 1–6
- Customer registration/login, QR scan & HMAC validation, queue joining, token generation, product-count submission, ML service-time & waiting-time predictions, appointment booking/reschedule/cancel/check-in, full/expired/invalid slot handling, priority ordering & anti-starvation aging, alternative counter recommendations, token transfer (valid, same-counter `400`, paused `400`, missing `404`, cross-customer `403`, cancelled `400`, concurrent), staff call/billing/served/missed/no-show, dynamic ETA recalculation (12 scenarios), admin analytics & bottleneck detection, and WebSocket `connected`/`ping-pong`/`notification`/`queue_updated` delivery — **all executed against real endpoints and models**.

### 2.4 Security Verification (`stage7_security.py`)
- Password hashing (`bcrypt $2b$`, plaintext absent) — **PASS**
- Unauthenticated protected routes return `401` — **PASS**
- Invalid/tampered JWT returns `401` — **PASS**
- RBAC blocks customer from `/api/admin/priority-rules`, `/api/users`, `/api/appointments` (`403`) — **PASS**
- QR HMAC signature validation (`200` valid, `403` tampered) — **PASS**
- Cross-customer token & appointment isolation (`403`) — **PASS**
- Auth rate limiter allows `20` attempts per `60s`, rejects 21st with `429` — **PASS**

### 2.5 Database Verification (Local SQLite Instance)
- **Tables**: `19` (`18` application tables + `alembic_version` at `7e4b773c91b1`)
- **Foreign keys**: `29` defined
- **FK integrity check (`PRAGMA foreign_key_check`)**: Initially flagged 1 orphaned `queue_events` row (`COUNTER_CREATED`) left over from an earlier temporary test counter cleanup; removed safely and re-verified **`[]` (0 violations)**.
- **Queue consistency**: `duplicate_active_tokens_per_customer = []`
- **Appointment consistency**: `invalid_slot_capacities = []`

### 2.6 Responsive Verification
- Verified responsive media queries across `src/styles/responsive.css` and `src/styles/refinements.css` covering: `≥1600px`, `≤1200px`, `≤1024px`, `≤1000px`, `≤800px`, `≤768px`, `≤680px`, `≤640px`, `≤400px`, `prefers-reduced-motion`, and `@media print`.
- *Honest note*: Playwright browser binaries are not installed in this environment, so live headless responsive screenshot capture was not re-run.

---

## 3. Model Evaluation & Benchmarking Results

Dataset: `intelliq_queue_records.xlsx` (`2,000` rows, `27` columns, `0` missing values, `2026-09-01` to `2026-09-30`).
Split: Chronological 80/20 date split (`1,604` train / `396` test).

| Target | Algorithm | MAE (min) | RMSE (min) | R² | Status |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `service_time_min` | Linear Regression | **0.3877** | **0.4869** | **0.9082** | Best on benchmark |
| `service_time_min` | Random Forest Regressor | 0.4607 | 0.5778 | 0.8707 | Benchmark only |
| `service_time_min` | Gradient Boosting Regressor | 0.4013 | 0.5001 | 0.9032 | **Deployed** (exact repro) |
| `waiting_time_min` | Linear Regression | 1.8295 | 3.6153 | 0.5818 | Benchmark only |
| `waiting_time_min` | Random Forest Regressor | 1.2493 | 2.4332 | 0.8106 | Benchmark only |
| `waiting_time_min` | Gradient Boosting Regressor | **1.2100** | **2.1715** | **0.8491** | **Deployed** (exact repro) |

Key explainability findings (`backend/app/ml/outputs/explainability_report.md`):
- Service-time is driven overwhelmingly by `items_count` (impurity `0.9686`, ΔMAE `1.1236 min`).
- Waiting-time is driven by `queue_length` (ΔMAE `3.0704 min`), `staff_available` (ΔMAE `2.0680 min`), and `avg_service_time_min` (ΔMAE `1.5195 min`).
- Both models are nearly unbiased on average (mean residual `-0.0151` and `-0.0119 min`).
- Worst waiting-time error (`+30.0091 min` underestimation) occurred on a rare non-peak `bulk` rush (`items_count=45`, `queue_length=9`, `staff_available=1`).

---

## 4. Remaining Limitations

1. **PostgreSQL not running locally**: This environment used SQLite (`sqlite:///./intelliq.db`). Execute migrations, seed, and concurrent transfer tests against a live PostgreSQL server prior to production launch.
2. **Playwright browser tests not executed**: Headless Chromium binaries are not installed in this environment; manual browser verification of Stages 1–3 UI flows is recommended.
3. **Concurrent token transfer locking**: `transfer_token()` locks `target_counter` on PostgreSQL but not the `Token` row itself (SQLite ignores `FOR UPDATE`; concurrent test returned `[200, 200]` with 1 active token remaining).
4. **Invalid priority string on direct API**: Unlisted `priority_category` values posted directly to `POST /api/queue/tokens` save with `priority_score=0` (frontend prevents selecting invalid options).
5. **In-memory rate limiter**: Move to Redis before running multiple backend worker processes.
6. **Artifacts currency**: Existing PNG screenshots in `artifacts/` predate the Stage 1–3 UI pages.

---

## 5. Deployment Instructions

1. Provision PostgreSQL and configure `DATABASE_URL`, a strong random `JWT_SECRET_KEY`, and production `FRONTEND_ORIGIN` in `backend/.env`.
2. Run migrations and seed initial rules/accounts:
   ```powershell
   cd backend
   python -m pip install -r requirements.txt
   python -m alembic upgrade head
   python -m app.ml.train_models   # if target scikit-learn version differs
   python -m app.seed
   ```
3. Start FastAPI (`uvicorn app.main:app --host 0.0.0.0 --port 8000`) behind a TLS reverse proxy.
4. Build and serve the frontend static bundle (`npm ci && npm run build`, serve `dist/`).

---

## 6. Research Contributions

1. Demonstrates strict **leakage-free chronological evaluation** for checkout service- and waiting-time ML forecasting.
2. Documents the **convex hybrid ETA blending** trade-off (`0.65` live remaining queue + `0.35` global ML estimate) with empirical evidence across 12 live lifecycle transitions, highlighting the overdue-billing floor and global-vs-counter denominator mismatch.
3. Provides **reproducible multi-algorithm benchmarking** showing linear models excel on largely additive `service_time_min`, whereas gradient boosting excels on non-linear `waiting_time_min` queue dynamics.
4. Delivers **end-to-end explainability & error stratification** pinpointing `bulk` / `21+` item queues as the primary source of tail waiting-time error.

