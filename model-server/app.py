"""
Parking forecast model server.

Loads the two models trained in mall_parking_notebook.ipynb (re-created by
train.py), and every FORECAST_INTERVAL_MIN minutes:

  1. reads the lot row (capacity, current occupancy) from Supabase
  2. records the actual occupancy for the current hour in occupancy_hourly
     (Model B's lag features come from this history)
  3. reads calendar_events and an Open-Meteo weather forecast
  4. predicts the next 24 hours with Model A (plan-ahead), and the next hour
     with Model B (lags) once 7 days of history exist
  5. writes forecast_hourly (24 rows) and ai_forecast (the headline number)

The dashboard picks both up over Supabase Realtime.

Endpoints
  GET  /health                 status, last run, last error
  POST /run                    run one cycle now (X-Api-Key if MODEL_API_KEY is set)
  GET  /forecast?hours=24      compute without writing anything
  GET  /predict?start=...&hours=24&capacity=2000
                               Model A for any future window, e.g. to plan a holiday

Run locally:  uvicorn app:app --port 8000
"""
from __future__ import annotations

import os
import threading
import time
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, Header, HTTPException, Query

from features import build_future_rows, calendar_to_days, describe_day, make_features
from weather import hourly_forecast

HERE = Path(__file__).resolve().parent
MODEL_DIR = Path(os.environ.get("MODEL_DIR", HERE / "models"))
LOT_ID = os.environ.get("LOT_ID", "main")
TZ = os.environ.get("TZ_NAME", "Asia/Kuala_Lumpur")
LAT = float(os.environ.get("LAT", "3.0738"))     # Shah Alam, Selangor by default
LON = float(os.environ.get("LON", "101.5183"))
HORIZON_HOURS = int(os.environ.get("HORIZON_HOURS", "24"))
INTERVAL_MIN = float(os.environ.get("FORECAST_INTERVAL_MIN", "10"))
API_KEY = os.environ.get("MODEL_API_KEY", "")

ZONE = ZoneInfo(TZ)

MODEL_A = joblib.load(MODEL_DIR / "model_a_plan_ahead.joblib")
MODEL_B = joblib.load(MODEL_DIR / "model_b_next_hour.joblib")
MODEL_CAP = int(MODEL_A.get("capacity", 2000))

_supa = None
_state: dict[str, Any] = {"last_run": None, "last_error": None, "runs": 0, "last_model": None}
_lock = threading.Lock()


def supa():
    """Lazily create the Supabase client so /predict works without credentials."""
    global _supa
    if _supa is None:
        if not os.environ.get("SUPABASE_URL") or not (
            os.environ.get("SUPABASE_SECRET_KEY") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        ):
            raise RuntimeError("SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) are not set")
        from supa import Supa
        _supa = Supa()
    return _supa


def utc_iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


def load_calendar(start: date, end: date) -> list[dict]:
    try:
        return supa().select("calendar_events", {
            "select": "title,start_date,end_date,kind",
            "end_date": f"gte.{start.isoformat()}",
            "start_date": f"lte.{end.isoformat()}",
        })
    except Exception as exc:  # noqa: BLE001
        print(f"[calendar] unavailable ({exc}); predicting without special days")
        return []


def plan_ahead(hours: list[datetime]) -> tuple[pd.DataFrame, np.ndarray]:
    """Model A over the given local hours. Returns (rows, occupancy in model scale)."""
    first, last = hours[0].date(), hours[-1].date()
    cal = load_calendar(first - timedelta(days=1), last + timedelta(days=1))
    days = calendar_to_days(cal, first - timedelta(days=1), last + timedelta(days=1),
                            MODEL_A["top_events"], MODEL_A["top_holidays"])
    weather = hourly_forecast(LAT, LON, TZ)
    rows = build_future_rows(hours, days, weather)
    X, _, _ = make_features(rows, MODEL_A["top_events"], MODEL_A["top_holidays"])
    pred = np.clip(MODEL_A["model"].predict(X[MODEL_A["features"]]), 0, MODEL_CAP)
    return rows, pred


