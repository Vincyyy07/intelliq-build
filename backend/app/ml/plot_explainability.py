"""Render high-resolution explainability PNG charts from explainability_data.json."""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

BG = "#f7f8fb"
CARD = "#ffffff"
PRIMARY = "#5143cc"
SKY = "#0ea5e9"
SLATE = "#64748b"
AMBER = "#d97706"
GRID = "#e2e4ec"
INK = "#1d1d1f"
MUTED = "#5e5e63"


def _style_ax(ax: plt.Axes) -> None:
    ax.set_facecolor(CARD)
    ax.grid(color=GRID, linestyle="--", linewidth=0.7, zorder=0)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["left"].set_color("#cbd5e1")
    ax.spines["bottom"].set_color("#cbd5e1")


def _plot_feature_importance(model: dict, color: str, out_path: Path, title: str) -> None:
    items = list(reversed(model["feature_importance_aggregated"]))
    labels = [d["feature"] for d in items]
    vals = [d["importance"] for d in items]

    fig, ax = plt.subplots(figsize=(9.5, 5.4), dpi=180)
    fig.patch.set_facecolor(BG)
    _style_ax(ax)
    bars = ax.barh(labels, vals, color=color, height=0.62, zorder=3)
    ax.set_title(title, fontsize=13.5, fontweight="bold", color=INK, pad=12)
    ax.set_xlabel("Aggregated Gini / Impurity Feature Importance (fraction, sums to 1.0)", fontsize=10, color=MUTED)
    ax.set_ylabel("Input Feature", fontsize=10, color=MUTED)
    ax.set_xlim(0, max(vals) * 1.22 if max(vals) > 0 else 1.0)
    for bar, val in zip(bars, vals):
        ax.text(
            val + max(vals) * 0.015,
            bar.get_y() + bar.get_height() / 2,
            f"{val:.4f}",
            va="center",
            fontsize=8.5,
            fontweight="bold",
            color=INK,
        )
    plt.tight_layout()
    fig.savefig(out_path, facecolor=BG)
    plt.close(fig)


def _plot_permutation_both(svc: dict, wait: dict, out_path: Path, test_period: str, n_repeats: int) -> None:
    fig, axes = plt.subplots(1, 2, figsize=(13.6, 5.8), dpi=180)
    fig.patch.set_facecolor(BG)
    fig.suptitle(
        f"Permutation Feature Importance — Both Models (n_repeats={n_repeats}, {test_period})",
        fontsize=14,
        fontweight="bold",
        color=INK,
        y=0.97,
    )

    for ax, model, color, subtitle in (
        (axes[0], svc, PRIMARY, "Service-Time Model (service_time_min)"),
        (axes[1], wait, SKY, "Waiting-Time Model (waiting_time_min)"),
    ):
        _style_ax(ax)
        items = list(reversed(model["permutation_importance"]))
        labels = [d["feature"] for d in items]
        means = [d["importance_mean_mae"] for d in items]
        stds = [d["importance_std_mae"] for d in items]
        ax.barh(labels, means, xerr=stds, color=color, height=0.62, capsize=3, error_kw={"ecolor": "#334155", "lw": 1.0}, zorder=3)
        ax.axvline(0, color="#94a3b8", linewidth=1.0, zorder=2)
        ax.set_title(subtitle, fontsize=11.5, fontweight="bold", color=INK, pad=10)
        ax.set_xlabel("Increase in MAE When Shuffled (minutes)", fontsize=9.8, color=MUTED)
        ax.set_ylabel("Input Feature", fontsize=9.8, color=MUTED)
        span = max(abs(max(means)) + max(stds), 0.1)
        ax.set_xlim(min(0, min(means) - max(stds)) - 0.04 * span, max(means) + max(stds) + 0.18 * span)
        for y_idx, (m_val, s_val) in enumerate(zip(means, stds)):
            ax.text(
                max(m_val + s_val, 0) + 0.015 * span,
                y_idx,
                f"{m_val:.4f}",
                va="center",
                fontsize=8,
                fontweight="bold",
                color=INK,
            )

    plt.tight_layout(rect=[0, 0, 1, 0.92])
    fig.savefig(out_path, facecolor=BG)
    plt.close(fig)


