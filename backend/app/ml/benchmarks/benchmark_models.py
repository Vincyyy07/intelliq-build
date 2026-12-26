"""Experimental ML algorithm benchmarking module for IntelliQ.

Compares LinearRegression, RandomForestRegressor, and GradientBoostingRegressor
on BOTH targets (`service_time_min` and `waiting_time_min`) using the exact
feature sets and chronological 80/20 date split from `app.ml.train_models`.

This module NEVER modifies or replaces production `.joblib` artifacts or
`evaluation_report.json`.
"""

from __future__ import annotations

import argparse
import csv
import json
import platform
import time
from datetime import datetime, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LinearRegression
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

from app.ml.train_models import (
    SERVICE_CATEGORICAL_FEATURES,
    SERVICE_FEATURES,
    SERVICE_NUMERIC_FEATURES,
    SERVICE_TARGET,
    WAITING_CATEGORICAL_FEATURES,
    WAITING_FEATURES,
    WAITING_NUMERIC_FEATURES,
    WAITING_TARGET,
)

RANDOM_SEED = 42


def _make_preprocessor(
    numeric_features: list[str], categorical_features: list[str]
) -> ColumnTransformer:
    return ColumnTransformer(
        transformers=[
            ("num", SimpleImputer(strategy="median"), numeric_features),
            (
                "cat",
                Pipeline(
                    steps=[
                        ("imputer", SimpleImputer(strategy="most_frequent")),
                        ("onehot", OneHotEncoder(handle_unknown="ignore")),
                    ]
                ),
                categorical_features,
            ),
        ]
    )


def _model_specs() -> list[tuple[str, object]]:
    return [
        ("Linear Regression", LinearRegression()),
        (
            "Random Forest Regressor",
            RandomForestRegressor(
                n_estimators=150,
                max_depth=None,
                random_state=RANDOM_SEED,
                n_jobs=1,
            ),
        ),
        (
            "Gradient Boosting Regressor",
            GradientBoostingRegressor(
                n_estimators=150,
                learning_rate=0.05,
                max_depth=3,
                random_state=RANDOM_SEED,
            ),
        ),
    ]


def _metrics(y_true: pd.Series, y_pred: np.ndarray) -> dict[str, float]:
    mae = float(mean_absolute_error(y_true, y_pred))
    rmse = float(np.sqrt(mean_squared_error(y_true, y_pred)))
    r2 = float(r2_score(y_true, y_pred))
    return {
        "mae_min": round(mae, 4),
        "rmse_min": round(rmse, 4),
        "r2": round(r2, 4),
    }


def _evaluate_production_model(
    model_path: Path, X_test: pd.DataFrame, y_test: pd.Series
) -> dict[str, float] | None:
    if not model_path.exists():
        return None
    prod_model = joblib.load(model_path)
    y_pred = prod_model.predict(X_test)
    return _metrics(y_test, y_pred)


