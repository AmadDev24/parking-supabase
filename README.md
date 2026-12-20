# Hostel Parking — Vercel + Supabase fork

Fork of [cloudyy9/original-parking](https://github.com/cloudyy9/original-parking)
that runs on **Vercel**, stores everything in **Supabase**, and shows forecasts
from the **model server** in `model-server/`. Start with **[SETUP.md](SETUP.md)**;
the database is in [supabase/schema.sql](supabase/schema.sql).

The original README follows. Where it says "no backend" or mentions Firebase or
`server/bridge.mjs`, SETUP.md's "What changed" section describes the replacement.

---

# Hostel Parking — UI prototype

React + TypeScript + Tailwind prototype of the hostel parking occupancy dashboard.
Tablet-first (1024×768), with a phone layout as well. Designed to be ported to
Flutter afterwards, so the design decisions live in data, not in code.

Run it:

    npm install
    npm run dev      # http://127.0.0.1:5173

Build / typecheck:

    npx tsc -b && npm run build

Verify the live simulator (no UI needed):

    npx tsx scripts/verify-live.ts

## What this is

A hostel lot (Blok A, capacity 120) with **entry and exit sensors only** — not
per-bay sensors. So the product reports a *count of free bays*, never a slot map.
Occupancy is derived by replaying the gate event log, which is what makes the audit
trail and the manual corrections meaningful.

Free-for-all parking: residents hold a permit, not a bay. Motorcycles are not counted.

## Live simulation

The gate runs on the **real wall clock**, not a fixed demo anchor. `LiveGate.tick()`
is called once per second and emits whatever vehicles actually arrived or left in
that interval:

- arrival and departure rates are shaped by time of day (weekday peak 19:00–22:30,
  trough 09:00–11:00)
- when the lot is above its daily target, arriving cars are increasingly turned away,
  which keeps occupancy tracking the curve instead of drifting to 0 or to capacity
- a quiet second usually produces **no events** — that is correct, not a stall

A speed control in the header scales the *rate* (1× real time, 60×, 600×) but never
the timestamps, so the event log stays honest about when things happened. At 1× you
can watch "last event 2m ago" behave like a real gate.

`scripts/verify-live.ts` proves the properties that matter: 30 real seconds at 1×
produces ~0 events, a 5-minute 600× run produces traffic, replaying the emitted
events reproduces the reported occupancy exactly, timestamps are monotonic and never
in the future, and a 24-hour sweep never goes below 0 or above capacity.

## Gate gauge

The headline is a ring gauge (`src/ui/RingGauge.tsx`) with the occupancy percentage
in the centre and the arc length proportional to occupancy.

Colour bands, driven by how much is **free**:

| band          | condition       | colour |
|---------------|-----------------|--------|
| `OPEN`        | free > 50%      | green  |
| `TIGHT`       | free ≤ 50%      | yellow |
| `ALMOST_FULL` | free ≤ 15%      | red    |
| `FULL`        | free = 0        | red    |
| `STALE`       | no signal 5 min | grey   |

Round line caps add half a stroke-width of visible arc at each end, so the dash
length subtracts `stroke` and the start offset is `stroke/2`. Without that, a 26%
reading renders as ~28% and the gauge silently overstates occupancy. A DOM check
(visible degrees vs `pct × 3.6`) confirms they now match.

## Screens

| id         | screen         | default access              |
|------------|----------------|-----------------------------|
| `gate`     | Gate view      | all roles (locked)          |
| `live`     | Live lot       | all roles                   |
| `events`   | Event log      | officer, admin              |
| `peaks`    | Peak hours     | student, officer, admin     |
| `calendar` | Campus calendar| all roles                   |
| `users`    | Users          | admin                       |
| `access`   | Access control | admin (locked)              |
| `settings` | Settings       | admin (locked)              |
| `profile`  | Profile        | all roles (locked)          |

## Account and profile

The session points at an **account**, not a role: `{ id, name, email, role }`. Changing
account replaces the session, which is why nav and permissions follow it.

`profile` is granted to every role and locked, because it is the only place to edit or
switch account. It is reachable three ways:

- sidebar footer card (the account name and role, replacing the old role switcher)
- bottom nav last tab, which shows the user's avatar initial instead of an icon
- the role pill in the tablet header

The sidebar does **not** list Profile in its nav sections — the footer card is the link,
so listing both would duplicate it. Profile shows name, email, role, created date,
account type, the capability list for that role, and which pages it can open. "Edit
profile" changes name and email and propagates immediately to the sidebar and header.
"Switch account" is explicitly labelled as a prototype stand-in for sign-in.

Below `md` (768px) navigation becomes a bottom bar; at `md` and up it is a sidebar.
All three surfaces — sidebar, bottom bar, mobile drawer — render from the same `NAV`
array filtered by page grant, so they cannot drift apart.

### Mobile overflow

The bottom bar holds **4 working pages + Profile**. Profile always takes the last slot
so the "who am I" affordance never shifts between roles.

If a role has more than 4 working pages, the fourth slot becomes **More**, which opens
a drawer containing the same sectioned list as the sidebar (Operations / Insights /
Administration) plus the account card. More is highlighted when the active page lives
only in the drawer — otherwise an admin would land on Settings and see no active tab,
with no hint it came from behind More.

Without that, admin silently lost Users, Access control and Settings on a phone with
no route to them at all.

## Campus calendar and editing rights

One page, two modes. **View** is granted to every role — residents need it more than
staff do. **Edit** (add, remove, import) needs `calendar.edit`, which is a separate
*grantable right*, not a page grant.

That split matters: an officer may legitimately need to read the calendar without being
allowed to edit it, and "can open the page" cannot express that. Access control renders
two matrices — page access and editing rights — and the two are independent.

`can()` merges fixed business rules with grantable rights. A grant can only *widen* a
role: an admin cannot revoke `count.adjust` from officers through this table, because
that is a rule, not a setting. Admin keeps `calendar.edit` locked, or nobody could fix a
bad import.

CSV import validates per row and reports the line number — bad date format, end before
start, unknown kind, unknown impact. It also detects duplicates by title + start date and
lets you skip them. Imported rows are flagged in the list, because a bad bulk import is
the most common way a calendar goes wrong.

## Weather

`src/api/weather.ts` exists as a **forecast input**, not a weather panel. Only rain
plausibly moves hostel parking — people drive instead of walking — so the module exposes
a `rainFactor` multiplier on arrivals rather than showing a full forecast.

The calendar page surfaces the one line that matters: when rain is expected and how
heavy. A real build calls a forecast API and must store **forecast-at-time-of-prediction**,
not observed weather, or predictions cannot be re-scored against what was known when they
were made.

## Guard correction is a counted total

Live lot takes a single "cars currently parked" figure, not ±1 buttons. A guard counts
the vehicles in front of them, so the number they hold is absolute; converting that into
repeated single taps is slower and lets a miscount persist. The modal previews the delta
and the resulting free count before saving, and still writes the reason and operator to
the audit log.

## Two permission layers

Kept deliberately separate:

1. **Action capabilities** (`ROLE_CAPS`) — can this role press +1? Fixed business
   rules: officer and admin may adjust the count, students and visitors may not.
2. **Page grants** (`DEFAULT_GRANTS`) — which pages appear in a role's nav. Editable
   at runtime on the Access control page.

Locks that cannot be toggled, because a wrong toggle would be unrecoverable:

- **Admin always keeps Access control and Settings**, or one mistake locks every
  admin out permanently.
- **Every role keeps Gate view**, so no role signs in to a blank app with no way back.

Editing a grant applies immediately: the nav re-renders and, if the current page was
just revoked, the router falls back to the first page the role can still open.

## Gate view vs Live lot

**Gate view** is a kiosk screen: the ring gauge, the free-bay headline, status pill and
sensor freshness. Nothing interactive. It is designed to be read from a few metres
away, so guard controls deliberately do not live there.

**Live lot** is the working page: the entries/exits histogram, the guard correction
controls, and the live gate activity feed.

## Histogram

`src/ui/Histogram.tsx` — hourly entries (blue) and exits (red) as paired vertical bars
on a shared baseline. Not a line chart: these are discrete counts, and "how many came
in and went out this hour" is a bar question. Side-by-side rather than stacked so the
two series are never read as a total.

For today the axis is trimmed to the current hour, so the bars fill the width instead
of being squashed into a third by 17 hours of future.

Backfill was reworked so a day cannot show one-sided traffic: arrivals and departures
are generated together each 5-minute bucket, with a small paired `churn` term keeping
the net equal to the target movement. `scripts/check-balance.ts` reports per-day in/out
and the overall ratio — currently ~150–210 movements/day at a 1.02 out/in ratio, which
is plausible for 120 bays.

## Accounts

Not a students table. Only staff exist as records:

- **Student** — recognised by the `@student.university.edu.my` domain at sign-in. No
  account row, no manual entry.
- **Visitor** — guest account on first open, read-only, no email.
- **Officer / Admin** — added by email on the Users page with a role chosen at invite
  time. Never self-registered. Adding a student-domain address is refused with an
  explanation rather than a generic error.

Users table columns are Name, Email, Role, Created — no matric, block, plate or
last-seen, because none of those are known for a staff account.

## Notifications

`src/notify/notify.tsx` has one delivery seam, `deliver(payload)`, which renders a
toast today. At migration it becomes an FCM/APNs call and no component changes.

Settings has **Send test** buttons for the open, full and threshold cases. They call
the same `deliver()` the real push will use, `data` payload included, so the payload
shape is exercised, not just the visuals.

The automatic rule is deliberately not "notify on every change":

- fires only on the FULL → open edge, not on each exit
- the lot must have been FULL for ≥ 2 minutes first
- then a 10-minute cooldown, so flapping cars cannot double-fire
- "open" uses the same 15% band the ring uses for `ALMOST_FULL`, so the gauge and the
  notification cannot disagree

## State and data

`src/api/store.tsx` — one source of truth. `backfill()` generates 14 days of history,
`LiveGate` continues from it in real time, and occupancy is always derived by
replaying the event log since the last correction baseline. The curve, the ring and
the headline number therefore cannot disagree.

Seeded for review:

- two same-second entries — tailgating
- one entry 41 hours old with no exit — a stuck session
- two prior manual corrections, calibrated to the simulated occupancy at that time

## Design tokens

`src/design/tokens.json` is the single source of truth and is consumed by
`tailwind.config.js`. Do not hardcode hex values in components — add a token.

Covers colour, the occupancy heat ramp, lot states, spacing, radius, the type scale,
touch targets, breakpoints, elevation and motion. The Flutter port maps:

- `color` → `ColorScheme` / `ThemeData`
- `typography` → `TextTheme` (same size/weight ladder, so layouts do not reflow)
- `space` / `radius` → spacing constants and `RoundedRectangleBorder`
- `breakpoint.md` (768px) → the sidebar / bottom-nav cutover

Constraints baked in for the port: touch targets ≥ 48px, no hover-only affordances,
no fixed pixel widths, `tabular-nums` on every changing number, `prefers-reduced-motion`
respected.

## Source layout

    src/
      design/tokens.json      design tokens (portable)
      api/types.ts            domain types
      api/mock.ts             backfill, LiveGate, anomalies, heatmap
      api/store.tsx           store, live loop, occupancy replay, corrections
      auth/roles.tsx          capabilities, page grants, locks, Can
      notify/notify.tsx       delivery seam + notification rule
      ui/RingGauge.tsx        ring gauge and mini ring
      ui/primitives.tsx       Card, Button, StatusPill, Modal, Switch, Field
      ui/charts.tsx           occupancy chart, heatmap, dwell bars
      ui/AppShell.tsx         sidebar / bottom nav shell
      ui/Toaster.tsx          toast rendering
      screens/*.tsx           one file per screen (1:1 with the Flutter port)
    scripts/verify-live.ts    simulator property checks

## Known gaps (deliberate)

- No backend, no auth, no persistence — a reload resets everything.
- The role switcher is a preview control, not a login; edited page grants reset on
  reload.
- The live simulator is a rate model, not a queue: it does not track individual cars
  circling, and 600× exists for demonstration only.
- Anomaly detection flags same-second duplicates only; real stuck-session detection
  needs entry→exit pairing, which the prototype does not model.
- The dwell-time distribution on the Peaks screen uses fixed sample numbers; the
  Turnover card on Live lot does compute from paired events.
- Capacity edits, permit registration and exports are inert or toast-only.
