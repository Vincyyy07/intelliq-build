"""Reproducible training script for IntelliQ Gradient Boosting models.

Trains two leakage-free models on intelliq_queue_records.xlsx using a
chronological 80/20 date split:
1. service_time_model.joblib -> predicts service_time_min
2. waiting_time_model.joblib -> predicts waiting_time_min
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.impute import SimpleImputer
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

SERVICE_NUMERIC_FEATURES = [
    "items_count",
    "hour",
    "day_of_week",
    "is_peak_hour",
    "is_weekend",
]
SERVICE_CATEGORICAL_FEATURES = ["service_type"]
SERVICE_FEATURES = SERVICE_NUMERIC_FEATURES + SERVICE_CATEGORICAL_FEATURES
SERVICE_TARGET = "service_time_min"

WAITING_NUMERIC_FEATURES = [
    "queue_length",
    "items_count",
    "avg_service_time_min",
    "counters_open",
    "staff_available",
    "hour",
    "is_peak_hour",
    "day_of_week",
    "is_weekend",
]
WAITING_CATEGORICAL_FEATURES = ["service_type"]
WAITING_FEATURES = WAITING_NUMERIC_FEATURES + WAITING_CATEGORICAL_FEATURES
WAITING_TARGET = "waiting_time_min"


def _build_pipeline(
    numeric_features: list[str], categorical_features: list[str]
) -> Pipeline:
    preprocessor = ColumnTransformer(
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
    regressor = GradientBoostingRegressor(
        n_estimators=150,
        learning_rate=0.05,
        max_depth=3,
        random_state=42,
    )
    return Pipeline(steps=[("preprocessor", preprocessor), ("regressor", regressor)])


def _evaluate(y_true: pd.Series, y_pred: np.ndarray) -> dict[str, float]:
    mae = float(mean_absolute_error(y_true, y_pred))
    rmse = float(np.sqrt(mean_squared_error(y_true, y_pred)))
    r2 = float(r2_score(y_true, y_pred))
    return {
        "mae_min": round(mae, 4),
        "rmse_min": round(rmse, 4),
        "r2": round(r2, 4),
    }


def train_and_save(dataset_path: Path, output_dir: Path) -> dict:
    if not dataset_path.exists():
        raise FileNotFoundError(f"Dataset not found at {dataset_path}")

    df = pd.read_excel(dataset_path, skiprows=2)
    df["date"] = pd.to_datetime(df["date"])
    df = df.sort_values(["date", "arrival_minute_of_day"]).reset_index(drop=True)

    unique_dates = np.array(sorted(df["date"].dt.normalize().unique()))
    split_index = max(1, int(len(unique_dates) * 0.8))
    train_dates = set(unique_dates[:split_index])
    train_mask = df["date"].dt.normalize().isin(train_dates)

    train_df = df.loc[train_mask].copy()
    test_df = df.loc[~train_mask].copy()
    if len(test_df) == 0:
        raise ValueError("Not enough distinct dates for chronological test split.")

    # 1. Service-time model
    svc_pipeline = _build_pipeline(
        SERVICE_NUMERIC_FEATURES, SERVICE_CATEGORICAL_FEATURES
    )
    svc_pipeline.fit(train_df[SERVICE_FEATURES], train_df[SERVICE_TARGET])
    svc_pred = svc_pipeline.predict(test_df[SERVICE_FEATURES])
    svc_metrics = _evaluate(test_df[SERVICE_TARGET], svc_pred)

    # 2. Waiting-time model
    wait_pipeline = _build_pipeline(
        WAITING_NUMERIC_FEATURES, WAITING_CATEGORICAL_FEATURES
    )
    wait_pipeline.fit(train_df[WAITING_FEATURES], train_df[WAITING_TARGET])
    wait_pred = wait_pipeline.predict(test_df[WAITING_FEATURES])
    wait_metrics = _evaluate(test_df[WAITING_TARGET], wait_pred)

    output_dir.mkdir(parents=True, exist_ok=True)
    svc_path = output_dir / "service_time_model.joblib"
    wait_path = output_dir / "waiting_time_model.joblib"
    joblib.dump(svc_pipeline, svc_path)
    joblib.dump(wait_pipeline, wait_path)

    report = {
        "dataset": str(dataset_path.name),
        "total_rows": int(len(df)),
        "train_rows": int(len(train_df)),
        "test_rows": int(len(test_df)),
        "train_period": f"{train_df['date'].min().date()} to {train_df['date'].max().date()}",
        "test_period": f"{test_df['date'].min().date()} to {test_df['date'].max().date()}",
        "defaults": {
            "avg_service_time_min": round(
                float(train_df["avg_service_time_min"].median()), 2
            ),
            "counters_open": int(round(float(train_df["counters_open"].median()))),
            "staff_available": int(round(float(train_df["staff_available"].median()))),
        },
        "service_time_model": {
            "algorithm": "GradientBoostingRegressor",
            "features": SERVICE_FEATURES,
            "target": SERVICE_TARGET,
            "metrics": svc_metrics,
        },
        "waiting_time_model": {
            "algorithm": "GradientBoostingRegressor",
            "features": WAITING_FEATURES,
            "target": WAITING_TARGET,
            "metrics": wait_metrics,
        },
    }

    report_path = output_dir / "evaluation_report.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def main() -> None:
    default_dataset = (
        Path(__file__).resolve().parents[3] / "intelliq_queue_records.xlsx"
    )
    default_out = Path(__file__).resolve().parent

    parser = argparse.ArgumentParser(description="Train IntelliQ Gradient Boosting models")
    parser.add_argument("--dataset", type=Path, default=default_dataset)
    parser.add_argument("--out", type=Path, default=default_out)
    args = parser.parse_args()

    report = train_and_save(args.dataset, args.out)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