def _write_svg_chart(results: list[dict], out_path: Path) -> None:
    """Render a grouped bar chart SVG comparing MAE, RMSE, and R² for both targets."""
    targets = [
        ("service_time_min", "Service-Time Target (service_time_min)"),
        ("waiting_time_min", "Waiting-Time Target (waiting_time_min)"),
    ]
    metrics_cfg = [
        ("mae_min", "MAE (min) — lower is better"),
        ("rmse_min", "RMSE (min) — lower is better"),
        ("r2", "R² Score — higher is better"),
    ]
    colors = {
        "Linear Regression": "#64748b",
        "Random Forest Regressor": "#0ea5e9",
        "Gradient Boosting Regressor": "#5143cc",
    }
    short_labels = {
        "Linear Regression": "Linear",
        "Random Forest Regressor": "Random Forest",
        "Gradient Boosting Regressor": "Grad. Boost",
    }

    width, height = 1080, 620
    panel_w, panel_h = 310, 195
    start_x, start_y = 55, 105
    gap_x, gap_y = 35, 80

    lines: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" font-family="Segoe UI, Arial, sans-serif">',
        f'<rect width="{width}" height="{height}" fill="#f7f8fb"/>',
        '<text x="55" y="42" font-size="20" font-weight="700" fill="#1d1d1f">IntelliQ ML Algorithm Benchmark (Chronological 80/20 Split)</text>',
        '<text x="55" y="64" font-size="12" fill="#5e5e63">Train: 2026-09-01 to 2026-09-24 (1,604 rows)  |  Test: 2026-09-25 to 2026-09-30 (396 rows)</text>',
    ]

    # Legend
    lx = 620
    for algo, color in colors.items():
        lines.append(f'<rect x="{lx}" y="30" width="12" height="12" rx="3" fill="{color}"/>')
        lines.append(f'<text x="{lx + 17}" y="40" font-size="11.5" fill="#1d1d1f">{algo}</text>')
        lx += 155 if algo != "Linear Regression" else 125

    for row_idx, (target_key, target_title) in enumerate(targets):
        row_rows = [r for r in results if r["target"] == target_key]
        py = start_y + row_idx * (panel_h + gap_y)
        lines.append(f'<text x="{start_x}" y="{py - 12}" font-size="14" font-weight="700" fill="#222438">{target_title}</text>')

        for col_idx, (metric_key, metric_title) in enumerate(metrics_cfg):
            px = start_x + col_idx * (panel_w + gap_x)
            lines.append(f'<rect x="{px}" y="{py}" width="{panel_w}" height="{panel_h}" rx="12" fill="#ffffff" stroke="#e2e4ec"/>')
            lines.append(f'<text x="{px + 14}" y="{py + 22}" font-size="11.5" font-weight="600" fill="#424245">{metric_title}</text>')

            vals = [r[metric_key] for r in row_rows]
            if metric_key == "r2":
                v_min = min(0.0, min(vals) * 1.1)
                v_max = 1.0
            else:
                v_min = 0.0
                v_max = max(vals) * 1.25 if max(vals) > 0 else 1.0

            chart_x = px + 22
            chart_y = py + 42
            chart_w = panel_w - 44
            chart_h = panel_h - 82
            zero_y = chart_y + chart_h * (v_max / (v_max - v_min))
            lines.append(f'<line x1="{chart_x}" y1="{zero_y:.1f}" x2="{chart_x + chart_w}" y2="{zero_y:.1f}" stroke="#cbd5e1" stroke-width="1"/>')

            bar_slot = chart_w / max(1, len(row_rows))
            bar_w = bar_slot * 0.56
            for b_idx, r in enumerate(row_rows):
                val = r[metric_key]
                bx = chart_x + b_idx * bar_slot + (bar_slot - bar_w) / 2
                by_val = chart_y + chart_h * ((v_max - val) / (v_max - v_min))
                rect_y = min(by_val, zero_y)
                rect_h = max(2.0, abs(zero_y - by_val))
                color = colors[r["algorithm"]]
                lines.append(f'<rect x="{bx:.1f}" y="{rect_y:.1f}" width="{bar_w:.1f}" height="{rect_h:.1f}" rx="5" fill="{color}"/>')
                label_y = rect_y - 5 if val >= 0 else rect_y + rect_h + 12
                lines.append(f'<text x="{bx + bar_w / 2:.1f}" y="{label_y:.1f}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#1d1d1f">{val:.4f}</text>')
                lines.append(f'<text x="{bx + bar_w / 2:.1f}" y="{chart_y + chart_h + 18:.1f}" text-anchor="middle" font-size="10" fill="#5e5e63">{short_labels[r["algorithm"]]}</text>')

    lines.append("</svg>")
    out_path.write_text("\n".join(lines), encoding="utf-8")


