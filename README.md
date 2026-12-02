# IntelliQ

**An Adaptive AI-Based Queue Prediction and Management System**

An adaptive queue prediction and management **frontend prototype** for retail checkout. The customer, staff, and administrator portals share one persistent local demo service. No backend, API key, or trained model is needed.

## Start

Node.js 20.19+ or 22.12+ is recommended. Dependencies and the lockfile are included in this project.

```sh
npm ci
npm run dev -- --host 0.0.0.0 --port 5173
```

Open **http://localhost:5173/**. The root opens a customer preview with a seeded token and visit history. **http://localhost:5173/login** opens the login and role shortcuts directly. An explicitly logged-out tab stays logged out.

## Development accounts

| Role     | Email                    | Password   |
| -------- | ------------------------ | ---------- |
| Customer | `customer@intelliq.demo` | `Demo123!` |
| Staff    | `staff@intelliq.demo`    | `Demo123!` |
| Admin    | `admin@intelliq.demo`    | `Demo123!` |

These are public, development-only credentials. Do not enter real credentials. Passwords are never persisted. Tab sessions hold demo user identifiers; remember-me optionally persists only the identifier. These controls are not production authentication. Google sign-in is explicitly simulated and does not contact Google.

## Demonstrate the whole workflow

1. Open the customer dashboard. The sample customer, Alex Morgan, already holds `C1-024` at Express Checkout.
2. Select **Scan Checkout QR**. Use the rear camera, select **Demo QR** and **Scan demo QR**, or use the manual counter selector. The demo QR action actually decodes the generated QR pixels.
3. Review the detected counter, availability, queue size, and recorded arrival time. A scan alone never creates a token. A paused counter cannot accept a new token.
4. Continue to details. To demonstrate a new token, cancel the existing waiting token using the confirmed **Cancel existing token** action. Enter a valid name and positive integer product count, then generate a token.
5. In another tab on the **same origin**, open `/login` and choose **Staff**. Sam Reed is initially assigned to Counter 01. Call the first customer, start billing, and mark them served. Called customers can instead be marked missed.
6. Keep the customer token open. Its position, people ahead, waiting estimate, status, notification count, and progress update when staff acts. New customers always join at the back, even if they scanned earlier.
7. Open `/login` in a third tab and choose **Admin**. Inspect all queues and analytics, add or edit counters, download/print counter QR codes, search customers, and reassign staff.
8. Use the account menu's **Reset demo data** to restore the original workspace after confirmation. Reset invalidates old scan receipts and updates other tabs.

## Routes

| Portal         | Routes                                                                                                                                                         |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication | `/login`, `/unauthorized`                                                                                                                                      |
| Customer       | `/customer/dashboard`, `/customer/scan`, `/customer/join-queue`, `/customer/token/:tokenId`, `/customer/history`, `/customer/notifications`, `/customer/guide` |
| Staff          | `/staff/dashboard`, `/staff/queue`, `/staff/token/:tokenId`                                                                                                    |
| Admin          | `/admin/dashboard`, `/admin/counters`, `/admin/customers`, `/admin/staff`, `/admin/monitor`, `/admin/analytics`, `/admin/token/:tokenId`                       |

Role guards protect each portal. Customer token views check ownership, and staff token views check the counter assignment. Invalid routes and unavailable tokens have recovery actions.

## Architecture

- `src/App.tsx`: router, application entry, error handling, and role layouts.
- `src/types/`: typed users, counters, staff assignments, tokens, events, notifications, receipts, and queue metrics.
- `src/services/store.ts`: single versioned state snapshot, one-time seeding, transactional changes, storage-event synchronization, and explicit reset.
- `src/services/queueService.ts`: validated scan receipts, current queue preview, atomic token issuance, state transitions, event recording, and notification reconciliation.
- `src/services/predictionService.ts`: configurable deterministic estimator and shared queue-position selectors.
- `src/services/authService.ts`, `counterService.ts`, `notificationService.ts`, and `analyticsService.ts`: typed service interfaces and local implementations.
- `src/context/AppContext.tsx`: reactive store subscription, session state, periodic estimate refreshes, toasts, and confirmation dialogs.
- `src/layouts/`, `src/features/`, `src/pages/`, and `src/components/`: role navigation, reusable workflow components, pages, and accessible UI primitives.
- `src/styles/`: responsive design system with Tailwind CSS v4, locally hosted typography, and reduced-motion support.
- `public/images/checkout-hero.webp`: optimized custom checkout illustration. The banner is decorative; functional counter QR codes are generated separately.