def _plot_actual_vs_predicted(model: dict, color: str, out_path: Path, title: str, unit: str = "min") -> None:
    y_true = np.array(model["y_test"], dtype=float)
    y_pred = np.array(model["y_pred"], dtype=float)
    m = model["overall_metrics"]

    fig, ax = plt.subplots(figsize=(7.6, 6.4), dpi=180)
    fig.patch.set_facecolor(BG)
    _style_ax(ax)

    lo = min(float(y_true.min()), float(y_pred.min()))
    hi = max(float(y_true.max()), float(y_pred.max()))
    pad = (hi - lo) * 0.05
    ax.plot([lo - pad, hi + pad], [lo - pad, hi + pad], color="#ef4444", linestyle="--", linewidth=1.4, label="Ideal (Actual = Predicted)", zorder=2)
    ax.scatter(y_true, y_pred, s=28, alpha=0.68, color=color, edgecolors="#ffffff", linewidths=0.35, zorder=3, label=f"Test samples (n={m['n']})")
    ax.set_xlim(lo - pad, hi + pad)
    ax.set_ylim(lo - pad, hi + pad)
    ax.set_title(title, fontsize=13, fontweight="bold", color=INK, pad=12)
    ax.set_xlabel(f"Actual Value ({unit})", fontsize=10.5, color=MUTED)
    ax.set_ylabel(f"Predicted Value ({unit})", fontsize=10.5, color=MUTED)
    ax.legend(loc="upper left", frameon=True, facecolor="#ffffff", edgecolor=GRID, fontsize=9)

    metrics_box = f"MAE = {m['mae_min']:.4f} {unit}\nRMSE = {m['rmse_min']:.4f} {unit}\nR² = {m['r2']:.4f}"
    ax.text(
        0.96,
        0.06,
        metrics_box,
        transform=ax.transAxes,
        ha="right",
        va="bottom",
        fontsize=9.2,
        bbox={"boxstyle": "round,pad=0.45", "facecolor": "#ffffff", "edgecolor": "#cbd5e1", "alpha": 0.94},
    )
    plt.tight_layout()
    fig.savefig(out_path, facecolor=BG)
    plt.close(fig)


def _plot_residual_distribution(svc: dict, wait: dict, out_path: Path, test_period: str) -> None:
    fig, axes = plt.subplots(1, 2, figsize=(13.2, 5.4), dpi=180)
    fig.patch.set_facecolor(BG)
    fig.suptitle(
        f"Residual Distribution (Actual − Predicted) — Held-Out Test Set ({test_period})",
        fontsize=13.5,
        fontweight="bold",
        color=INK,
        y=0.97,
    )

    for ax, model, color, subtitle in (
        (axes[0], svc, PRIMARY, "Service-Time Model (service_time_min)"),
        (axes[1], wait, SKY, "Waiting-Time Model (waiting_time_min)"),
    ):
        _style_ax(ax)
        resid = np.array(model["residuals"], dtype=float)
        m = model["overall_metrics"]
        ax.hist(resid, bins=26, color=color, alpha=0.82, edgecolor="#ffffff", linewidth=0.6, zorder=3)
        ax.axvline(0.0, color="#ef4444", linestyle="--", linewidth=1.3, label="Zero error (0.00 min)", zorder=4)
        ax.axvline(m["mean_residual_min"], color="#0f172a", linestyle="-", linewidth=1.3, label=f"Mean = {m['mean_residual_min']:+.4f} min", zorder=4)
        ax.set_title(subtitle, fontsize=11.5, fontweight="bold", color=INK, pad=10)
        ax.set_xlabel("Residual: Actual − Predicted (minutes)", fontsize=10, color=MUTED)
        ax.set_ylabel("Sample Count", fontsize=10, color=MUTED)
        ax.legend(loc="upper right", frameon=True, facecolor="#ffffff", edgecolor=GRID, fontsize=8.5)

    plt.tight_layout(rect=[0, 0, 1, 0.91])
    fig.savefig(out_path, facecolor=BG)
    plt.close(fig)


