# Setup: Vercel + Supabase + model server

This fork runs the parking dashboard on **Vercel**, keeps all data in
**Supabase** (Postgres, Auth, Realtime), and gets its forecasts from the
**model server** in `model-server/`, which runs the occupancy models from
`mall_parking_notebook.ipynb`.

```
  ESP32 gate board ──POST /api/ingest──►  Vercel Function ──ingest_board()──┐
                    (X-Device-Key)                                         ▼
  Browser (Vite app on Vercel) ◄──── Realtime ────────────────────  Supabase Postgres
        │  Google sign-in (Supabase Auth)                                  ▲
        └── reads/writes under Row Level Security                          │
                                                                           │
  model-server (FastAPI, Docker) ──every 10 min: read lot + calendar,──────┘
                                   write ai_forecast + forecast_hourly
```

You need: a GitHub account (this repo), a Vercel account, a Supabase account,
a Google Cloud project (for Google sign-in), and somewhere to run a Docker
container or a Python process for the model server.

Total time: about 45 minutes.

---

## 1. Create the Supabase project

Pick **one** of these.

**A. Through Vercel (recommended, sets the env vars for you).** Do step 3 first
(import the repo into Vercel), then in the Vercel project open
**Storage → Create Database → Supabase**, choose region **Singapore
(ap-southeast-1)**, and connect it to the project. Vercel adds
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
`SUPABASE_URL`, `SUPABASE_SECRET_KEY` and others. The app reads those names
directly. Then come back here for step 2.

**B. Directly at supabase.com.** Create a project in region **Southeast Asia
(Singapore)**. You will copy the URL and keys into Vercel by hand in step 3.

Either way, keep these from **Project Settings → API Keys** (and **Data API** for the URL):

| Value | Looks like | Used by |
|---|---|---|
| Project URL | `https://abcd1234.supabase.co` | browser, Vercel Functions, model server |
| Publishable key | `sb_publishable_...` (or legacy `anon` JWT) | browser only |
| Secret key | `sb_secret_...` (or legacy `service_role` JWT) | Vercel Functions and model server only. **Never in the browser.** |

## 2. Run the SQL

1. Open `supabase/schema.sql` from this repo.
2. In section 1, change the two domain lists if your Google Workspace domains are
   not `unimap.edu.my` (staff → officer) and `studentmail.unimap.edu.my`
   (students). Everyone else who signs in becomes a visitor.
3. Supabase → **SQL Editor → New query**, paste the whole file, **Run**.
   You should see "Success. No rows returned". It is safe to run again later.

It creates the tables, the sign-up trigger, the occupancy triggers, Row Level
Security policies, the Realtime publication and seed rows (one lot called
`main` with 120 bays, default page grants, two calendar entries).

Check: **Table Editor → lot** has one row, `id = main`.

## 3. Deploy the web app on Vercel

1. vercel.com → **Add New → Project** → import `AmadDev24/parking-supabase`.
   Vercel detects Vite. Leave Root Directory as `./`.
2. **Environment Variables** (Settings → Environment Variables), for
   Production and Preview:

   | Name | Value | Needed when |
   |---|---|---|
   | `VITE_SUPABASE_URL` | Project URL | only with option 1B |
   | `VITE_SUPABASE_ANON_KEY` | publishable key | only with option 1B |
   | `SUPABASE_URL` | Project URL | only with option 1B |
   | `SUPABASE_SECRET_KEY` | secret key | only with option 1B |
   | `DEVICE_INGEST_KEY` | a long random string, e.g. from `openssl rand -hex 24` | always |
   | `VITE_STAFF_GOOGLE_DOMAIN` | e.g. `unimap.edu.my` | if not the default |
   | `VITE_STUDENT_GOOGLE_DOMAIN` | e.g. `studentmail.unimap.edu.my` | if not the default |
   | `MODEL_SERVER_URL` | URL from step 6 | optional, lets `/api/health` check it |
   | `LOT_ID` / `VITE_LOT_ID` | `main` | only if you renamed the lot |

3. **Deploy** (or **Redeploy** after changing variables: `VITE_` and
   `NEXT_PUBLIC_` values are baked in at build time).
4. Open `https://<your-app>.vercel.app`. The dashboard loads in demo mode (the
   built-in simulator) until real gate events arrive.