### Persistence and queue invariants

`intelliq.workspace.v1` contains the local workspace. Each write re-reads the latest snapshot under a same-origin Web Lock. An IndexedDB read/write transaction serializes the write on browsers without Web Locks. Counters have monotonically increasing sequences. Token IDs are unique, and a customer can have only one waiting, called, or billing token.

Positions are derived from the active tokens' immutable counter sequence, not from names or independent UI counters. Position 1 includes the customer currently billing, if any. The active queue includes waiting, called, and billing customers; waiting counts exclude billing. Removing a terminal token from this derived queue updates every portal consistently.

Permitted transitions:

| Current status            | Allowed next status        |
| ------------------------- | -------------------------- |
| Waiting                   | Called, Cancelled          |
| Called                    | Billing, Missed, Cancelled |
| Billing                   | Served                     |
| Served, Missed, Cancelled | Terminal                   |

Only the first customer at an active counter can be called or enter billing. A checkout already billing can finish while paused. Counters with active visits cannot be deleted; counters with history are retained and can be paused. Empty counters can be removed with confirmation. Staff reassignment warns when another assignment will be displaced.

Notification reconciliation is centralized. Position changes and material estimate changes produce scoped notifications. Small ETA changes do not generate repeated alerts. A 15-second refresh accounts for elapsed billing time; staff progression is intentionally explicit rather than random.

### Demo estimator

The configurable assumptions in `predictionConfig` are **60 seconds setup + 20 seconds per product + 15 seconds handover** per customer. The estimator sums the service times of customers ahead, subtracting elapsed time for a checkout already billing. It clamps remaining service time at zero and rounds the final wait up to whole minutes. An available empty counter predicts zero wait. A paused counter reports its estimate as unavailable.

Entry estimates are retained on historical tokens. Actual waiting time is calculated only when a billing-start timestamp exists. Dashboard metrics and all five Recharts visualizations use the persisted demo records. This is **not trained ML inference**.

### Backend migration

Replace the local service adapters with authenticated HTTP requests. Move authorization, scan timestamps, queue sequencing, duplicate-prevention checks, legal transitions, and atomic writes to the server. Keep the queue order and data contracts used by the UI. Have the prediction adapter call the Python model, and update the external store from server snapshots and WebSocket/SSE events. Configure real Google OAuth with a backend or identity provider.

The local timestamp is a browser timestamp, not an authoritative arrival record. QR payloads are versioned structured identifiers checked against known counters. They are not proof of physical presence or a production security boundary.

## Verification

```sh
npx tsc --noEmit
npm run build
npx playwright install --with-deps chromium
npx playwright test
```

The Playwright configuration starts Vite if necessary. Each test uses isolated browser storage. The suite covers email and shortcut sign-in, remember-me, Google simulation, restricted routes, real QR decoding, a synthetic camera stream, manual fallback, invalid inputs, paused counters, duplicate issuance, concurrent tabs, FIFO positions, elapsed-billing estimates, the complete checkout lifecycle, history, notifications, admin operations, printable/downloadable QR output, persisted refreshes, confirmed resets, and responsive layouts from 320 to 1440 pixels.

`npm run build` produces `dist/`. For deployment, configure your host to serve `index.html` for client-side routes. Local font and illustration assets must be served with the rest of `dist/`.

See `VERIFICATION.md` for the acceptance checklist. Demonstration screenshots and a tested printable QR sheet are in `artifacts/`.

## Boundaries

- Data synchronization is limited to tabs in the same browser profile and origin. It is not cross-device or real multi-user synchronization.
- Camera scanning needs a supported browser, a camera, permission, and a secure context (HTTPS or localhost). A phone accessing a plain LAN HTTP address may need manual selection or demo QR mode.
- Physical device camera behavior depends on the browser and hardware. Automated tests use real QR decoding with a synthetic video stream rather than a physical camera.
- Clearing browser data removes local records. No data is sent to a backend, identity provider, or ML model.
