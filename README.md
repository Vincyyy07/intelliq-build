# IntelliQ – An Adaptive AI-Based Queue Prediction and Management System

IntelliQ is a full-stack, real-time queue prediction and checkout management platform built with **React + TypeScript + Vite + Tailwind CSS**, **FastAPI + SQLAlchemy + Alembic**, **PostgreSQL**, **WebSockets**, and **Scikit-learn Gradient Boosting Regressors**.

---

## 1. Project Overview

IntelliQ coordinates **Customers**, **Counter Staff**, and **Administrators** across a synchronized workspace:
- Customers scan signed counter QR codes (or join remotely via virtual queue/appointments), receive atomic queue tokens, and track live queue positions and AI-predicted waiting times.
- Staff manage assigned counters, call next customers, start billing, mark service completion or no-shows, recall missed tokens, and pause/resume counters.
- Administrators monitor live operations, manage counters/staff/priority rules, inspect peak-hour forecasts, review automatic bottleneck alerts, and act on smart staff/counter allocation recommendations.

---

## 2. Implemented Features

- **Customer Portal**: Registration & JWT login, signed QR scan validation, atomic token generation, live queue position & people-ahead tracking, AI service/waiting-time predictions, real-time WebSocket updates, persistent notifications, token cancellation & safe counter transfers, virtual queue & appointment booking/check-in, and alternative counter recommendations.
- **Staff Portal**: Role-protected counter queue view, call next, start billing, complete service, mark missed/no-show, recall missed tokens, pause/resume counter, and automatic background no-show expiry after configurable grace window.
- **Admin Portal**: Counter CRUD, staff directory & counter assignment, configurable priority rules with anti-starvation aging, live queue monitor, analytics overview & charts, peak-hour demand forecasting, automatic bottleneck detection & resolution, and smart staff/counter allocation recommendations.

---

## 3. Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 7, Tailwind CSS v4, React Router v7, Recharts, React Hook Form, Zod, `qr-scanner`, `qrcode.react` |
| **Backend** | Python 3.12, FastAPI, Pydantic v2, SQLAlchemy 2.0, Alembic |
| **Database** | PostgreSQL 18 (`psycopg` v3) |
| **Machine Learning** | Pandas, NumPy, Scikit-learn (`GradientBoostingRegressor`), Joblib, OpenPyXL |
| **Auth & Security** | JWT (`PyJWT`), bcrypt password hashing (`passlib`), RBAC, HMAC-signed QR payloads, rate-limited auth endpoints, audit logging |
| **Real-Time** | FastAPI WebSockets (`WS /ws/queue`) with automatic reconnect & polling fallback |
| **Testing** | Pytest, FastAPI `TestClient`, Playwright, TypeScript (`tsc --noEmit`) |

---

## 4. System Architecture

```mermaid
flowchart LR
    C[Customer / Staff / Admin Browser] -->|HTTPS REST + JWT| API[FastAPI Backend]
    C <-->|WebSocket /ws/queue| WS[WS Connection Manager]
    API --> SVC[Queue, Auth, Appointment, Allocation, Bottleneck & Forecast Services]
    SVC --> ML[Gradient Boosting Models .joblib]
    SVC --> DB[(PostgreSQL 18)]
    BG[Asyncio No-Show Monitor] --> DB
    BG --> WS
    SVC --> WS
```

---

## 5. Database Design

Normalized PostgreSQL schema (18 tables) managed via Alembic (`backend/migrations/`):

1. `users` – UUID primary key, name, unique email, bcrypt `password_hash`, `role` (`customer`/`staff`/`admin`), `is_active`
2. `customer_profiles` – phone, `default_priority_category`, `total_visits`
3. `staff_profiles` – `employee_code`, `is_available`, `skill_tags`
4. `counters` – unique `number`, unique `name`, `service_type`, `status` (`ACTIVE`/`PAUSED`/`OFFLINE`), `staff_id`, atomic `next_sequence`, `qr_secret_version`
5. `staff_assignments` – historical and active staff-to-counter assignments
6. `priority_rules` – configurable `code`, `weight`, `aging_minutes`, `aging_boost`, `requires_verification`
7. `tokens` – atomic `number` (`C1-001`), `sequence`, `status` (`WAITING`/`CALLED`/`BILLING`/`SERVED`/`MISSED`/`CANCELLED`), priority score, timestamps, `predicted_service_min`, `entry_wait_min`
8. `queue_events` – immutable queue lifecycle event log
9. `service_records` – completed/missed visit metrics (`actual_wait_min`, `actual_service_min`, `outcome`)
10. `virtual_queue_entries` – virtual queue tracking linked to `tokens`
11. `appointment_slots` – time windows with `capacity` and `booked_count`
12. `appointments` – customer bookings (`BOOKED`/`CHECKED_IN`/`CANCELLED`/`EXPIRED`/`COMPLETED`)
13. `notifications` – persistent user notifications (`is_read`, `kind`, `token_id`)
14. `prediction_logs` – ML inference audit trail (`model_type`, `features_json`, `predicted_value_min`)
15. `counter_snapshots` – periodic counter queue & utilization snapshots
16. `forecast_results` – persisted hourly demand forecasts & recommended counter counts
17. `bottleneck_alerts` – detected bottlenecks (`severity`, `reason_code`, `recommendation`, `is_resolved`)
18. `audit_logs` – security and operational audit trail

---

## 6. Machine Learning Methodology & Dataset

