"""Render benchmark_comparison.png from benchmark_results.json using matplotlib."""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np


def main() -> None:
    bench_dir = Path(__file__).resolve().parent
    data = json.loads((bench_dir / "benchmark_results.json").read_text(encoding="utf-8"))
    results = data["results"]

    targets = [
        ("service_time_min", "Service-Time\n(service_time_min)"),
        ("waiting_time_min", "Waiting-Time\n(waiting_time_min)"),
    ]
    metrics = [
        ("mae_min", "MAE (min)\n(lower is better)"),
        ("rmse_min", "RMSE (min)\n(lower is better)"),
        ("r2", "R² Score\n(higher is better)"),
    ]
    colors = ["#64748b", "#0ea5e9", "#5143cc"]
    short = ["Linear", "Random\nForest", "Gradient\nBoosting"]

    fig, axes = plt.subplots(2, 3, figsize=(13.5, 7.6), dpi=160)
    fig.patch.set_facecolor("#f7f8fb")
    fig.suptitle(
        "IntelliQ ML Algorithm Benchmark — Chronological 80/20 Date Split",
        fontsize=15,
        fontweight="bold",
        color="#1d1d1f",
        y=0.97,
    )
    fig.text(
        0.5,
        0.925,
        f"Train: {data['dataset']['train_period']} ({data['dataset']['train_rows']} rows)   |   "
        f"Test: {data['dataset']['test_period']} ({data['dataset']['test_rows']} rows)",
        ha="center",
        fontsize=10,
        color="#5e5e63",
    )

    for r_idx, (t_key, t_title) in enumerate(targets):
        rows = [r for r in results if r["target"] == t_key]
        for c_idx, (m_key, m_label) in enumerate(metrics):
            ax = axes[r_idx, c_idx]
            ax.set_facecolor("#ffffff")
            vals = [r[m_key] for r in rows]
            x = np.arange(len(vals))
            bars = ax.bar(x, vals, color=colors, width=0.58, edgecolor="none", zorder=3)
            ax.grid(axis="y", color="#e2e4ec", linestyle="--", linewidth=0.7, zorder=0)
            ax.set_xticks(x)
            ax.set_xticklabels(short, fontsize=9, color="#424245")
            ax.set_title(f"{m_label}", fontsize=10, fontweight="semibold", color="#222438", pad=8)
            if c_idx == 0:
                ax.set_ylabel(t_title, fontsize=10, fontweight="bold", color="#222438")

            if m_key == "r2":
                low = min(0.0, min(vals) * 1.15)
                ax.set_ylim(low, 1.08)
            else:
                ax.set_ylim(0, max(vals) * 1.28 if max(vals) > 0 else 1.0)

            for bar, val in zip(bars, vals):
                offset = 0.02 if val >= 0 else -0.05
                va = "bottom" if val >= 0 else "top"
                span = ax.get_ylim()[1] - ax.get_ylim()[0]
                ax.text(
                    bar.get_x() + bar.get_width() / 2,
                    val + offset * span,
                    f"{val:.4f}",
                    ha="center",
                    va=va,
                    fontsize=8.5,
                    fontweight="bold",
                    color="#1d1d1f",
                )
            for spine in ("top", "right"):
                ax.spines[spine].set_visible(False)
            for spine in ("left", "bottom"):
                ax.spines[spine].set_color("#cbd5e1")

    plt.tight_layout(rect=[0, 0, 1, 0.90])
    out_png = bench_dir / "benchmark_comparison.png"
    fig.savefig(out_png, facecolor="#f7f8fb")
    plt.close(fig)
    print(f"Saved {out_png}")


if __name__ == "__main__":
    main()
