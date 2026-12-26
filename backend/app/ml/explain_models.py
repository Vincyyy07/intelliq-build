"""Read-only explainability analysis for IntelliQ's deployed Gradient Boosting models.

Loads the production `.joblib` models without modifying them, evaluates them on
the exact held-out chronological test split (2026-09-25 to 2026-09-30, 396 rows),
computes feature importances, permutation importances, residuals, product-count
range errors, and peak vs non-peak errors, and saves structured outputs to
`backend/app/ml/outputs/`.
"""

from __future__ import annotations

import json
import platform
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.inspection import permutation_importance
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

from app.ml.train_models import (
    SERVICE_FEATURES,
    SERVICE_TARGET,
    WAITING_FEATURES,
    WAITING_TARGET,
)

RANDOM_SEED = 42
PERM_REPEATS = 30
PRODUCT_BINS = [
    ("1–5", 1, 5),
    ("6–10", 6, 10),
    ("11–20", 11, 20),
    ("21+", 21, 9999),
]


def _metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, float]:
    resid = y_true - y_pred
    return {
        "n": int(len(y_true)),
        "mae_min": round(float(mean_absolute_error(y_true, y_pred)), 4),
        "rmse_min": round(float(np.sqrt(mean_squared_error(y_true, y_pred))), 4),
        "r2": round(float(r2_score(y_true, y_pred)), 4) if len(y_true) > 1 else 0.0,
        "mean_residual_min": round(float(np.mean(resid)), 4),
        "median_residual_min": round(float(np.median(resid)), 4),
        "std_residual_min": round(float(np.std(resid)), 4),
        "min_residual_min": round(float(np.min(resid)), 4),
        "max_residual_min": round(float(np.max(resid)), 4),
        "pct_overestimated": round(float(np.mean(y_pred > y_true) * 100.0), 2),
        "pct_underestimated": round(float(np.mean(y_pred < y_true) * 100.0), 2),
        "max_abs_error_min": round(float(np.max(np.abs(resid))), 4),
    }


def _analyze_model(
    model_name: str,
    model_path: Path,
    features: list[str],
    target: str,
    test_df: pd.DataFrame,
) -> dict:
    pipeline = joblib.load(model_path)
    X_test = test_df[features]
    y_test = test_df[target].to_numpy(dtype=float)
    y_pred = pipeline.predict(X_test).astype(float)
    residuals = y_test - y_pred  # positive => underestimated; negative => overestimated

    overall = _metrics(y_test, y_pred)

    # 1. Impurity-based feature importance (post-OneHot, plus aggregated to raw feature)
    pre = pipeline.named_steps["preprocessor"]
    reg = pipeline.named_steps["regressor"]
    transformed_names = list(pre.get_feature_names_out())
    raw_importances = reg.feature_importances_.astype(float)

    expanded_fi: list[dict] = []
    agg_fi: dict[str, float] = {f: 0.0 for f in features}
    for t_name, imp in zip(transformed_names, raw_importances):
        clean_name = t_name.replace("num__", "").replace("cat__", "")
        expanded_fi.append({"feature": clean_name, "importance": round(float(imp), 6)})
        matched = None
        for f in features:
            if clean_name == f or clean_name.startswith(f + "_"):
                matched = f
                break
        if matched is not None:
            agg_fi[matched] += float(imp)

    expanded_fi.sort(key=lambda d: d["importance"], reverse=True)
    aggregated_fi = sorted(
        [{"feature": k, "importance": round(v, 6)} for k, v in agg_fi.items()],
        key=lambda d: d["importance"],
        reverse=True,
    )

    # 2. Permutation feature importance on raw held-out test features (scoring=neg_mean_absolute_error)
    perm = permutation_importance(
        pipeline,
        X_test,
        y_test,
        n_repeats=PERM_REPEATS,
        random_state=RANDOM_SEED,
        scoring="neg_mean_absolute_error",
    )
    perm_items = sorted(
        [
            {
                "feature": f,
                "importance_mean_mae": round(float(perm.importances_mean[i]), 5),
                "importance_std_mae": round(float(perm.importances_std[i]), 5),
            }
            for i, f in enumerate(features)
        ],
        key=lambda d: d["importance_mean_mae"],
        reverse=True,
    )

    # 3. Error breakdown by product-count range
    items_arr = test_df["items_count"].to_numpy(dtype=int)
    by_product_range: list[dict] = []
    for label, lo, hi in PRODUCT_BINS:
        mask = (items_arr >= lo) & (items_arr <= hi)
        if not np.any(mask):
            continue
        m = _metrics(y_test[mask], y_pred[mask])
        m["range_label"] = label
        by_product_range.append(m)

    # 4. Error breakdown by peak vs non-peak
    peak_arr = test_df["is_peak_hour"].to_numpy(dtype=int)
    by_peak: list[dict] = []
    for flag, label in ((0, "Non-Peak"), (1, "Peak")):
        mask = peak_arr == flag
        m = _metrics(y_test[mask], y_pred[mask])
        m["period"] = label
        m["is_peak_hour"] = flag
        by_peak.append(m)

    # 5. Error breakdown by service_type
    svc_arr = test_df["service_type"].astype(str).to_numpy()
    by_service_type: list[dict] = []
    for svc in ("express", "standard", "bulk"):
        mask = svc_arr == svc
        if not np.any(mask):
            continue
        m = _metrics(y_test[mask], y_pred[mask])
        m["service_type"] = svc
        by_service_type.append(m)

    return {
        "model_name": model_name,
        "artifact": model_path.name,
        "target": target,
        "features": features,
        "overall_metrics": overall,
        "feature_importance_expanded": expanded_fi,
        "feature_importance_aggregated": aggregated_fi,
        "permutation_importance": perm_items,
        "error_by_product_range": by_product_range,
        "error_by_peak": by_peak,
        "error_by_service_type": by_service_type,
        "y_test": [round(float(v), 4) for v in y_test],
        "y_pred": [round(float(v), 4) for v in y_pred],
        "residuals": [round(float(v), 4) for v in residuals],
    }