def _plot_residuals_vs_predicted(svc: dict, wait: dict, out_path: Path, test_period: str) -> None:
    fig, axes = plt.subplots(1, 2, figsize=(13.2, 5.4), dpi=180)
    fig.patch.set_facecolor(BG)
    fig.suptitle(
        f"Residuals vs. Predicted Values — Held-Out Test Set ({test_period})",
        fontsize=13.5,
        fontweight="bold",
        color=INK,
        y=0.97,
    )

    for ax, model, color, subtitle in (
        (axes[0], svc, PRIMARY, "Service-Time Model (service_time_min)"),
        (axes[1], wait, SKY, "Waiting-Time Model (waiting_time_min)"),
    ):
        _style_ax(ax)
        y_pred = np.array(model["y_pred"], dtype=float)
        resid = np.array(model["residuals"], dtype=float)
        ax.axhline(0.0, color="#ef4444", linestyle="--", linewidth=1.3, zorder=2, label="Zero residual")
        ax.scatter(y_pred, resid, s=26, alpha=0.68, color=color, edgecolors="#ffffff", linewidths=0.35, zorder=3)
        ax.set_title(subtitle, fontsize=11.5, fontweight="bold", color=INK, pad=10)
        ax.set_xlabel("Predicted Value (minutes)", fontsize=10, color=MUTED)
        ax.set_ylabel("Residual: Actual − Predicted (minutes)", fontsize=10, color=MUTED)
        ax.legend(loc="upper left", frameon=True, facecolor="#ffffff", edgecolor=GRID, fontsize=8.5)

    plt.tight_layout(rect=[0, 0, 1, 0.91])
    fig.savefig(out_path, facecolor=BG)
    plt.close(fig)


def _plot_error_by_product_range(svc: dict, wait: dict, out_path: Path, test_period: str) -> None:
    labels = [f"{d['range_label']} items\n(n={d['n']})" for d in svc["error_by_product_range"]]
    x = np.arange(len(labels))
    w = 0.36

    fig, axes = plt.subplots(1, 2, figsize=(13.2, 5.5), dpi=180)
    fig.patch.set_facecolor(BG)
    fig.suptitle(
        f"Prediction Error Across Product-Count Ranges ({test_period})",
        fontsize=13.5,
        fontweight="bold",
        color=INK,
        y=0.97,
    )

    for ax, model, subtitle in (
        (axes[0], svc, "Service-Time Model (service_time_min)"),
        (axes[1], wait, "Waiting-Time Model (waiting_time_min)"),
    ):
        _style_ax(ax)
        maes = [d["mae_min"] for d in model["error_by_product_range"]]
        rmses = [d["rmse_min"] for d in model["error_by_product_range"]]
        b1 = ax.bar(x - w / 2, maes, width=w, color=PRIMARY, label="MAE (min)", zorder=3)
        b2 = ax.bar(x + w / 2, rmses, width=w, color=SKY, label="RMSE (min)", zorder=3)
        ax.set_xticks(x)
        ax.set_xticklabels(labels, fontsize=9, color=INK)
        ax.set_ylim(0, max(rmses) * 1.28)
        ax.set_title(subtitle, fontsize=11.5, fontweight="bold", color=INK, pad=10)
        ax.set_xlabel("Product-Count Range (items)", fontsize=10, color=MUTED)
        ax.set_ylabel("Error (minutes)", fontsize=10, color=MUTED)
        ax.legend(loc="upper left", frameon=True, facecolor="#ffffff", edgecolor=GRID, fontsize=8.8)
        for bars in (b1, b2):
            for bar in bars:
                v = bar.get_height()
                ax.text(bar.get_x() + bar.get_width() / 2, v + max(rmses) * 0.02, f"{v:.3f}", ha="center", va="bottom", fontsize=7.8, fontweight="bold", color=INK)

    plt.tight_layout(rect=[0, 0, 1, 0.91])
    fig.savefig(out_path, facecolor=BG)
    plt.close(fig)