def next_hour_with_lags(rows: pd.DataFrame, cur_hour: datetime, now: datetime, occ_now: int,
                        cap_lot: int, cars_in_now: int, cars_out_now: int) -> float | None:
    """
    Model B for the first future row (the hour after the current one). Needs the
    last 168 hours of occupancy_hourly; returns None until that exists.
    Lot values are rescaled to the model's capacity and back.
    """
    since = cur_hour - timedelta(hours=170)
    hist = supa().select("occupancy_hourly", {
        "select": "hour,occupancy,cars_in,cars_out",
        "lot_id": f"eq.{LOT_ID}",
        "hour": f"gte.{utc_iso(since)}",
        "order": "hour.asc",
    })
    by_hour = {datetime.fromisoformat(h["hour"]).astimezone(timezone.utc): h for h in hist}

    def occ_at(h: datetime) -> float | None:
        row = by_hour.get(h.astimezone(timezone.utc))
        return None if row is None else float(row["occupancy"])

    target = cur_hour + timedelta(hours=1)  # row being predicted
    scale = MODEL_CAP / cap_lot
    lag = {1: float(occ_now)}  # end of the current hour ≈ now
    for k in (2, 3, 24, 168):
        v = occ_at(target - timedelta(hours=k))
        if v is None:
            return None
        lag[k] = v
    window = [occ_at(cur_hour - timedelta(hours=k)) for k in range(1, 24)]
    if any(v is None for v in window):
        return None
    roll24 = float(np.mean([occ_now, *window]))

    # The current hour is still in progress: extrapolate its flows to a full hour.
    elapsed = max((now - cur_hour).total_seconds() / 3600, 1 / 6)
    X, _, _ = make_features(rows.iloc[[0]], MODEL_B["top_events"], MODEL_B["top_holidays"])
    X = X.copy()
    for k, v in lag.items():
        X[f"occ_lag_{k}"] = v * scale
    X["cars_in_lag_1"] = cars_in_now / elapsed * scale
    X["cars_out_lag_1"] = cars_out_now / elapsed * scale
    X["occ_roll24_mean"] = roll24 * scale
    return float(np.clip(MODEL_B["model"].predict(X[MODEL_B["features"]])[0], 0, MODEL_CAP))


def run_cycle(write: bool = True, hours_ahead: int = HORIZON_HOURS) -> dict[str, Any]:
    db = supa()
    now = datetime.now(ZONE)
    cur_hour = now.replace(minute=0, second=0, microsecond=0)

    lots = db.select("lot", {"id": f"eq.{LOT_ID}", "select": "capacity,occupied,lot_name"})
    if not lots:
        raise RuntimeError(f"no lot row with id '{LOT_ID}' (run supabase/schema.sql)")
    cap_lot, occ_now = int(lots[0]["capacity"]), int(lots[0]["occupied"])

    hour_filter = [("lot_id", f"eq.{LOT_ID}"), ("ts", f"gte.{utc_iso(cur_hour)}")]
    cars_in = db.count("gate_events", hour_filter + [("direction", "eq.in")])
    cars_out = db.count("gate_events", hour_filter + [("direction", "eq.out")])
    if write:
        db.upsert("occupancy_hourly", {
            "lot_id": LOT_ID, "hour": utc_iso(cur_hour), "cars_in": cars_in,
            "cars_out": cars_out, "occupancy": occ_now, "capacity": cap_lot,
        }, on_conflict="lot_id,hour")

    hours = [cur_hour + timedelta(hours=i) for i in range(1, hours_ahead + 1)]
    rows, pred_a = plan_ahead(hours)
    rates = pred_a / MODEL_CAP
    models = ["model_a"] * len(hours)

    b = next_hour_with_lags(rows, cur_hour, now, occ_now, cap_lot, cars_in, cars_out)
    if b is not None:
        rates[0] = b / MODEL_CAP
        models[0] = "model_b"

    out_rows = []
    for h, rate, m in zip(hours, rates, models):
        occ = int(round(rate * cap_lot))
        out_rows.append({
            "lot_id": LOT_ID,
            "target_hour": utc_iso(h),
            "predicted_occupied": occ,
            "predicted_free": max(0, cap_lot - occ),
            "occupancy_rate": round(float(rate), 4),
            "model": m,
            "generated_at": utc_iso(now),
        })

    first = out_rows[0]
    bundle = MODEL_B if models[0] == "model_b" else MODEL_A
    target_time = hours[0] + timedelta(hours=1)  # occupancy at the END of that hour
    headline = {
        "lot_id": LOT_ID,
        "predicted_free_bays": first["predicted_free"],
        "predicted_occupied": first["predicted_occupied"],
        "horizon_minutes": int(round((target_time - now).total_seconds() / 60)),
        "day_context": describe_day(rows.iloc[0]),
        "model_name": "Model B (next hour, lags)" if models[0] == "model_b" else "Model A (plan ahead)",
        "model_accuracy": round(bundle["metrics"]["r2"], 4),
        "mae": round(bundle["metrics"]["mae"] * cap_lot / MODEL_CAP, 2),
        "capacity": cap_lot,
        "target_time": utc_iso(target_time),
        "updated_at": utc_iso(now),
    }

    if write:
        db.upsert("forecast_hourly", out_rows, on_conflict="lot_id,target_hour")
        db.upsert("ai_forecast", headline, on_conflict="lot_id")
        db.delete("forecast_hourly", {"lot_id": f"eq.{LOT_ID}",
                                      "target_hour": f"lt.{utc_iso(cur_hour - timedelta(hours=2))}"})

    _state["last_model"] = models[0]
    return {"headline": headline, "hourly": out_rows}


