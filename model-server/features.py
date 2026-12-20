"""
Feature engineering shared by train.py and app.py.

make_features() and add_lags() are copied from mall_parking_notebook.ipynb so the
server builds exactly the columns the models were trained on. build_future_rows()
creates the CSV-shaped rows the notebook expects, for hours that have not
happened yet, from the calendar_events table and a weather forecast.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd

WEATHER_CODES = {"Clear": 0, "Cloudy": 1, "Light rain": 2, "Heavy rain": 3, "Thunderstorm": 4}
RAINY = {"Light rain", "Heavy rain", "Thunderstorm"}


# --------------------------------------------------------------------------
# From the notebook (keep in sync)
# --------------------------------------------------------------------------
def make_features(data: pd.DataFrame, top_events: list[str] | None = None, top_holidays: list[str] | None = None):
    X = pd.DataFrame(index=data.index)
    ts = data["timestamp"]
    X["hour"] = data["hour"]
    X["hour_sin"] = np.sin(2 * np.pi * data["hour"] / 24)
    X["hour_cos"] = np.cos(2 * np.pi * data["hour"] / 24)
    X["dow"] = data["day_of_week_num"]
    X["is_weekend"] = data["is_weekend"]
    X["month"] = data["month"]
    X["day_of_year"] = ts.dt.dayofyear
    X["day_of_month"] = ts.dt.day
    X["year"] = ts.dt.year
    X["mall_open"] = data["mall_open"]
    for c in ["is_public_holiday", "is_holiday_eve", "is_school_holiday", "is_ramadan",
              "is_festival_event", "is_payday_period", "is_raining"]:
        X[c] = data[c]
    X["weather_code"] = data["weather"].map(WEATHER_CODES)

    ev = data["event_name"].fillna("")
    if top_events is None:
        top_events = ev.str.split("; ").explode().loc[lambda s: s != ""].value_counts().index.tolist()
    for e in top_events:
        X["ev_" + e] = ev.str.split("; ").apply(lambda lst: e in lst).astype(int)
    hn = data["holiday_name"].fillna("")
    if top_holidays is None:
        top_holidays = hn.loc[hn != ""].value_counts().index.tolist()
    for h in top_holidays:
        X["hol_" + h] = (hn == h).astype(int)
    X.columns = X.columns.str.replace(r"[^0-9a-zA-Z_]+", "_", regex=True)
    return X, top_events, top_holidays


def add_lags(X: pd.DataFrame, data: pd.DataFrame):
    X = X.copy()
    for lag in [1, 2, 3, 24, 168]:
        X[f"occ_lag_{lag}"] = data["occupancy"].shift(lag)
    X["cars_in_lag_1"] = data["cars_in"].shift(1)
    X["cars_out_lag_1"] = data["cars_out"].shift(1)
    X["occ_roll24_mean"] = data["occupancy"].shift(1).rolling(24).mean()
    return X


LAG_COLUMNS = ["occ_lag_1", "occ_lag_2", "occ_lag_3", "occ_lag_24", "occ_lag_168",
               "cars_in_lag_1", "cars_out_lag_1", "occ_roll24_mean"]


# --------------------------------------------------------------------------
# Future rows from the app's calendar
# --------------------------------------------------------------------------
@dataclass
class DayInfo:
    holiday_name: str = ""
    is_school_holiday: int = 0
    is_ramadan: int = 0
    events: list[str] = field(default_factory=list)


def _match(title: str, known: list[str]) -> str:
    """Map a calendar title onto a name the model was trained on, if one fits."""
    t = title.strip().lower()
    for k in known:
        if k.lower() == t:
            return k
    for k in sorted(known, key=len, reverse=True):  # "Hari Raya Aidilfitri (Day 2)" before "Hari Raya Aidilfitri"
        if k.lower() in t or t in k.lower():
            return k
    return title.strip()


def calendar_to_days(calendar: list[dict], start: date, end: date,
                     top_events: list[str], top_holidays: list[str]) -> dict[date, DayInfo]:
    """
    calendar rows: {title, start_date, end_date, kind} from Supabase.
      kind 'holiday' -> public holiday       kind 'break' -> school holiday
      kind 'event'   -> festival/sale event  title containing 'ramadan' -> Ramadan
    """
    days: dict[date, DayInfo] = {}
    d = start
    while d <= end:
        days[d] = DayInfo()
        d += timedelta(days=1)

    for row in calendar:
        try:
            s = date.fromisoformat(str(row["start_date"])[:10])
            e = date.fromisoformat(str(row.get("end_date") or row["start_date"])[:10])
        except (KeyError, ValueError):
            continue
        kind = (row.get("kind") or "event").lower()
        title = row.get("title") or ""
        cur = max(s, start)
        while cur <= min(e, end):
            info = days[cur]
            if "ramadan" in title.lower():
                info.is_ramadan = 1
            elif kind == "holiday":
                info.holiday_name = info.holiday_name or _match(title, top_holidays)
            elif kind == "break":
                info.is_school_holiday = 1
            elif kind == "event":
                info.events.append(_match(title, top_events))
            cur += timedelta(days=1)
    return days


def build_future_rows(hours: list[datetime], days: dict[date, DayInfo],
                      weather: dict[datetime, str]) -> pd.DataFrame:
    """CSV-shaped rows (same columns as mall_parking_hourly.csv) for the given local hours."""
    rows = []
    for ts in hours:
        d = ts.date()
        info = days.get(d, DayInfo())
        tomorrow = days.get(d + timedelta(days=1), DayInfo())
        w = weather.get(ts, "Cloudy")
        rows.append({
            "timestamp": pd.Timestamp(ts.replace(tzinfo=None)),
            "hour": ts.hour,
            "day_of_week_num": ts.weekday(),
            "is_weekend": int(ts.weekday() >= 5),
            "month": ts.month,
            "mall_open": int(10 <= ts.hour < 22),
            "is_public_holiday": int(bool(info.holiday_name)),
            "holiday_name": info.holiday_name or np.nan,
            "is_holiday_eve": int(bool(tomorrow.holiday_name) and not info.holiday_name),
            "is_school_holiday": info.is_school_holiday,
            "is_ramadan": info.is_ramadan,
            "is_festival_event": int(bool(info.events)),
            "event_name": "; ".join(info.events) if info.events else np.nan,
            "is_payday_period": int(ts.day >= 25 or ts.day <= 2),
            "weather": w,
            "is_raining": int(w in RAINY),
        })
    df = pd.DataFrame(rows)
    df["timestamp"] = pd.to_datetime(df["timestamp"])
    return df


def describe_day(row: pd.Series) -> str:
    parts = ["Weekend" if row["is_weekend"] else "Weekday"]
    if isinstance(row.get("holiday_name"), str):
        parts.append(row["holiday_name"])
    if isinstance(row.get("event_name"), str):
        parts.append(row["event_name"])
    if row.get("is_school_holiday"):
        parts.append("school holiday")
    if row.get("is_ramadan"):
        parts.append("Ramadan")
    if row.get("weather") in RAINY:
        parts.append(str(row["weather"]).lower())
    return " · ".join(parts)