def _plot_error_peak_vs_non_peak(svc: dict, wait: dict, out_path: Path, test_period: str) -> None:
    labels = [f"{d['period']}\n(n={d['n']})" for d in svc["error_by_peak"]]
    x = np.arange(len(labels))
    w = 0.34

    fig, axes = plt.subplots(1, 2, figsize=(12.2, 5.4), dpi=180)
    fig.patch.set_facecolor(BG)
    fig.suptitle(
        f"Prediction Error: Non-Peak vs. Peak Periods ({test_period})",
        fontsize=13.5,
        fontweight="bold",
        color=INK,
        y=0.97,
    )

    for ax, model, subtitle in (
        (axes[0], svc, "Service-Time Model (service_time_min)"),
        (axes[1], wait, "Waiting-Time Model (waiting_time_min)"),
    ):
        _style_ax(ax)
        maes = [d["mae_min"] for d in model["error_by_peak"]]
        rmses = [d["rmse_min"] for d in model["error_by_peak"]]
        b1 = ax.bar(x - w / 2, maes, width=w, color=PRIMARY, label="MAE (min)", zorder=3)
        b2 = ax.bar(x + w / 2, rmses, width=w, color=AMBER, label="RMSE (min)", zorder=3)
        ax.set_xticks(x)
        ax.set_xticklabels(labels, fontsize=9.8, color=INK)
        ax.set_ylim(0, max(rmses) * 1.28)
        ax.set_title(subtitle, fontsize=11.5, fontweight="bold", color=INK, pad=10)
        ax.set_xlabel("Operating Period", fontsize=10, color=MUTED)
        ax.set_ylabel("Error (minutes)", fontsize=10, color=MUTED)
        ax.legend(loc="upper left", frameon=True, facecolor="#ffffff", edgecolor=GRID, fontsize=8.8)
        for bars in (b1, b2):
            for bar in bars:
                v = bar.get_height()
                ax.text(bar.get_x() + bar.get_width() / 2, v + max(rmses) * 0.02, f"{v:.4f}", ha="center", va="bottom", fontsize=8.2, fontweight="bold", color=INK)

    plt.tight_layout(rect=[0, 0, 1, 0.91])
    fig.savefig(out_path, facecolor=BG)
    plt.close(fig)


def main() -> None:
    out_dir = Path(__file__).resolve().parent / "outputs"
    data = json.loads((out_dir / "explainability_data.json").read_text(encoding="utf-8"))
    svc = data["models"]["service_time"]
    wait = data["models"]["waiting_time"]
    test_period = data["dataset"]["test_period"]
    n_repeats = data["permutation_config"]["n_repeats"]

    _plot_feature_importance(
        svc, PRIMARY, out_dir / "01_service_time_feature_importance.png",
        "Service-Time Model — Impurity Feature Importance",
    )
    _plot_feature_importance(
        wait, SKY, out_dir / "02_waiting_time_feature_importance.png",
        "Waiting-Time Model — Impurity Feature Importance",
    )
    _plot_permutation_both(
        svc, wait, out_dir / "03_permutation_importance_both.png", test_period, n_repeats,
    )
    _plot_actual_vs_predicted(
        svc, PRIMARY, out_dir / "04_service_time_actual_vs_predicted.png",
        f"Service-Time Prediction: Actual vs. Predicted\nHeld-Out Test Set ({test_period})",
    )
    _plot_actual_vs_predicted(
        wait, SKY, out_dir / "05_waiting_time_actual_vs_predicted.png",
        f"Waiting-Time Prediction: Actual vs. Predicted\nHeld-Out Test Set ({test_period})",
    )
    _plot_residual_distribution(
        svc, wait, out_dir / "06_residual_distribution_both.png", test_period,
    )
    _plot_residuals_vs_predicted(
        svc, wait, out_dir / "07_residuals_vs_predicted_both.png", test_period,
    )
    _plot_error_by_product_range(
        svc, wait, out_dir / "08_error_by_product_count_range.png", test_period,
    )
    _plot_error_peak_vs_non_peak(
        svc, wait, out_dir / "09_error_peak_vs_non_peak.png", test_period,
    )
    print("Generated all 9 high-resolution PNG charts in", out_dir)


if __name__ == "__main__":
    main()
