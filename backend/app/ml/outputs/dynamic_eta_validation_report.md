# IntelliQ Stage 6 — Dynamic Waiting-Time & Live Queue Validation Report

- **Generated (UTC)**: `2026-12-27T13:00:43.146834+00:00`
- **Models Used**: Actual deployed Gradient Boosting `.joblib` artifacts (zero hardcoded waits)
- **Persisted Notifications Verified**: `19`
- **Persisted Event Types Verified**: `BILLING, CALLED, COUNTER_ACTIVE, COUNTER_CREATED, COUNTER_PAUSED, MISSED, SERVED, TOKEN_CREATED, TOKEN_TRANSFERRED`

## 1. Before-and-After Scenario Results (All 12 Scenarios)

| # | Scenario | Subject | Before Pos | Before Wait (min) | After Pos | After Wait (min) | DB Verification |
| :-: | :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| 1 | Customer joins an empty queue | `C1-001` | — | — | 1 | 0 | Persisted status=WAITING, pred_svc=3.1m |
| 2 | Customer joins behind one waiting customer | `C1-002` | — | — | 2 | 4 | Persisted ahead=1, entry_wait=4m |
| 3 | Customer joins behind multiple customers | `C1-003` | — | — | 3 | 7 | Persisted ahead=2, wait=7m >= t2(4m) |
| 4 | A customer starts billing | `C1-001 -> BILLING (viewing C1-002)` | 2 | 4 | 2 | 4 | t1.billing_at persisted; t1 wait=0m |
| 5 | Billing exceeds predicted service time (overdue) | `C1-002 behind overdue C1-001` | 2 | 4 | 2 | 2 | remaining_ahead clamped to 0.0m; ml_wait=3.55m (used_ml=True) -> non-negative wait |
| 6 | Staff marks a token as served | `C1-001 -> SERVED (viewing C1-002)` | 2 | 2 | 1 | 0 | t1 excluded from active queue; ServiceRecord created; t2 moved to pos=1, wait=0m |
| 7 | Staff marks a token as missed | `C1-002 -> MISSED (viewing C1-003)` | 2 | 6 | 1 | 0 | t2 status=MISSED removed from active queue; t3 promoted to pos=1, wait=0m |
| 8 | Counter becomes unavailable (PAUSED) | `c1 PAUSED (viewing C1-003)` | 1 | 0 | 1 | Paused | Counter.status=PAUSED; customer kept pos=1; est_wait=None |
| 9 | Counter resumes operation (ACTIVE) | `c1 ACTIVE (viewing C1-003)` | 1 | Paused | 1 | 0 | Counter.status=ACTIVE; est_wait resumed to 0m |
| 10 | Priority customer enters the queue | `C1-004 SENIOR jumps ahead of C1-003` | 1 | 0 | 2 | 6 | t4 priority_score=20 at pos=1; t3 pushed to pos=2, wait=6m |
| 11 | Regular customer gains priority via waiting-time aging | `C1-003 aged 55m (+25 > 20) overtakes C1-004` | 2 | 6 | 1 | 0 | t3 effective=0+25=25 > t4=20 -> t3 pos=1 (0m), t4 pos=2 (6m) |
| 12 | Token transferred to another counter | `C1-004 -> C2-001 (c1 -> c2)` | 2 | 6 | 1 | 0 | Moved atomically to C2-001 at c2; pos=1, wait=0m |

## 2. ETA Blending & Double-Counting Audit (`prediction_engine.py`)

Current formula (unchanged):

```python
blended = 0.65 * remaining_ahead_min + 0.35 * ml_wait
return max(1, int(math.ceil(blended)))
```

| Ahead Count | `remaining_ahead_min` | `ml_wait` (global) | Blended Raw | Final Ceil (min) | `ml_wait − rem` |
| :-: | :---: | :---: | :---: | :---: | :---: |
| 1 | `2.34` | `10.86` | `5.32` | `6` | `+8.52` |
| 2 | `4.68` | `15.90` | `8.61` | `9` | `+11.22` |
| 4 | `9.36` | `28.77` | `16.15` | `17` | `+19.41` |

### Key Technical Observations
1. **No additive double-counting**: Weights sum to `1.0` (`0.65 + 0.35`), so it is a convex weighted average rather than an additive sum.
2. **Conceptual feature overlap**: Both terms consume queue size (`sum(predicted_service_min)` ahead vs `len(ahead_tokens)`) and service duration (`predicted_service_min` vs `avg_service_time_min`).
3. **Overdue-billing floor effect**: When a billing token exceeds its predicted duration, `remaining_ahead_min` clamps cleanly to `0.0`, but `ml_wait` does **not** subtract elapsed billing time, so `0.35 * ml_wait` plus `max(1, ceil(...))` keeps a non-zero floor (`>= 1 min`).
4. **Global vs. single-counter denominator mismatch**: `ml_wait` receives store-wide `counters_open` and `staff_available`, whereas `remaining_ahead_min` sums a single counter's queue.
5. **Weights preserved**: Per instructions, blending weights were **not** modified.
