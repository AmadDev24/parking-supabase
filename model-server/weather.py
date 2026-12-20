"""
Hourly weather forecast from Open-Meteo (free, no key), mapped onto the five
labels the model was trained on. Model A was trained with *observed* weather;
in production the only thing known in advance is a forecast, so that is what
goes in (see the notebook's notes).
"""
from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

import httpx


def wmo_to_label(code: int | None) -> str:
    if code is None:
        return "Cloudy"
    if code in (0, 1):
        return "Clear"
    if code in (95, 96, 99):
        return "Thunderstorm"
    if code in (63, 65, 66, 67, 81, 82):
        return "Heavy rain"
    if code in (51, 53, 55, 56, 57, 61, 80):
        return "Light rain"
    return "Cloudy"


def hourly_forecast(lat: float, lon: float, tz: str, days: int = 3) -> dict[datetime, str]:
    """{local naive-free tz-aware hour -> label}. Returns {} on any error (caller defaults to Cloudy)."""
    try:
        r = httpx.get("https://api.open-meteo.com/v1/forecast", timeout=10, params={
            "latitude": lat, "longitude": lon, "hourly": "weather_code",
            "timezone": tz, "forecast_days": days,
        })
        r.raise_for_status()
        h = r.json()["hourly"]
        zone = ZoneInfo(tz)
        return {datetime.fromisoformat(t).replace(tzinfo=zone): wmo_to_label(c)
                for t, c in zip(h["time"], h["weather_code"])}
    except Exception as exc:  # noqa: BLE001 - weather is optional
        print(f"[weather] forecast unavailable ({exc}); assuming Cloudy")
        return {}