Check: `https://<your-app>.vercel.app/api/health` returns `{"ok":true,"supabase":true,...}`.

## 4. Turn on Google sign-in

1. Google Cloud Console → **APIs & Services → Credentials → Create
   credentials → OAuth client ID** → type **Web application**.
   - Authorized JavaScript origins: `https://<your-app>.vercel.app`
   - Authorized redirect URIs: `https://<project-ref>.supabase.co/auth/v1/callback`
     (Supabase shows this exact URL on the Google provider page)
2. Supabase → **Authentication → Sign In / Providers → Google**: enable, paste
   the Client ID and Client Secret, save.
3. Supabase → **Authentication → URL Configuration**:
   - Site URL: `https://<your-app>.vercel.app`
   - Redirect URLs: add `https://<your-app>.vercel.app/**` and
     `http://localhost:5173/**` (for local development)

## 5. Make yourself admin

1. Open the app → **Sign in** → **Staff** → pick your Google account.
2. Supabase → SQL Editor:

   ```sql
   update public.accounts set role = 'admin' where email = 'your.name@unimap.edu.my';
   ```

3. Reload the app. You now see Users, Access control and Settings, and your
   changes are saved to the database.

To add other officers or admins, use the **Users** page. That creates an invite
row; when that person first signs in with Google, the trigger links it and they
get the role you chose.

Note: the demo account switcher on the Profile page still works for previewing
each role, but the database rejects writes from demo accounts. Only a real
signed-in admin can change data.

## 6. Run the model server

The server is in `model-server/`. It ships with both models already trained
(on the synthetic mall dataset), so it starts without a training step.

### Environment

Copy `model-server/.env.example` to `.env` (locally) or set these on your host:

| Name | Value |
|---|---|
| `SUPABASE_URL` | Project URL |
| `SUPABASE_SECRET_KEY` | secret key |
| `LOT_ID` | `main` |
| `FORECAST_INTERVAL_MIN` | `10` (0 = no loop; use the pg_cron option below) |
| `MODEL_API_KEY` | a random string that protects `POST /run` |
| `TZ_NAME`, `LAT`, `LON` | time zone and coordinates for the weather forecast (default: Shah Alam) |

### Option A: your own PC or a small always-on machine

```bash
cd model-server
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
set -a; source .env; set +a                          # Windows: set the variables in PowerShell
uvicorn app:app --host 0.0.0.0 --port 8000
```

The loop only runs while this process is running.

### Option B: a Docker host (Render, Railway, Fly.io, a VPS)

Point the service at this repo with **root directory `model-server`**; it has
a `Dockerfile`. Set the variables above, expose port 8000 (Render and Railway
pass `$PORT`, which the Dockerfile honours).

If the host puts the service to sleep when idle (for example a free Render
instance), set `FORECAST_INTERVAL_MIN=0` and let Supabase call `POST /run`
instead: enable the **pg_cron** and **pg_net** extensions (Database →
Extensions) and run the block in section 10 of `supabase/schema.sql` with your
URL and `MODEL_API_KEY`.

### Check it

```bash
curl https://<model-server>/health
curl -X POST -H "X-Api-Key: <MODEL_API_KEY>" https://<model-server>/run
```

`/run` returns the headline forecast. Within a second the dashboard's **Live
lot** and **Peak hours** pages show the Forecast card, and the Gate view shows
"Forecast: ~N bays free in M min". In Supabase, `ai_forecast` has one row and
`forecast_hourly` has 24.

### Important about the model

- It was trained on a **synthetic 2,000-bay mall**. The server rescales to your
  lot's capacity (a rate times `lot.capacity`), so a 120-bay lot gets the mall's
  daily shape, not its own. Treat the numbers as a placeholder until you retrain
  on your own gate data: `python train.py --csv your_hourly_data.csv`.
- Special days come from the **Campus calendar** page. Add the year's public
  holidays (kind *Holiday*), school holidays (*Break*) and sale or festive
  periods (*Event*); a title containing "Ramadan" marks Ramadan. Without them,
  festive peaks are under-predicted. Details in `model-server/README.md`.
- Model B (next hour, more accurate) switches on by itself after the server has
  recorded 7 days of hourly history in `occupancy_hourly`.

