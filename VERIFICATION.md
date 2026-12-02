# IntelliQ verification

The application was started and exercised in Chromium, not just checked by compiling it. Each automated test uses fresh, isolated demo storage.

## Checks

| Requirement | Verified behavior |
| --- | --- |
| 1. Application starts | Vite serves the customer workspace at `http://localhost:5173/`. |
| 2. Three working logins | Customer, staff, and administrator email/password sign-ins and role shortcuts work. Password visibility, invalid credentials, remember-me, logout, and the simulated Google flow were exercised. |
| 3. Redirects and guards | Correct landing pages after login; unauthenticated routes redirect to login. Wrong roles, another customer's token, and another staff counter's token are restricted. |
| 4. Scanner opens | The camera interface handles unavailable cameras without an unhandled error. |
| 5. Validated counter selection | Generated QR pixels decode correctly in demo mode and through a synthetic live video stream. Manual selection works. Invalid payloads, invalid versions, unknown IDs, and paused counters cannot create tokens. |
| 6. Automatic arrival time | The read-only browser timestamp is populated on detection and retained through a form-page refresh. |
| 7. Live queue preview | Counter, queue length, next position, and estimate come from current shared state. Cancelling an existing token immediately updates the preview. |
| 8. Validated details | Profile name is prefilled and editable. Missing or short names, zero items, and fractional counts are rejected. |
| 9. Unique token creation | Scanning does not create a token. Generation creates one token. Simultaneous submissions in two tabs produce only one active token, with both Web Locks and the IndexedDB fallback. |
| 10. Token information | Customer, items, counter, token number, arrival, queue position, people ahead, estimate, predicted start, and timeline are shown. |
| 11. Dashboard persistence | The newly generated token remains visible after navigation and a full reload. |
| 12. Staff visibility | A separate staff tab sees the new customer at the correct counter and in FIFO order. |
| 13. Call and bill | A waiting front customer can be called, then billed. Out-of-order calling and invalid transitions are rejected. |
| 14. Complete checkout | A billing token can be marked served after confirmation, with a completion timestamp and removal from the active queue. |
| 15. Recalculation | In the end-to-end scenario, position changes from 3 to 2 to 1, and the wait changes from 8 to 5 to 0 minutes. Elapsed billing time is subtracted; overdue billing estimates never become negative. |
| 16. Admin operations | Counters, searchable/filtered customers, staff assignments, per-counter monitoring, and all five analytics charts were exercised. Admin totals update following a staff action. |
| 17. Counter QR output | A new counter receives a distinct QR identifier. Display, SVG download, print action, and actual PDF rendering were checked. The QR was decoded from the rasterized PDF and matched Counter 01. |
| 18. Notifications | Creation, movement, calling, billing, completion, and pause updates are scoped to the relevant account. Unread count, drawer, filters, and mark-all-read work. |
| 19. Local persistence | Normal refreshes preserve visits, counter state, and token history. A scan receipt survives a refresh until consumed, expired, or invalidated by reset. |
| 20. Confirmed reset | Declining reset preserves data. Confirming restores the exact seeded inventory, updates other tabs, and invalidates old scan receipts. |
| 21. Responsive interface | Dashboard widths of 320, 390, 768, 1024, and 1440 pixels were checked for page overflow. Mobile navigation, customer forms, staff queues, admin tables, and chart pages were exercised. |
| 22. Production build | Strict TypeScript checks pass for application and test code. Vite builds `dist/`. UI workflows also run against the production preview. |

## Reproduce

```sh
npx tsc --noEmit -p tsconfig.tests.json
npx playwright test
npm run build
```

Ten test scenarios are in `tests/acceptance.spec.ts`, `tests/camera.spec.ts`, and `tests/service-invariants.spec.ts`. Several scenarios cover multiple acceptance requirements.

The six UI scenarios can also target a running production preview:

```sh
npm run preview -- --host 0.0.0.0 --port 4173
INTELLIQ_TEST_URL=http://localhost:4173 npx playwright test tests/acceptance.spec.ts tests/camera.spec.ts
```

The service-invariant tests use Vite's source-module endpoint, so those four scenarios run against the development server.

## Evidence

- `artifacts/dashboard-desktop.png` and `artifacts/dashboard-mobile.png`: customer layout.
- `artifacts/login.png`: authentication and role shortcuts.
- `artifacts/staff-dashboard.png`: staff queue controls.
- `artifacts/analytics.png`: data-derived charts.
- `artifacts/counter-01-print.pdf` and `artifacts/counter-01-print.png`: printable counter placard and its verified rendering.

Physical cameras, printers, other browser engines, real Google OAuth, remote APIs, a trained model, and cross-device synchronization were not tested. Camera verification used Chromium's actual video/QR decoding pipeline with synthetic QR frames; print verification used a real generated PDF. The remaining backend-dependent capabilities are intentionally not represented as live production integrations.