def run_benchmark(dataset_path: Path, output_dir: Path, prod_dir: Path) -> dict:
    if not dataset_path.exists():
        raise FileNotFoundError(f"Dataset not found: {dataset_path}")

    df = pd.read_excel(dataset_path, skiprows=2)
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values(["date", "arrival_minute_of_day"]).reset_index(drop=True)

    unique_dates = np.array(sorted(df["date"].dt.normalize().unique()))
    split_index = max(1, int(len(unique_dates) * 0.8))
    train_dates = set(unique_dates[:split_index])
    test_dates = set(unique_dates[split_index:])
    assert train_dates.isdisjoint(test_dates), "Train and test dates must not overlap!"

    train_mask = df["date"].dt.normalize().isin(train_dates)
    train_df = df.loc[train_mask].copy()
    test_df = df.loc[~train_mask].copy()

    train_period = f"{train_df['date'].min().date()} to {train_df['date'].max().date()}"
    test_period = f"{test_df['date'].min().date()} to {test_df['date'].max().date()}"

    targets_cfg = [
        {
            "target": SERVICE_TARGET,
            "numeric_features": SERVICE_NUMERIC_FEATURES,
            "categorical_features": SERVICE_CATEGORICAL_FEATURES,
            "features": SERVICE_FEATURES,
            "prod_model_path": prod_dir / "service_time_model.joblib",
            "report_key": "service_time_model",
        },
        {
            "target": WAITING_TARGET,
            "numeric_features": WAITING_NUMERIC_FEATURES,
            "categorical_features": WAITING_CATEGORICAL_FEATURES,
            "features": WAITING_FEATURES,
            "prod_model_path": prod_dir / "waiting_time_model.joblib",
            "report_key": "waiting_time_model",
        },
    ]

    eval_report_path = prod_dir / "evaluation_report.json"
    eval_report = (
        json.loads(eval_report_path.read_text(encoding="utf-8"))
        if eval_report_path.exists()
        else {}
    )

    results: list[dict] = []
    reproduction_checks: dict[str, dict] = {}
    best_by_target: dict[str, dict] = {}

    for cfg in targets_cfg:
        target = cfg["target"]
        features = cfg["features"]
        X_train, y_train = train_df[features], train_df[target]
        X_test, y_test = test_df[features], test_df[target]

        prod_metrics = _evaluate_production_model(cfg["prod_model_path"], X_test, y_test)
        reported_metrics = eval_report.get(cfg["report_key"], {}).get("metrics")

        target_rows: list[dict] = []
        for algo_name, estimator in _model_specs():
            pipeline = Pipeline(
                steps=[
                    (
                        "preprocessor",
                        _make_preprocessor(
                            cfg["numeric_features"], cfg["categorical_features"]
                        ),
                    ),
                    ("regressor", estimator),
                ]
            )
            t0 = time.perf_counter()
            pipeline.fit(X_train, y_train)
            fit_ms = (time.perf_counter() - t0) * 1000.0

            t1 = time.perf_counter()
            y_pred = pipeline.predict(X_test)
            pred_ms = (time.perf_counter() - t1) * 1000.0

            m = _metrics(y_test, y_pred)
            row = {
                "target": target,
                "algorithm": algo_name,
                "estimator_class": type(estimator).__name__,
                "mae_min": m["mae_min"],
                "rmse_min": m["rmse_min"],
                "r2": m["r2"],
                "fit_time_ms": round(fit_ms, 2),
                "predict_time_ms": round(pred_ms, 2),
                "random_seed": getattr(estimator, "random_state", None),
                "parameters": estimator.get_params(),
            }
            results.append(row)
            target_rows.append(row)

            if algo_name == "Gradient Boosting Regressor":
                reproduction_checks[target] = {
                    "benchmark_metrics": m,
                    "deployed_artifact_metrics": prod_metrics,
                    "evaluation_report_metrics": reported_metrics,
                    "matches_deployed_artifact": (prod_metrics == m)
                    if prod_metrics is not None
                    else None,
                    "matches_evaluation_report": (reported_metrics == m)
                    if reported_metrics is not None
                    else None,
                    "deltas_vs_evaluation_report": (
                        {
                            k: round(m[k] - reported_metrics[k], 4)
                            for k in ("mae_min", "rmse_min", "r2")
                        }
                        if reported_metrics
                        else None
                    ),
                }

        # Best by lowest RMSE, tie-broken by lowest MAE and highest R²
        best_row = min(
            target_rows, key=lambda r: (r["rmse_min"], r["mae_min"], -r["r2"])
        )
        best_by_target[target] = {
            "algorithm": best_row["algorithm"],
            "estimator_class": best_row["estimator_class"],
            "mae_min": best_row["mae_min"],
            "rmse_min": best_row["rmse_min"],
            "r2": best_row["r2"],
            "selection_criterion": "Lowest RMSE (tie-broken by lowest MAE, highest R²)",
        }

    output_dir.mkdir(parents=True, exist_ok=True)

    # 1. benchmark_results.csv
    csv_path = output_dir / "benchmark_results.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(
            [
                "target",
                "algorithm",
                "estimator_class",
                "mae_min",
                "rmse_min",
                "r2",
                "fit_time_ms",
                "predict_time_ms",
                "random_seed",
                "parameters_json",
            ]
        )
        for r in results:
            writer.writerow(
                [
                    r["target"],
                    r["algorithm"],
                    r["estimator_class"],
                    r["mae_min"],
                    r["rmse_min"],
                    r["r2"],
                    r["fit_time_ms"],
                    r["predict_time_ms"],
                    r["random_seed"],
                    json.dumps(r["parameters"], sort_keys=True),
                ]
            )

    # 2. benchmark_results.json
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
            "train_period": train_period,
            "test_period": test_period,
            "split_strategy": "Chronological 80/20 date-based split (zero date overlap)",
            "leakage_prevention": "Fresh ColumnTransformer preprocessor fitted inside each Pipeline on train_df only",
        },
        "feature_sets": {
            SERVICE_TARGET: SERVICE_FEATURES,
            WAITING_TARGET: WAITING_FEATURES,
        },
        "random_seed": RANDOM_SEED,
        "deployed_model_policy": "GradientBoostingRegressor remains deployed in production; benchmark outputs are experimental only.",
        "results": results,
        "reproduction_checks": reproduction_checks,
        "best_by_target": best_by_target,
    }
    json_path = output_dir / "benchmark_results.json"
    json_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    # 3. benchmark_summary.txt
    summary_lines: list[str] = [
        "IntelliQ ML Algorithm Benchmarking Summary",
        "=" * 60,
        f"Generated (UTC) : {payload['generated_at_utc']}",
        f"Environment     : Python {platform.python_version()} | scikit-learn {sklearn.__version__} | pandas {pd.__version__} | numpy {np.__version__}",
        f"Dataset         : {dataset_path.name} ({len(df)} rows)",
        f"Train Split     : {train_period} ({len(train_df)} rows)",
        f"Test Split      : {test_period} ({len(test_df)} rows)",
        "Split Strategy  : Chronological 80/20 date-based split (no random shuffle, zero overlap)",
        "Leakage Guard   : ColumnTransformer (SimpleImputer + OneHotEncoder) fitted inside each Pipeline on train only",
        f"Random Seed     : {RANDOM_SEED} (LinearRegression is deterministic)",
        "",
    ]

    for target in (SERVICE_TARGET, WAITING_TARGET):
        summary_lines.append(f"Target: {target}")
        summary_lines.append(f"Features: {', '.join(payload['feature_sets'][target])}")
        summary_lines.append("-" * 82)
        summary_lines.append(
            f"{'Algorithm':<28} {'MAE (min)':>10} {'RMSE (min)':>11} {'R²':>9} {'Fit (ms)':>10} {'Pred (ms)':>10}"
        )
        summary_lines.append("-" * 82)
        for r in results:
            if r["target"] != target:
                continue
            summary_lines.append(
                f"{r['algorithm']:<28} {r['mae_min']:>10.4f} {r['rmse_min']:>11.4f} {r['r2']:>9.4f} {r['fit_time_ms']:>10.2f} {r['predict_time_ms']:>10.2f}"
            )
        summary_lines.append("-" * 82)
        best = best_by_target[target]
        summary_lines.append(
            f"Best algorithm ({target}): {best['algorithm']} (MAE={best['mae_min']:.4f}, RMSE={best['rmse_min']:.4f}, R²={best['r2']:.4f})"
        )
        rep = reproduction_checks[target]
        summary_lines.append(
            f"GBR vs deployed .joblib exact match  : {rep['matches_deployed_artifact']} ({rep['deployed_artifact_metrics']})"
        )
        summary_lines.append(
            f"GBR vs evaluation_report.json match  : {rep['matches_evaluation_report']} (deltas={rep['deltas_vs_evaluation_report']})"
        )
        summary_lines.append("")

    summary_lines.append("Model Parameters Recorded:")
    for algo_name, estimator in _model_specs():
        summary_lines.append(f"  - {algo_name}: {json.dumps(estimator.get_params(), sort_keys=True)}")
    summary_lines.append("")
    summary_lines.append(
        "Production Note: GradientBoostingRegressor remains the deployed production model; no production artifacts were modified."
    )

    txt_path = output_dir / "benchmark_summary.txt"
    txt_path.write_text("\n".join(summary_lines) + "\n", encoding="utf-8")

    # 4. benchmark_comparison.svg
    svg_path = output_dir / "benchmark_comparison.svg"
    _write_svg_chart(results, svg_path)

    return payload


def main() -> None:
    ml_dir = Path(__file__).resolve().parents[1]
    default_dataset = Path(__file__).resolve().parents[4] / "intelliq_queue_records.xlsx"
    default_out = Path(__file__).resolve().parent

    parser = argparse.ArgumentParser(description="Run IntelliQ ML benchmarking")
    parser.add_argument("--dataset", type=Path, default=default_dataset)
    parser.add_argument("--out", type=Path, default=default_out)
    parser.add_argument("--prod-dir", type=Path, default=ml_dir)
    args = parser.parse_args()

    payload = run_benchmark(args.dataset, args.out, args.prod_dir)
    print(json.dumps(payload["best_by_target"], indent=2))
    print("\nReproduction checks:")
    print(json.dumps(payload["reproduction_checks"], indent=2))


if __name__ == "__main__":
    main()

