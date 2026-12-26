
# IntelliQ – An Adaptive AI-Based Queue Prediction and Management System

IntelliQ is a full-stack, real-time queue prediction and checkout management platform combining **React 19 + TypeScript + Vite 7 + Tailwind CSS v4**, **FastAPI + SQLAlchemy 2.0 + Alembic**, **PostgreSQL** (with SQLite local-dev fallback), **WebSockets**, and **Scikit-learn Gradient Boosting Regressors**.

---

## 1. Abstract

Traditional retail and service queues rely on opaque first-in, first-out (FIFO) waiting lines that provide customers with no visibility into expected waiting times and give staff limited tools to balance counter loads proactively. **IntelliQ** presents an adaptive, AI-powered queue prediction and management system that coordinates **Customers**, **Counter Staff**, and **Administrators** in real time. Using HMAC-signed QR check-ins, appointment scheduling, priority queuing with anti-starvation aging, alternative counter recommendations, atomic token transfers, and leak-free **Gradient Boosting Regressor** models blended with live remaining-service tracking, IntelliQ reduces uncertainty and supports operational decision-making. On a chronological 80/20 held-out test split of `intelliq_queue_records.xlsx` (`396` records), the deployed models achieve **MAE = `0.4013 min` / RMSE = `0.5001 min` / R² = `0.9032`** for service-time prediction and **MAE = `1.2100 min` / RMSE = `2.1715 min` / R² = `0.8491`** for waiting-time prediction.

---

## 2. Problem Statement

Conventional checkout queues suffer from four interconnected operational challenges:
1. **Unpredictable waiting times**: Customers cannot estimate how long they will wait, increasing perceived friction and abandonment.
2. **Inefficient queue balancing**: Customers queue unevenly at busy counters even when neighboring counters have lower load.
3. **Rigid scheduling & fairness issues**: Pure FIFO ordering cannot accommodate vulnerable/authorized priority categories, while naive static priority can starve regular customers.
4. **Delayed staff/admin visibility**: Without real-time synchronization and bottleneck indicators, operational interventions happen reactively after congestion has formed.

---

## 3. Objectives

- Deliver synchronized **Customer**, **Staff**, and **Admin** portals backed by JWT authentication and role-based access control (RBAC).
- Eliminate manual arrival entry via **HMAC-signed counter QR validation** and **appointment slot booking/check-in**.
- Predict both **service duration** and **waiting time** using reproducible, leakage-free machine learning pipelines trained on chronological splits.
- Support **priority-based scheduling with anti-starvation aging** (`+5` points per `10 min` waited).
- Provide **alternative counter recommendations** and **atomic token transfers** with live WebSocket updates.
- Dynamically recalculate ETAs as tokens enter billing, run overdue, complete, miss, pause, resume, age, or transfer.
- Benchmark candidate regression algorithms and produce transparent explainability artifacts.

---

## 4. Literature Review & Research Contribution

Prior queue management studies commonly separate theoretical queueing models (e.g., M/M/c approximations) from static machine learning regressors trained on shuffled splits—risking temporal data leakage and ignoring real-time operational state such as overdue billing or priority aging.

**IntelliQ's contributions**:
1. **Leakage-free chronological ML evaluation**: Trains and evaluates strictly on future unseen dates (`2026-09-01..24` → `2026-09-25..30`) with preprocessing (`SimpleImputer`, `OneHotEncoder`) encapsulated inside each scikit-learn `Pipeline`.
2. **Hybrid dynamic ETA blending**: Combines counter-specific remaining service duration (`0.65`) with a global Gradient Boosting waiting-time prediction (`0.35`), verified mathematically across 12 live lifecycle scenarios.
3. **Fairness-aware priority scheduling**: Integrates server-enforced, verification-gated priority categories with anti-starvation aging to prevent indefinite deferral of regular customers.
4. **Auditable multi-algorithm benchmarking & explainability**: Demonstrates empirically that **Linear Regression** slightly outperforms tree ensembles on largely linear `service_time_min`, while **Gradient Boosting** dominates non-linear `waiting_time_min` queue interactions, and documents residual concentration on large `bulk` baskets.

---

## 5. System Architecture

```mermaid
flowchart LR
    C[Customer / Staff / Admin Browser] -->|HTTPS REST + JWT| API[FastAPI Backend]
    C <-->|WebSocket /ws/queue| WS[WS Connection Manager]
    API --> SVC[Queue, Auth, Appointment, Priority, Allocation, Bottleneck & Forecast Services]
    SVC --> ML[Gradient Boosting Models .joblib]
    SVC --> DB[(PostgreSQL / SQLite dev)]
    BG[Asyncio No-Show Monitor] --> DB
    BG --> WS
    SVC --> WS
```