### Dataset (`intelliq_queue_records.xlsx`)
- **2,000 records** (header at row 3, loaded with `skiprows=2`), **27 columns**, **0 missing values**, spanning **2026-09-01 to 2026-09-30**.
- Service types: `standard` (1,152), `express` (646), `bulk` (202).
- Chronological split: **80% train** (`2026-09-01` to `2026-09-24`, 1,604 rows) and **20% test** (`2026-09-25` to `2026-09-30`, 396 rows).

### Leakage-Free Models (`GradientBoostingRegressor`)
1. **Service-Time Model (`service_time_model.joblib`)**:
   - Features: `items_count`, `hour`, `day_of_week`, `is_peak_hour`, `is_weekend`, `service_type`
   - Target: `service_time_min`
2. **Waiting-Time Model (`waiting_time_model.joblib`)**:
   - Features: `queue_length`, `items_count`, `avg_service_time_min`, `counters_open`, `staff_available`, `hour`, `is_peak_hour`, `day_of_week`, `is_weekend`, `service_type`
   - Target: `waiting_time_min`

### Held-Out Chronological Test Metrics (`evaluation_report.json`)

| Model | MAE (min) | RMSE (min) | $R^2$ |
| :--- | :---: | :---: | :---: |
| **Service-Time Model** | `0.4013` | `0.5001` | `0.9032` |
| **Waiting-Time Model** | `1.2104` | `2.1715` | `0.8491` |

---

## 7. Setup, Migrations & Model Training

### Environment Variables
- Backend: copy `backend/.env.example` to `backend/.env` and set:
  - `DATABASE_URL`
  - `JWT_SECRET_KEY`
  - `ACCESS_TOKEN_EXPIRE_MINUTES`
  - `FRONTEND_ORIGIN`
  - `MODEL_SERVICE_TIME_PATH`
  - `MODEL_WAITING_TIME_PATH`
  - `NO_SHOW_GRACE_SECONDS`
- Frontend: copy `.env.example` to `.env` and set `VITE_API_BASE_URL=http://localhost:8000`.

### Backend Setup
```powershell
cd backend
py -m pip install -r requirements.txt
py -m alembic upgrade head
py -m app.ml.train_models
py -m app.seed
py -m uvicorn app.main:app --reload --port 8000
```

### Frontend Setup
```powershell
npm install
npm run dev
```

---

## 8. API Documentation

Interactive Swagger docs are available at `http://localhost:8000/docs` when the backend is running.

- **Auth & Users**: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`, `GET /api/users`, `POST /api/users/staff`, `PATCH /api/users/me`
- **Counters**: `GET /api/counters`, `POST /api/counters`, `PUT /api/counters/{id}`, `DELETE /api/counters/{id}`, `POST /api/counters/{id}/assign`, `GET /api/counters/{id}/qr`
- **Queue**: `POST /api/queue/scan/validate`, `POST /api/queue/tokens`, `GET /api/queue/my-tokens`, `GET /api/queue/tokens/{id}`, `GET /api/queue/counters/{id}/status`, `POST /api/queue/tokens/{id}/cancel`, `POST /api/queue/tokens/{id}/transfer`, `GET /api/queue/recommendations`, `GET /api/queue/workspace`
- **Staff**: `POST /api/staff/tokens/{id}/call`, `start`, `complete`, `miss`, `recall`; `POST /api/staff/counters/{id}/pause`, `resume`
- **Predictions**: `POST /api/predictions/service-time`, `POST /api/predictions/waiting-time`, `GET /api/predictions/history`, `GET /api/predictions/evaluation`
- **Appointments**: `GET/POST /api/appointments/slots`, `POST /api/appointments`, `GET /api/appointments/my-appointments`, `PATCH/DELETE /api/appointments/{id}`, `POST /api/appointments/{id}/check-in`
- **Notifications**: `GET /api/notifications`, `PATCH /api/notifications/{id}/read`, `PATCH /api/notifications/read-all`
- **Analytics & Admin**: `GET /api/analytics/overview`, `queue`, `peak-hours`, `forecasts`, `bottlenecks`, `POST /api/analytics/bottlenecks/{id}/resolve`, `GET /api/analytics/allocation-recommendations`, `GET/POST/PUT /api/admin/priority-rules`
- **WebSocket**: `WS /ws/queue?token=<jwt>`

---

## 9. Testing

- **Backend**: `cd backend && py -m pytest -v`
- **Frontend TypeScript & Build**: `npx tsc --noEmit && npm run build`

---

## 10. Deployment Notes

- Build frontend static bundle with `npm run build` (`dist/index.html`).
- Run FastAPI behind Gunicorn/Uvicorn workers (`uvicorn app.main:app --host 0.0.0.0 --port 8000`) with a managed PostgreSQL instance and production `JWT_SECRET_KEY` and `FRONTEND_ORIGIN`.
- Run `alembic upgrade head` during release before starting application workers.

---

## 11. Known Limitations & Future Enhancements

- **Browser Push Notifications**: Browser notifications work while the web app is open and notification permission is granted; background push when all browser tabs are closed requires VAPID Web Push subscription infrastructure (future enhancement).
- **Google OAuth**: Standard email/password + JWT authentication is implemented; Google OAuth can be added once OAuth client credentials are configured.
- **Rate Limiter Storage**: Auth rate limiting currently uses an in-memory sliding window per process; for multi-instance horizontal scaling, move the rate-limit store to Redis.