## 7. Connect the ESP32

Test without hardware first:

```bash
DEVICE_INGEST_KEY=<your key> INGEST_URL=https://<your-app>.vercel.app/api/ingest \
  node server/simulate_board.mjs --traffic
```

The dashboard switches from demo to live within a couple of seconds, and
`https://<your-app>.vercel.app/api/state` shows the zones.

The firmware keeps the same JSON body. Three changes in the sketch: post to
your Vercel URL over HTTPS, and send the device key.

```cpp
#include <WiFiClientSecure.h>
#include <HTTPClient.h>

const char* INGEST_URL = "https://<your-app>.vercel.app/api/ingest";  // production domain
const char* DEVICE_KEY = "<DEVICE_INGEST_KEY>";

bool postState(const String& body) {
  WiFiClientSecure client;
  client.setInsecure();  // simplest; for strict TLS use client.setCACert(<root CA>)
  HTTPClient http;
  if (!http.begin(client, INGEST_URL)) return false;
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Key", DEVICE_KEY);
  int code = http.POST(body);
  http.end();
  return code == 200;
}
```

Notes:

- Use the **production** domain. Preview deployments may sit behind Vercel
  Deployment Protection, which the board cannot pass.
- Each POST is one function invocation. At the original 2-second heartbeat that
  is about 1.3 million a month, which can exceed the Vercel Hobby allowance.
  A 5-second heartbeat (about 520,000 a month) still keeps the board shown as
  online (the dashboard allows 20 s). Check Vercel's current plan limits.
- The board's `millis()` timestamps are converted on the server as "this many ms
  before the POST", so reboots need no special handling.

`HARDWARE-SETUP.md` still describes the wiring and counting logic; its bridge
sections are replaced by this step.

## 8. Local development

```bash
cp .env.example .env.local     # fill in the VITE_ values (publishable key only)
npm install
npm run dev                    # http://127.0.0.1:5173, UI only
```

To run the `api/` functions locally too, install the Vercel CLI and run
`npx vercel link` once, then `npm run dev:full` (serves app and API on :3000).
Point the simulator at it with `INGEST_URL=http://127.0.0.1:3000/api/ingest`.

## 9. If something does not work

| Symptom | Likely cause |
|---|---|
| Console says "Running in offline demo mode" | Supabase URL/key variables missing at build time. Add them and **redeploy**. |
| Google sign-in: "provider is not enabled" | Step 4.2 not done. |
| Google returns to the wrong site or errors on redirect | Site URL / Redirect URLs in step 4.3 do not include your Vercel domain. |
| Signed in but still a visitor | Your email domain is not in `app_config` (step 2). Fix the list, then `update accounts set role=...`. |
| Admin changes do nothing | You are using a demo account, or your row is not `admin`. Check `select email, role from accounts;`. |
| `/api/ingest` returns 401 | `X-Device-Key` does not equal `DEVICE_INGEST_KEY` in Vercel (redeploy after changing it). |
| `/api/ingest` returns 500 "must be set" | `SUPABASE_URL` / `SUPABASE_SECRET_KEY` missing in Vercel. |
| No Forecast card data | Model server not running, or `/health` shows `last_error`. Run `POST /run` and read the error. |
| Forecast always says Model A | Normal for the first 7 days; Model B needs a week of `occupancy_hourly`. |
| Nothing updates live | Run the SQL again; section 7 adds the tables to the `supabase_realtime` publication. |

## What changed from the original repo

- Firebase (Realtime Database + Auth) replaced by Supabase: `src/api/backend.ts`
  replaces `src/api/firebase.ts`; data access keeps the same shape, so screens
  barely changed.
- Roles are decided in Postgres (sign-up trigger + Row Level Security), not in
  the browser. The old build let any client write any role.
- `server/bridge.mjs` replaced by Vercel Functions: `api/ingest.ts`,
  `api/state.ts`, `api/health.ts`. Occupancy is maintained by Postgres triggers.
- New `model-server/` and a Forecast card on Live lot, Peak hours and Gate view.
- `firebase.json` and `database.rules.json` removed; `vercel.json` added.
- The upstream `package.json` imported `firebase` without listing it, so the
  original did not build from a clean install. This fork builds.
