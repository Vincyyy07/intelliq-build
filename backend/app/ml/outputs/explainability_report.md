# IntelliQ ML Model Explainability & Error Analysis Report

- **Generated (UTC)**: `2026-12-22T07:23:57.455908+00:00`
- **Environment**: Python `3.13.5`, scikit-learn `1.10.0`, pandas `3.1.2`, numpy `2.5.5`
- **Dataset**: `intelliq_queue_records.xlsx` (2000 rows)
- **Held-out Test Split**: `2026-09-25 to 2026-09-30` (396 rows — Non-Peak: 198, Peak: 198)
- **Permutation Importance Config**: `scoring=neg_mean_absolute_error`, `n_repeats=30`, `random_state=42`
- **Residual Convention**: `residual = actual − predicted` (positive = underestimated, negative = overestimated)
- **Artifact Integrity**: Read-only analysis; deployed `.joblib` models and `evaluation_report.json` were not altered.

## 1. Overall Held-Out Test Metrics

| Model | Target | MAE (min) | RMSE (min) | R² | Mean Residual (min) | Max Abs Error (min) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| Service-Time GBR | `service_time_min` | `0.4013` | `0.5001` | `0.9032` | `-0.0151` | `1.3381` |
| Waiting-Time GBR | `waiting_time_min` | `1.2100` | `2.1715` | `0.8491` | `-0.0119` | `30.0091` |

## 2. Which Features Influence Service Time Most?

- **Top impurity importances (aggregated)**: `items_count` (0.9686), `service_type` (0.0259), `hour` (0.0032), `day_of_week` (0.0017)
- **Top permutation importances (ΔMAE min)**: `items_count` (1.1236), `service_type` (0.0486), `day_of_week` (0.0011), `is_peak_hour` (0.0003)

| Feature | Impurity Importance | Permutation ΔMAE (min) | Permutation Std |
| :--- | :---: | :---: | :---: |
| `items_count` | `0.9686` | `1.1236` | `0.0363` |
| `service_type` | `0.0259` | `0.0486` | `0.0066` |
| `day_of_week` | `0.0017` | `0.0011` | `0.0018` |
| `is_peak_hour` | `0.0002` | `0.0003` | `0.0004` |
| `hour` | `0.0032` | `0.0002` | `0.0035` |
| `is_weekend` | `0.0004` | `-0.0002` | `0.0005` |

## 3. Which Features Influence Waiting Time Most?

- **Top impurity importances (aggregated)**: `staff_available` (0.3408), `queue_length` (0.3328), `avg_service_time_min` (0.2791), `items_count` (0.0305)
- **Top permutation importances (ΔMAE min)**: `queue_length` (3.0704), `staff_available` (2.0680), `avg_service_time_min` (1.5195), `items_count` (0.0584)

| Feature | Impurity Importance | Permutation ΔMAE (min) | Permutation Std |
| :--- | :---: | :---: | :---: |
| `queue_length` | `0.3328` | `3.0704` | `0.1745` |
| `staff_available` | `0.3408` | `2.0680` | `0.1168` |
| `avg_service_time_min` | `0.2791` | `1.5195` | `0.0835` |
| `items_count` | `0.0305` | `0.0584` | `0.0112` |
| `counters_open` | `0.0056` | `0.0179` | `0.0118` |
| `is_peak_hour` | `0.0017` | `0.0105` | `0.0040` |
| `day_of_week` | `0.0060` | `0.0102` | `0.0115` |
| `service_type` | `0.0018` | `0.0084` | `0.0041` |
| `is_weekend` | `0.0004` | `-0.0001` | `0.0011` |
| `hour` | `0.0013` | `-0.0011` | `0.0036` |

## 4. Systematic Overestimation vs. Underestimation (Bias)

- **Service-Time Model**: nearly unbiased (very slight overestimation); 52.0% of predictions are above actual and 48.0% are below actual (median residual = -0.0088 min, std = 0.4999 min, max |error| = 1.3381 min).
- **Waiting-Time Model**: nearly unbiased (very slight overestimation); 56.1% of predictions are above actual and 43.9% are below actual (median residual = -0.1793 min, std = 2.1715 min, max |error| = 30.0091 min).

## 5. Error Concentration by Product-Count Range

| Product Range | n | Service MAE (min) | Service RMSE (min) | Wait MAE (min) | Wait RMSE (min) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `1–5` | 103 | `0.3877` | `0.4869` | `0.8967` | `1.1770` |
| `6–10` | 124 | `0.4065` | `0.4999` | `1.0114` | `1.2695` |
| `11–20` | 113 | `0.4014` | `0.4906` | `1.1407` | `1.5679` |
| `21+` | 56 | `0.4145` | `0.5417` | `2.3658` | `4.7188` |

## 6. Peak vs. Non-Peak Accuracy

| Period | n | Service MAE (min) | Service RMSE (min) | Wait MAE (min) | Wait RMSE (min) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Non-Peak (`is_peak_hour=0`) | 198 | `0.3952` | `0.5010` | `1.1853` | `2.5318` |
| Peak (`is_peak_hour=1`) | 198 | `0.4073` | `0.4992` | `1.2346` | `1.7381` |

- **Service-Time Peak vs Non-Peak**: MAE `0.4073` vs `0.3952` min (higher during peak); RMSE `0.4992` vs `0.5010` min.
- **Waiting-Time Peak vs Non-Peak**: MAE `1.2346` vs `1.1853` min (higher during peak); RMSE `1.7381` vs `2.5318` min.

## 7. Error Breakdown by Service Type

| Service Type | n | Service MAE (min) | Service RMSE (min) | Wait MAE (min) | Wait RMSE (min) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `express` | 135 | `0.3893` | `0.4752` | `0.9445` | `1.2187` |
| `standard` | 225 | `0.4011` | `0.5033` | `1.1423` | `1.5666` |
| `bulk` | 36 | `0.4469` | `0.5666` | `2.6286` | `5.5643` |

## 8. Generated Visualizations (`backend/app/ml/outputs/`)

1. `01_service_time_feature_importance.png`
2. `02_waiting_time_feature_importance.png`
3. `03_permutation_importance_both.png`
4. `04_service_time_actual_vs_predicted.png`
5. `05_waiting_time_actual_vs_predicted.png`
6. `06_residual_distribution_both.png`
7. `07_residuals_vs_predicted_both.png`
8. `08_error_by_product_count_range.png`
9. `09_error_peak_vs_non_peak.png`