def _bias_sentence(m: dict[str, float]) -> str:
    mean_r = m["mean_residual_min"]
    if abs(mean_r) < 0.05:
        direction = "nearly unbiased (very slight " + ("underestimation" if mean_r > 0 else "overestimation") + ")"
    elif mean_r > 0:
        direction = f"slightly underestimating on average (mean residual = +{mean_r:.4f} min)"
    else:
        direction = f"slightly overestimating on average (mean residual = {mean_r:.4f} min)"
    return (
        f"{direction}; {m['pct_overestimated']:.1f}% of predictions are above actual "
        f"and {m['pct_underestimated']:.1f}% are below actual "
        f"(median residual = {m['median_residual_min']:+.4f} min, std = {m['std_residual_min']:.4f} min, "
        f"max |error| = {m['max_abs_error_min']:.4f} min)."
    )


def _write_markdown_report(payload: dict, out_path: Path) -> None:
    svc = payload["models"]["service_time"]
    wait = payload["models"]["waiting_time"]

    def _top(items: list[dict], key: str, k: int = 3) -> str:
        return ", ".join(f"`{d['feature']}` ({d[key]:.4f})" for d in items[:k])

    svc_np, svc_pk = svc["error_by_peak"][0], svc["error_by_peak"][1]
    wait_np, wait_pk = wait["error_by_peak"][0], wait["error_by_peak"][1]

    lines = [
        "# IntelliQ ML Model Explainability & Error Analysis Report",
        "",
        f"- **Generated (UTC)**: `{payload['generated_at_utc']}`",
        f"- **Environment**: Python `{payload['environment']['python']}`, scikit-learn `{payload['environment']['scikit_learn']}`, pandas `{payload['environment']['pandas']}`, numpy `{payload['environment']['numpy']}`",
        f"- **Dataset**: `{payload['dataset']['file']}` ({payload['dataset']['total_rows']} rows)",
        f"- **Held-out Test Split**: `{payload['dataset']['test_period']}` ({payload['dataset']['test_rows']} rows — Non-Peak: {svc_np['n']}, Peak: {svc_pk['n']})",
        f"- **Permutation Importance Config**: `scoring=neg_mean_absolute_error`, `n_repeats={PERM_REPEATS}`, `random_state={RANDOM_SEED}`",
        "- **Residual Convention**: `residual = actual − predicted` (positive = underestimated, negative = overestimated)",
        "- **Artifact Integrity**: Read-only analysis; deployed `.joblib` models and `evaluation_report.json` were not altered.",
        "",
        "## 1. Overall Held-Out Test Metrics",
        "",
        "| Model | Target | MAE (min) | RMSE (min) | R² | Mean Residual (min) | Max Abs Error (min) |",
        "| :--- | :--- | :---: | :---: | :---: | :---: | :---: |",
        f"| Service-Time GBR | `service_time_min` | `{svc['overall_metrics']['mae_min']:.4f}` | `{svc['overall_metrics']['rmse_min']:.4f}` | `{svc['overall_metrics']['r2']:.4f}` | `{svc['overall_metrics']['mean_residual_min']:+.4f}` | `{svc['overall_metrics']['max_abs_error_min']:.4f}` |",
        f"| Waiting-Time GBR | `waiting_time_min` | `{wait['overall_metrics']['mae_min']:.4f}` | `{wait['overall_metrics']['rmse_min']:.4f}` | `{wait['overall_metrics']['r2']:.4f}` | `{wait['overall_metrics']['mean_residual_min']:+.4f}` | `{wait['overall_metrics']['max_abs_error_min']:.4f}` |",
        "",
        "## 2. Which Features Influence Service Time Most?",
        "",
        f"- **Top impurity importances (aggregated)**: {_top(svc['feature_importance_aggregated'], 'importance', 4)}",
        f"- **Top permutation importances (ΔMAE min)**: {_top(svc['permutation_importance'], 'importance_mean_mae', 4)}",
        "",
        "| Feature | Impurity Importance | Permutation ΔMAE (min) | Permutation Std |",
        "| :--- | :---: | :---: | :---: |",
    ]
    svc_fi_map = {d["feature"]: d["importance"] for d in svc["feature_importance_aggregated"]}
    for d in svc["permutation_importance"]:
        lines.append(
            f"| `{d['feature']}` | `{svc_fi_map.get(d['feature'], 0.0):.4f}` | `{d['importance_mean_mae']:.4f}` | `{d['importance_std_mae']:.4f}` |"
        )

    lines += [
        "",
        "## 3. Which Features Influence Waiting Time Most?",
        "",
        f"- **Top impurity importances (aggregated)**: {_top(wait['feature_importance_aggregated'], 'importance', 4)}",
        f"- **Top permutation importances (ΔMAE min)**: {_top(wait['permutation_importance'], 'importance_mean_mae', 4)}",
        "",
        "| Feature | Impurity Importance | Permutation ΔMAE (min) | Permutation Std |",
        "| :--- | :---: | :---: | :---: |",
    ]
    wait_fi_map = {d["feature"]: d["importance"] for d in wait["feature_importance_aggregated"]}
    for d in wait["permutation_importance"]:
        lines.append(
            f"| `{d['feature']}` | `{wait_fi_map.get(d['feature'], 0.0):.4f}` | `{d['importance_mean_mae']:.4f}` | `{d['importance_std_mae']:.4f}` |"
        )

    lines += [
        "",
        "## 4. Systematic Overestimation vs. Underestimation (Bias)",
        "",
        f"- **Service-Time Model**: {_bias_sentence(svc['overall_metrics'])}",
        f"- **Waiting-Time Model**: {_bias_sentence(wait['overall_metrics'])}",
        "",
        "## 5. Error Concentration by Product-Count Range",
        "",
        "| Product Range | n | Service MAE (min) | Service RMSE (min) | Wait MAE (min) | Wait RMSE (min) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: |",
    ]
    for s_row, w_row in zip(svc["error_by_product_range"], wait["error_by_product_range"]):
        lines.append(
            f"| `{s_row['range_label']}` | {s_row['n']} | `{s_row['mae_min']:.4f}` | `{s_row['rmse_min']:.4f}` | `{w_row['mae_min']:.4f}` | `{w_row['rmse_min']:.4f}` |"
        )

    lines += [
        "",
        "## 6. Peak vs. Non-Peak Accuracy",
        "",
        "| Period | n | Service MAE (min) | Service RMSE (min) | Wait MAE (min) | Wait RMSE (min) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: |",
        f"| Non-Peak (`is_peak_hour=0`) | {svc_np['n']} | `{svc_np['mae_min']:.4f}` | `{svc_np['rmse_min']:.4f}` | `{wait_np['mae_min']:.4f}` | `{wait_np['rmse_min']:.4f}` |",
        f"| Peak (`is_peak_hour=1`) | {svc_pk['n']} | `{svc_pk['mae_min']:.4f}` | `{svc_pk['rmse_min']:.4f}` | `{wait_pk['mae_min']:.4f}` | `{wait_pk['rmse_min']:.4f}` |",
        "",
        f"- **Service-Time Peak vs Non-Peak**: MAE `{svc_pk['mae_min']:.4f}` vs `{svc_np['mae_min']:.4f}` min ({'higher' if svc_pk['mae_min'] > svc_np['mae_min'] else 'lower'} during peak); RMSE `{svc_pk['rmse_min']:.4f}` vs `{svc_np['rmse_min']:.4f}` min.",
        f"- **Waiting-Time Peak vs Non-Peak**: MAE `{wait_pk['mae_min']:.4f}` vs `{wait_np['mae_min']:.4f}` min ({'higher' if wait_pk['mae_min'] > wait_np['mae_min'] else 'lower'} during peak); RMSE `{wait_pk['rmse_min']:.4f}` vs `{wait_np['rmse_min']:.4f}` min.",
        "",
        "## 7. Error Breakdown by Service Type",
        "",
        "| Service Type | n | Service MAE (min) | Service RMSE (min) | Wait MAE (min) | Wait RMSE (min) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: |",
    ]
    for s_row, w_row in zip(svc["error_by_service_type"], wait["error_by_service_type"]):
        lines.append(
            f"| `{s_row['service_type']}` | {s_row['n']} | `{s_row['mae_min']:.4f}` | `{s_row['rmse_min']:.4f}` | `{w_row['mae_min']:.4f}` | `{w_row['rmse_min']:.4f}` |"
        )

    lines += [
        "",
        "## 8. Generated Visualizations (`backend/app/ml/outputs/`)",
        "",
        "1. `01_service_time_feature_importance.png`",
        "2. `02_waiting_time_feature_importance.png`",
        "3. `03_permutation_importance_both.png`",
        "4. `04_service_time_actual_vs_predicted.png`",
        "5. `05_waiting_time_actual_vs_predicted.png`",
        "6. `06_residual_distribution_both.png`",
        "7. `07_residuals_vs_predicted_both.png`",
        "8. `08_error_by_product_count_range.png`",
        "9. `09_error_peak_vs_non_peak.png`",
    ]

    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    ml_dir = Path(__file__).resolve().parent
    dataset_path = Path(__file__).resolve().parents[3] / "intelliq_queue_records.xlsx"
    out_dir = ml_dir / "outputs"
    out_dir.mkdir(parents=True, exist_ok=True)

    df = pd.read_excel(dataset_path, skiprows=2)
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values(["date", "arrival_minute_of_day"]).reset_index(drop=True)

    unique_dates = np.array(sorted(df["date"].dt.normalize().unique()))
    split_index = max(1, int(len(unique_dates) * 0.8))
    train_dates = set(unique_dates[:split_index])
    train_mask = df["date"].dt.normalize().isin(train_dates)
    train_df = df.loc[train_mask].copy()
    test_df = df.loc[~train_mask].copy()

    svc_analysis = _analyze_model(
        "Service-Time Gradient Boosting Regressor",
        ml_dir / "service_time_model.joblib",
        SERVICE_FEATURES,
        SERVICE_TARGET,
        test_df,
    )
    wait_analysis = _analyze_model(
        "Waiting-Time Gradient Boosting Regressor",
        ml_dir / "waiting_time_model.joblib",
        WAITING_FEATURES,
        WAITING_TARGET,
        test_df,
    )

    payload = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "environment": {
            "python": platform.python_version(),
            "scikit_learn": sklearn.__version__,
            "pandas": pd.__version__,
            "numpy": np.__version__,
        },
        "dataset": {
            "file": dataset_path.name,
            "total_rows": int(len(df)),
            "train_rows": int(len(train_df)),
            "test_rows": int(len(test_df)),
            "train_period": f"{train_df['date'].min().date()} to {train_df['date'].max().date()}",
            "test_period": f"{test_df['date'].min().date()} to {test_df['date'].max().date()}",
        },
        "permutation_config": {
            "scoring": "neg_mean_absolute_error",
            "n_repeats": PERM_REPEATS,
            "random_state": RANDOM_SEED,
        },
        "models": {
            "service_time": svc_analysis,
            "waiting_time": wait_analysis,
        },
    }

    (out_dir / "explainability_data.json").write_text(
        json.dumps(payload, indent=2), encoding="utf-8"
    )
    _write_markdown_report(payload, out_dir / "explainability_report.md")
    print("Saved explainability_data.json and explainability_report.md to", out_dir)
    print("Service-Time metrics:", svc_analysis["overall_metrics"])
    print("Waiting-Time metrics:", wait_analysis["overall_metrics"])


if __name__ == "__main__":
    main()

