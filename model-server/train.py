"""
Train Model A (plan-ahead) and Model B (next-hour, with lags) exactly as in
mall_parking_notebook.ipynb, and save them to models/ for app.py.

    python train.py                       # uses data/mall_parking_hourly.csv
    python train.py --csv path/to/your_real_gate_log_hourly.csv

The CSV must have the same columns as mall_parking_hourly.csv. Rerun this when
you have real gate data: the shipped models are trained on synthetic data.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

from features import add_lags, make_features

HERE = Path(__file__).resolve().parent


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", default=str(HERE / "data" / "mall_parking_hourly.csv"))
    ap.add_argument("--out", default=str(HERE / "models"))
    ap.add_argument("--val-start", default="2025-07-01")
    ap.add_argument("--test-start", default="2025-10-01")
    ap.add_argument("--no-tune", action="store_true", help="skip the 9-fit grid search")
    args = ap.parse_args()

    df = pd.read_csv(args.csv, parse_dates=["timestamp", "date"]).sort_values("timestamp").reset_index(drop=True)
    capacity = int(df["capacity"].iloc[0])
    X_base, top_events, top_holidays = make_features(df)
    X_lag = add_lags(X_base, df)
    y = df["occupancy"]

    ts = df["timestamp"]
    first_full_week = ts.min() + pd.Timedelta(days=7)
    train_m = (ts >= first_full_week) & (ts < args.val_start)
    val_m = (ts >= args.val_start) & (ts < args.test_start)
    test_m = ts >= args.test_start
    print({k: int(v.sum()) for k, v in {"train": train_m, "val": val_m, "test": test_m}.items()})

    params = dict(max_iter=600, learning_rate=0.05, max_leaf_nodes=63, min_samples_leaf=20,
                  l2_regularization=1.0, early_stopping=False, random_state=42)
    if not args.no_tune:
        best = None
        for lr in (0.03, 0.05, 0.1):
            for leaves in (31, 63, 127):
                m = HistGradientBoostingRegressor(**{**params, "learning_rate": lr, "max_leaf_nodes": leaves})
                m.fit(X_base[train_m], y[train_m])
                mae = mean_absolute_error(y[val_m], np.clip(m.predict(X_base[val_m]), 0, capacity))
                print(f"  lr={lr} leaves={leaves} val MAE={mae:.2f}")
                if best is None or mae < best[0]:
                    best = (mae, lr, leaves)
        params = {**params, "learning_rate": best[1], "max_leaf_nodes": best[2]}
        print("best:", params)

    trval_m = train_m | val_m
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    report = {}
    for name, X, fname in [("model_a", X_base, "model_a_plan_ahead.joblib"),
                           ("model_b", X_lag, "model_b_next_hour.joblib")]:
        model = HistGradientBoostingRegressor(**params).fit(X[trval_m], y[trval_m])
        pred = np.clip(model.predict(X[test_m]), 0, capacity)
        metrics = {
            "mae": float(mean_absolute_error(y[test_m], pred)),
            "rmse": float(np.sqrt(mean_squared_error(y[test_m], pred))),
            "r2": float(r2_score(y[test_m], pred)),
        }
        report[name] = metrics
        joblib.dump({
            "model": model,
            "features": list(X.columns),
            "top_events": top_events,
            "top_holidays": top_holidays,
            "capacity": capacity,
            "metrics": metrics,
            "params": params,
            "trained_on": str(Path(args.csv).name),
        }, out / fname)
        print(f"{name}: test MAE {metrics['mae']:.1f} cars, R2 {metrics['r2']:.3f} -> {out / fname}")

    (out / "metrics.json").write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
