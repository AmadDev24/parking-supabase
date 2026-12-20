# Model server

FastAPI service that runs the parking occupancy models from
`mall_parking_notebook.ipynb` and writes forecasts into Supabase, where the
dashboard reads them live. Setup and deployment are in [../SETUP.md](../SETUP.md).

| File | What it does |
|---|---|
| `app.py` | the server: background forecast loop + `/health`, `/run`, `/forecast`, `/predict` |
| `features.py` | `make_features` / `add_lags` from the notebook, plus calendar → feature rows |
| `train.py` | retrains Model A and Model B and writes `models/*.joblib` |
| `weather.py` | Open-Meteo hourly forecast mapped to Clear / Cloudy / Light rain / Heavy rain / Thunderstorm |
| `supa.py` | minimal PostgREST client (service-role key) |
| `data/mall_parking_hourly.csv` | the synthetic training data |
| `models/` | trained models (scikit-learn 1.10.0) and `metrics.json` |

## Two models

- **Model A (plan ahead)** uses only things known in advance: hour, day, month,
  holidays, events, school holidays, Ramadan, payday, weather forecast. It fills
  all 24 hours of `forecast_hourly`.
- **Model B (next hour)** adds lags (occupancy 1, 2, 3, 24 and 168 hours ago).
  It replaces Model A for the next hour once `occupancy_hourly` holds 7 days of
  history, which the server records itself every cycle. Until then the
  dashboard shows Model A.

Shipped test scores (synthetic data, Oct to Dec 2025, 2,000 bays): Model A MAE
45.5 cars, R² 0.986. Model B MAE 15.1 cars, R² 0.999. Real gate data will score
worse; retrain on it.

## Capacity scaling

The models predict for the capacity they were trained on (2,000 bays). The
server converts predictions to an occupancy *rate* and multiplies by the lot's
capacity in Supabase, and scales lag inputs the other way. So a 120-bay lot gets
the mall's demand *shape*. That is a stand-in: once you have a few months of
real gate data for your lot, export it hourly in the CSV's columns and run
`python train.py --csv your_data.csv --val-start ... --test-start ...`.

## How the calendar feeds the model

The server reads `calendar_events` (the Campus calendar page):

| calendar entry | model feature |
|---|---|
| kind `holiday` | `is_public_holiday`, plus `hol_<name>` when the title matches a trained holiday (e.g. "Christmas Day", "Hari Raya Aidilfitri") |
| the day before a holiday | `is_holiday_eve` |
| kind `break` | `is_school_holiday` |
| kind `event` | `is_festival_event`, plus `ev_<name>` when the title matches a trained event (e.g. "Christmas season", "11.11 sale") |
| title containing "Ramadan" | `is_ramadan` |

Payday (25th to 2nd), weekend and mall opening hours are computed. Without
calendar entries the model treats every day as ordinary and under-predicts
festive peaks, so add the year's holidays and sales on the calendar page (CSV
import works).

## API

    GET  /health                      models, last run, last error
    POST /run        X-Api-Key: ...   run one forecast cycle now
    GET  /forecast?hours=24           compute without writing
    GET  /predict?start=2026-12-24T00:00&hours=48&capacity=120