def _loop() -> None:
    while True:
        try:
            with _lock:
                run_cycle(write=True)
            _state.update(last_run=datetime.now(timezone.utc).isoformat(), last_error=None,
                          runs=_state["runs"] + 1)
            print(f"[forecast] wrote forecast ({_state['last_model']})")
        except Exception as exc:  # noqa: BLE001 - keep the loop alive
            _state["last_error"] = f"{type(exc).__name__}: {exc}"
            print(f"[forecast] cycle failed: {_state['last_error']}")
        time.sleep(max(1.0, INTERVAL_MIN) * 60)


@asynccontextmanager
async def lifespan(_: FastAPI):
    if INTERVAL_MIN > 0 and os.environ.get("SUPABASE_URL"):
        threading.Thread(target=_loop, daemon=True, name="forecast-loop").start()
    else:
        print("[forecast] background loop off (set SUPABASE_URL and FORECAST_INTERVAL_MIN > 0)")
    yield


app = FastAPI(title="Parking forecast model server", lifespan=lifespan)


@app.get("/health")
def health():
    return {
        "ok": True,
        "lot_id": LOT_ID,
        "model_capacity": MODEL_CAP,
        "models": {"a": MODEL_A["metrics"], "b": MODEL_B["metrics"]},
        "trained_on": MODEL_A.get("trained_on"),
        "interval_min": INTERVAL_MIN,
        **_state,
    }


@app.post("/run")
def run_now(x_api_key: str | None = Header(default=None)):
    if API_KEY and x_api_key != API_KEY:
        raise HTTPException(status_code=401, detail="bad or missing X-Api-Key")
    try:
        with _lock:
            result = run_cycle(write=True)
        _state.update(last_run=datetime.now(timezone.utc).isoformat(), last_error=None,
                      runs=_state["runs"] + 1)
        return {"ok": True, **result["headline"]}
    except Exception as exc:  # noqa: BLE001
        _state["last_error"] = f"{type(exc).__name__}: {exc}"
        raise HTTPException(status_code=500, detail=_state["last_error"]) from exc


@app.get("/forecast")
def forecast(hours: int = Query(24, ge=1, le=72)):
    try:
        return run_cycle(write=False, hours_ahead=hours)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail=f"{type(exc).__name__}: {exc}") from exc


@app.get("/predict")
def predict(start: str | None = None, hours: int = Query(24, ge=1, le=24 * 14),
            capacity: int = Query(MODEL_CAP, ge=1)):
    """Model A for any window. start is local time, e.g. 2026-12-24T00:00 (default: next hour)."""
    if start:
        s = datetime.fromisoformat(start)
        s = s.replace(tzinfo=ZONE) if s.tzinfo is None else s.astimezone(ZONE)
    else:
        s = datetime.now(ZONE).replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    s = s.replace(minute=0, second=0, microsecond=0)
    hrs = [s + timedelta(hours=i) for i in range(hours)]
    rows, pred = plan_ahead(hrs)
    out = []
    for h, p, (_, r) in zip(hrs, pred, rows.iterrows()):
        occ = int(round(p / MODEL_CAP * capacity))
        out.append({"hour": h.isoformat(), "predicted_occupied": occ,
                    "predicted_free": max(0, capacity - occ), "occupancy_rate": round(float(p / MODEL_CAP), 4),
                    "context": describe_day(r)})
    return {"capacity": capacity, "model": "model_a", "rows": out}