---

## 6. Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, TypeScript 5.9, Vite 7, Tailwind CSS v4, React Router v7, Recharts, React Hook Form, Zod, `qr-scanner`, `qrcode.react` |
| **Backend** | Python 3.13 / 3.12+, FastAPI, Pydantic v2, SQLAlchemy 2.0/2.1, Alembic |
| **Database** | PostgreSQL (production target, `psycopg` v3); SQLite supported for local development/testing |
| **Machine Learning** | Pandas, NumPy, Scikit-learn (`GradientBoostingRegressor`, `RandomForestRegressor`, `LinearRegression`), Joblib, OpenPyXL, Matplotlib |
| **Auth & Security** | JWT (`PyJWT`), bcrypt (`passlib` + `bcrypt==4.2.1`), RBAC, HMAC-SHA256 signed QR payloads, sliding-window rate limiting, audit logs |
| **Real-Time** | FastAPI WebSockets (`WS /ws/queue?token=<jwt>`) with reconnect & 15 s polling fallback |
| **Testing** | Pytest, FastAPI `TestClient`, TypeScript (`tsc --noEmit`), Vite build |

---

## 7. Dataset Description (`intelliq_queue_records.xlsx`)

Verified directly from the workbook (header at row 3, loaded via `skiprows=2`):
- **Records**: `2,000` rows, `27` columns, **`0` missing values**
- **Date range**: `2026-09-01` to `2026-09-30`
- **Service type distribution**: `standard` (`1,152`), `express` (`646`), `bulk` (`202`)
- **Columns (`27`)**: `record_id`, `date`, `arrival_time`, `start_time`, `finish_time`, `queue_length`, `avg_service_time_min`, `counters_open`, `staff_available`, `items_count`, `service_type`, `hour`, `day_of_week`, `is_peak_hour`, `service_time_min`, `waiting_time_min`, `people_ahead`, `queue_position`, `counter_id`, `arrival_minute_of_day`, `is_weekend`, `effective_counters`, `staff_to_counter_ratio`, `queue_workload_min`, `estimated_wait_load_min`, `queue_pressure`, `items_per_effective_counter`

---

## 8. Data Preprocessing & Leakage Prevention

- Loaded with `pd.read_excel(..., skiprows=2)` and sorted chronologically by `["date", "arrival_minute_of_day"]`.
- **Target-specific feature selection** excludes post-arrival/derived leakage columns (`finish_time`, `start_time`, `queue_workload_min`, `estimated_wait_load_min`, etc.):
  - **Service-Time Features (6)**: `items_count`, `hour`, `day_of_week`, `is_peak_hour`, `is_weekend`, `service_type` → target `service_time_min`
  - **Waiting-Time Features (10)**: `queue_length`, `items_count`, `avg_service_time_min`, `counters_open`, `staff_available`, `hour`, `is_peak_hour`, `day_of_week`, `is_weekend`, `service_type` → target `waiting_time_min`
- Fresh `ColumnTransformer` (`SimpleImputer(strategy="median")` for numeric features; `SimpleImputer(strategy="most_frequent")` + `OneHotEncoder(handle_unknown="ignore")` for `service_type`) fitted **exclusively on training data** inside each model `Pipeline`.

---

## 9. ML Algorithms & Hyperparameters

Deployed production models (`backend/app/ml/train_models.py`, `random_state=42`):
- **Service-Time Model (`service_time_model.joblib`)**: `GradientBoostingRegressor(n_estimators=150, learning_rate=0.05, max_depth=3, random_state=42)`
- **Waiting-Time Model (`waiting_time_model.joblib`)**: `GradientBoostingRegressor(n_estimators=150, learning_rate=0.05, max_depth=3, random_state=42)`

Benchmark comparators (`backend/app/ml/benchmarks/benchmark_models.py`, isolated from production):
- `LinearRegression(fit_intercept=True, positive=False)`
- `RandomForestRegressor(n_estimators=150, max_depth=None, max_features=1.0, random_state=42)`

---

## 10. Chronological Train/Test Methodology

- **No random shuffling** — date-level chronological 80/20 split with assertion `train_dates.isdisjoint(test_dates)`:
  - **Train set**: `2026-09-01` to `2026-09-24` (`1,604` rows, 80%)
  - **Test set**: `2026-09-25` to `2026-09-30` (`396` rows, 20% — `198` non-peak, `198` peak; `225` standard, `135` express, `36` bulk)
- Environment used for benchmark & explainability verification: Python `3.13.5`, `scikit-learn 1.10.0`, `pandas 3.1.2`, `numpy 2.5.5`.

---

## 11. Benchmark Results (`backend/app/ml/benchmarks/`)

### Service-Time Prediction (`service_time_min`)
| Algorithm | MAE (min) | RMSE (min) | R² | Fit (ms) | Predict (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Linear Regression** | **0.3877** | **0.4869** | **0.9082** | 23.14 | 3.60 |
| Random Forest Regressor | 0.4607 | 0.5778 | 0.8707 | 384.79 | 24.99 |
| Gradient Boosting Regressor *(deployed)* | 0.4013 | 0.5001 | 0.9032 | 152.62 | 4.01 |

### Waiting-Time Prediction (`waiting_time_min`)
| Algorithm | MAE (min) | RMSE (min) | R² | Fit (ms) | Predict (ms) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Linear Regression | 1.8295 | 3.6153 | 0.5818 | 7.61 | 3.05 |
| Random Forest Regressor | 1.2493 | 2.4332 | 0.8106 | 595.38 | 26.13 |
| **Gradient Boosting Regressor** *(deployed)* | **1.2100** | **2.1715** | **0.8491** | 234.42 | 3.91 |

> Existing `GradientBoostingRegressor` metrics reproduced with **exact `0.0000` delta** on both targets. `GradientBoostingRegressor` remains deployed for both targets pending any separate approval to switch `service_time_min`.

---

## 12. Feature Importance & Explainability (`backend/app/ml/outputs/`)

Computed read-only on the held-out test set (`permutation_importance`, `scoring="neg_mean_absolute_error"`, `n_repeats=30`, `random_state=42`):
- **Service-Time Model**: Dominated by `items_count` (impurity `0.9686`, permutation ΔMAE `1.1236 min`), followed by `service_type` (impurity `0.0259`, permutation ΔMAE `0.0486 min`). Calendar/hour features each contribute `< 0.002 min`.
- **Waiting-Time Model**: Driven by `queue_length` (permutation ΔMAE `3.0704 min`, impurity `0.3328`), `staff_available` (permutation ΔMAE `2.0680 min`, impurity `0.3408`), and `avg_service_time_min` (permutation ΔMAE `1.5195 min`, impurity `0.2791`).

---

## 13. Evaluation Metrics & Error Analysis

| Model | MAE (min) | RMSE (min) | R² | Mean Residual (min) | Median Residual (min) | Max Abs Error (min) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Service-Time GBR** | `0.4013` | `0.5001` | `0.9032` | `-0.0151` | `-0.0088` | `1.3381` |
| **Waiting-Time GBR** | `1.2100` | `2.1715` | `0.8491` | `-0.0119` | `-0.1793` | `30.0091` |

- **Bias (`residual = actual − predicted`)**: Both models are nearly unbiased on average (Service-Time `52.0%` slightly overestimated; Waiting-Time `56.1%` slightly overestimated).
- **Error by Product-Count Range**: Service-time MAE stays flat (`0.3877–0.4145 min`). Waiting-time error increases sharply for large baskets (`21+ items`, `n=56`: `MAE 2.3658 min`, `RMSE 4.7188 min` vs `1–5 items`, `n=103`: `MAE 0.8967 min`, `RMSE 1.1770 min`) and `bulk` orders (`MAE 2.6286 min`, `RMSE 5.5643 min`).
- **Peak vs. Non-Peak (`n=198` each)**: MAE is slightly higher during peak hours for both models (Service-Time `0.4073` vs `0.3952 min`; Waiting-Time `1.2346` vs `1.1853 min`). Waiting-time RMSE is higher in non-peak (`2.5318` vs `1.7381 min`) due to a single non-peak bulk rush outlier (`actual=76.03 min`, `pred=46.0209 min`, `items_count=45`, `queue_length=9`, `staff_available=1`).

Generated visualizations (180 DPI PNGs):
- `backend/app/ml/benchmarks/benchmark_comparison.png`
- `backend/app/ml/outputs/01_service_time_feature_importance.png` through `09_error_peak_vs_non_peak.png`
- Reports: [explainability_report.md](backend/app/ml/outputs/explainability_report.md), [dynamic_eta_validation_report.md](backend/app/ml/outputs/dynamic_eta_validation_report.md), [benchmark_summary.txt](backend/app/ml/benchmarks/benchmark_summary.txt)

---

## 14. Dynamic ETA Calculation (`prediction_engine.py`)

For an `ACTIVE` counter with `ahead_tokens`:
1. Computes `remaining_ahead_min` by summing `max(0.5, predicted_service_min)` for waiting/called tokens ahead and `max(0.0, predicted_service_min - elapsed_min)` for any token in `BILLING`.
2. Queries live store context (`avg_service_time_min`, `counters_open`, `staff_available`) and evaluates the Gradient Boosting waiting-time model (`ml_wait`).
3. Blends as a convex combination:
   ```python
   blended = 0.65 * remaining_ahead_min + 0.35 * ml_wait
   return max(1, int(math.ceil(blended)))
   ```
   *(Returns `0` when no tokens are ahead, and `None` when the counter is `PAUSED`.)*

**Verified Blending Audit (`test_dynamic_eta.py`)**: No additive double-counting (`0.65 + 0.35 = 1.0`). Both terms overlap conceptually on queue size and service duration. When a billing token runs overdue, `remaining_ahead_min` clamps to `0.0` while `ml_wait` does not subtract elapsed time, leaving a `>= 1 min` floor.

---

## 15. Queue Management Algorithms (`queue_engine.py`)

- **Priority Scheduling with Anti-Starvation Aging**: Active tokens are ordered by `(status_rank, -(priority_score + aging_bonus), sequence)` where `status_rank` places `BILLING` (`0`), `CALLED` (`1`), and `WAITING` (`2`). For `WAITING` tokens, `aging_bonus = int(waited_min // 10) * 5`.
- **Verification-Gated Priority Rules**: `REGULAR` (`0`), `SENIOR` (`20`), `DIFFERENTLY_ABLED` (`25`), and `EMERGENCY` (`50`, `requires_verification=True`). Only `ADMIN` can authorize restricted categories via `PATCH /api/users/{id}`.
- **Alternative Counter Recommendations**: Ranks active counters matching the token's `service_type` (or `standard`), excluding the current counter, sorted by `(estimated_wait_min, 0 if has_staff else 1, queue_length)`.
- **Atomic Token Transfer**: Moves a `WAITING` token to an `ACTIVE` counter, assigns a new sequential token number (`C{target}-{seq:03d}`), recalculates ETA, logs `TOKEN_TRANSFERRED` + audit record, and broadcasts WebSocket updates.
- **No-Show Expiry**: Background asyncio monitor (`no_show_monitor_loop`) automatically expires `CALLED` tokens past `NO_SHOW_GRACE_SECONDS`.

---

## 16. Database Design

Normalized schema managed via Alembic (`backend/migrations/`, revision `7e4b773c91b1`) — **18 application tables** + `alembic_version` (**19 total**, **29 foreign keys**):

1. `users` · 2. `customer_profiles` · 3. `staff_profiles` · 4. `counters` · 5. `staff_assignments` · 6. `priority_rules` · 7. `tokens` · 8. `queue_events` · 9. `service_records` · 10. `virtual_queue_entries` · 11. `appointment_slots` · 12. `appointments` · 13. `notifications` · 14. `prediction_logs` · 15. `counter_snapshots` · 16. `forecast_results` · 17. `bottleneck_alerts` · 18. `audit_logs`

---

## 17. API Documentation

Interactive Swagger UI is served at `http://localhost:8000/docs`.

- **Health**: `GET /api/health`
- **Auth & Users**: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`, `GET /api/users`, `POST /api/users/staff`, `PATCH /api/users/me`, `PATCH /api/users/{id}`
- **Counters**: `GET /api/counters`, `POST /api/counters`, `PUT /api/counters/{id}`, `DELETE /api/counters/{id}`, `POST /api/counters/{id}/assign`, `GET /api/counters/{id}/qr`
- **Queue & Priority**: `GET /api/queue/priority-options`, `POST /api/queue/scan/validate`, `POST /api/queue/tokens`, `GET /api/queue/my-tokens`, `GET /api/queue/tokens/{id}`, `GET /api/queue/counters/{id}/status`, `POST /api/queue/tokens/{id}/cancel`, `POST /api/queue/tokens/{id}/transfer`, `GET /api/queue/recommendations`, `GET /api/queue/workspace`
- **Staff**: `POST /api/staff/tokens/{id}/call`, `start`, `complete`, `miss`, `recall`; `POST /api/staff/counters/{id}/pause`, `resume`
- **Appointments**: `GET/POST /api/appointments/slots`, `POST /api/appointments`, `GET /api/appointments/my-appointments`, `GET /api/appointments`, `PATCH/DELETE /api/appointments/{id}`, `POST /api/appointments/{id}/check-in`
- **Predictions**: `POST /api/predictions/service-time`, `POST /api/predictions/waiting-time`, `GET /api/predictions/history`, `GET /api/predictions/evaluation`
- **Notifications**: `GET /api/notifications`, `PATCH /api/notifications/{id}/read`, `PATCH /api/notifications/read-all`
- **Analytics & Admin**: `GET /api/analytics/overview`, `queue`, `peak-hours`, `forecasts`, `bottlenecks`, `POST /api/analytics/bottlenecks/{id}/resolve`, `GET /api/admin/allocation-recommendations`, `GET/POST/PUT /api/admin/priority-rules`
- **WebSocket**: `WS /ws/queue?token=<jwt>`

---

## 18. Experimental Results Summary

- **Backend Automated Tests (`pytest -v`)**: **`12 passed, 0 failed, 0 skipped, 1 warning in 18.99s`** (includes all 12 dynamic ETA lifecycle scenarios in `tests/test_dynamic_eta.py`).
- **Frontend Verification**: `npx tsc --noEmit`, `npx tsc --noEmit -p tsconfig.tests.json`, and `npm run build` all exited `0` (`dist/index.html`, `2,183` modules, `1,136.32 kB` / gzip `330.30 kB`).
- **Security Checks**: Verified bcrypt hashing (`$2b$`), `401` on missing/invalid JWT, `403` RBAC on admin/staff routes, HMAC QR signature verification (`200` valid / `403` tampered), cross-customer token & appointment isolation (`403`), and auth rate limiting (`20` allowed / `21st → 429`).

---

## 19. Screenshots & Visual Artifacts

Existing verified UI screenshots stored in `artifacts/`:
- `artifacts/login.png` — Authentication & role login
- `artifacts/dashboard-desktop.png` — Customer dashboard (desktop)
- `artifacts/dashboard-mobile.png` — Customer dashboard (mobile)
- `artifacts/staff-dashboard.png` — Staff queue controls
- `artifacts/analytics.png` — Admin analytics charts
- `artifacts/counter-01-print.png` — Printable counter QR placard

Generated ML & verification charts:
- `backend/app/ml/benchmarks/benchmark_comparison.png`
- `backend/app/ml/outputs/01_service_time_feature_importance.png` – `09_error_peak_vs_non_peak.png`

*(Note: Screenshots in `artifacts/` predate Stages 1–3 UI additions; Playwright browser binaries were not installed in this environment to capture new browser screenshots automatically.)*

---

## 20. Setup & Deployment

### Environment Variables
- **Backend** (`backend/.env` from `backend/.env.example`): `DATABASE_URL`, `JWT_SECRET_KEY`, `JWT_ALGORITHM`, `ACCESS_TOKEN_EXPIRE_MINUTES`, `FRONTEND_ORIGIN`, `MODEL_SERVICE_TIME_PATH`, `MODEL_WAITING_TIME_PATH`, `NO_SHOW_GRACE_SECONDS`, `ENVIRONMENT`.
- **Frontend** (`.env` from `.env.example`): `VITE_API_BASE_URL=http://localhost:8000`.

### Run Locally
```powershell
# Backend
cd backend
python -m pip install -r requirements.txt
python -m alembic upgrade head
python -m app.ml.train_models   # optional: regenerates .joblib for local scikit-learn version
python -m app.seed
python -m uvicorn app.main:app --reload --port 8000

# Frontend (new terminal, project root)
npm install
npm run dev
```

---

## 21. Limitations & Future Enhancements

- **PostgreSQL Runtime Verification**: Local verification in this environment ran against SQLite (`sqlite:///./intelliq.db`) because PostgreSQL was not installed/listening on `localhost:5432`. Run `alembic upgrade head`, `app.seed`, and concurrent transfer tests against a live PostgreSQL instance before production deployment.
- **Concurrent Token Transfer Row Locking**: `transfer_token()` currently locks `target_counter` on PostgreSQL but does not apply `with_for_update()` to the `Token` row itself; SQLite does not enforce row locks (`[200, 200]` observed on simultaneous requests, though only 1 active token remained).
- **Unknown Priority String Validation**: Direct API calls with an unlisted `priority_category` currently persist with `priority_score=0` (frontend UI strictly restricts choices to active database rules from `GET /api/queue/priority-options`).
- **Rate Limiter Storage**: Sliding-window auth limiter is in-memory per process; move to Redis for multi-instance horizontal scaling.
- **Browser Push & OAuth**: Background Web Push (VAPID) and live Google OAuth remain future enhancements.
- **ML Tail Outliers**: Waiting-time RMSE is dominated by rare large `bulk` rush outliers; quantile/Huber loss or per-counter workload features are promising future model improvements.
