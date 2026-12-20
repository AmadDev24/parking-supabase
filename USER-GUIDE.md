# Hostel Parking — User Guide

A walkthrough of the hostel parking occupancy dashboard: how to run it, what each
screen does, what the numbers mean, and which parts are deliberately not real yet.

App: `hostel-parking/` — React 19 + TypeScript + Vite + Tailwind.
Scope: one hostel lot (Kolej Kediaman Tuanku Tengku Fauziah, Blok A, 120 bays)
with **entry and exit sensors only** — so the product reports *how many bays are
free*, never *which bay is free*.

---

## 1. Running it

From the project folder:

```
npm install
npm run dev          # opens http://localhost:5173
```

Other commands:

```
npx tsc -b && npm run build    # typecheck + production build
npm run lint                   # oxlint
npx tsx scripts/verify-live.ts  # check the simulator's properties (no UI needed)
```

**Note on WSL:** `npm` here resolves to the Windows Node install, so the dev
server binds on the *Windows* loopback, not inside Linux. Open the URL in a
**Windows browser**, not with a Linux curl — from inside WSL the port looks
closed even while it is serving fine on the Windows side.

Running it with the Linux `node` directly will fail on a missing
`@rolldown/binding-linux-x64-gnu` native module, because `node_modules` was
installed by Windows npm. Reinstalling with Linux npm fixes that if you prefer
the Linux side.

**Both `http://localhost:5173` and `http://127.0.0.1:5173` work.** That is not
automatic — `vite.config.ts` pins `server.host` to `127.0.0.1`, because Vite 8
otherwise listens on IPv6 `::1` only, which makes `127.0.0.1` fail with a
connection-refused error while `localhost` succeeds. If you ever see that split,
check the `server.host` setting before anything else.

**If the port is already taken**, Vite says `Port 5173 is in use, trying another
one...` and silently serves on 5174 instead — so check the `Local:` line it
prints. A stray server from an earlier run is the usual cause:

```
# Windows side
netstat -ano | findstr :5173
taskkill /PID <pid> /F
```

The app opens signed in as **Officer Rahim**. There is no login screen — see §3.

---

## 2. What this thing is

A guard booth and a residents' phone need different things from the same lot, so
the app is two products sharing one data source:

- **Gate view** — a kiosk display, readable from a few metres. Nothing clickable.
- **Live lot** — the working page, where an officer actually corrects a count.

Occupancy is never stored. It is **derived by replaying the gate event log**
forward from the last manual correction. That is what makes the audit trail
meaningful: the headline number and the events that produced it cannot disagree.

Free-for-all parking: residents hold a permit, not a bay. Motorcycles are not
counted.

---

## 3. Accounts and switching (no real sign-in)

The session points at an **account** — `{ id, name, email, role }` — not at a
bare role. Changing account replaces the session, and nav and permissions follow
it automatically.

Four demo accounts:

| Account | Role | Email |
|---|---|---|
| Guest | Visitor | `guest@visitor.local` |
| Aina Zulkifli | Student | `aina.zulkifli@student.university.edu.my` |
| Officer Rahim | Officer | `rahim.officer@university.edu.my` |
| Admin Siti | Admin | `siti.admin@university.edu.my` |

**To switch:** open **Profile** → **Switch account** → pick an account.

Profile is reachable three ways, so the "who am I" affordance is never buried:

1. the account card at the bottom of the sidebar,
2. the last tab of the phone bottom bar (shows your initial, not an icon),
3. the role pill in the tablet header.

Switching accounts is a prototype stand-in for signing in. A real build
authenticates by email.

---

## 4. Roles and what each can do

Two separate permission layers, on purpose:

- **Capabilities** gate *actions* ("can this role press Save on a count?"). Fixed
  business rules — not editable in the UI.
- **Page grants** gate *pages* ("does Users appear in this role's nav?"). Editable
  at runtime on Access control.

| Role | Can do | Sees by default |
|---|---|---|
| **Visitor** | Live count only | Gate, Live lot, Calendar, Profile |
| **Student** | Count + trend | Gate, Live lot, Peak hours, Calendar, Profile |
| **Officer** | Correct the count, read event log, export reports | Gate, Live lot, Event log, Peak hours, Calendar, Profile |
| **Admin** | Everything, incl. users and permissions | All nine pages |

**Locks that cannot be toggled**, because one wrong toggle would be unrecoverable:

- Admin always keeps **Access control** and **Settings** — otherwise a single
  mistake locks every admin out permanently.
- Every role keeps **Gate view** — so nobody signs in to a blank app with no way
  back.
- **Profile** is locked to every role — it is the only place to change account.

A grant can only *widen* a role. An admin cannot revoke `count.adjust` from
officers through the matrix, because that is a rule, not a setting.

---

## 5. Reading the ring gauge

The headline is a ring gauge. **The arc length is occupancy**, not free space, so
a fuller ring means a fuller lot. Colour is driven by how much is *free*:

| Status | Condition | Colour | Label shown |
|---|---|---|---|
| `OPEN` | more than 50% free | green | AVAILABLE |
| `TIGHT` | 50% or less free | yellow | MORE THAN HALF FULL |
| `ALMOST_FULL` | 15% or less free | red | ALMOST FULL |
| `FULL` | 0 free | red | FULL |
| `STALE` | no gate signal for 5 min | grey | NO SIGNAL |

The 15% band is shared between the gauge and the notification rule, so a
notification can never claim the lot is "open" while the ring still reads red.

**To see the stale state:** Live lot → Guard controls → the small
**"Drop signal"** link in the bottom-right of the card. It stops the sensor feed;
after 5 minutes of no events the ring greys out. **"Restore"** brings it back.

### The simulator and the speed control

The gate runs on the **real wall clock**. A tick happens once per second and
emits only what actually arrived or left in that interval. A quiet second
producing *no* events is correct, not a stall — at 1× you can watch "last event
2m ago" behave like a real gate.

The header (tablet width and up) has a speed control: **1× / 60× / 600×**. It
scales the *rate* of arrivals and departures, never the timestamps, so the event
log stays honest about when things happened.

- **1×** — real time. A gate event every few minutes.
- **60×** — one simulated minute per real second.
- **600×** — ten simulated minutes per real second. Demo only.

Arrival and departure rates follow a hostel shape: weekday peak 19:00–22:30,
trough 09:00–11:00. When the lot sits above its daily target, arriving cars are
increasingly turned away, which keeps occupancy tracking the curve instead of
drifting to empty or jammed.

---

## 6. Screen by screen

### Gate view — the kiosk

Large clock, the lot name, the ring gauge, a free-bay headline ("14 bays free",
or "No bays free"), and a status pill. **Nothing interactive**, by design:
guard controls would compete with being readable across a room.

### Live lot — the working page

Top row, four summary cards: **free right now**, **entries today**, **exits
today**, **busiest hour**.

Then the **entries/exits histogram** — paired bars per hour on a shared
baseline, blue for entries and red for exits. Side-by-side rather than stacked,
because the two series must never be read as a total. A day picker above it goes
back 14 days; for today the axis is trimmed to the current hour. A faint line
marks the current hour.

Then two cards side by side:

**Guard controls** (officers and admins only — everyone else sees a read-only
count and a note to contact the officer on duty):

- Shows **current occupied** (`74 / 120`) and how many are free.
- **"Enter counted total…"** opens a modal.

  This is a single absolute number, not ±1 buttons. A guard physically counts the
  cars in front of them, so the number they hold is absolute; converting it into
  repeated single taps is slower and lets a miscount persist.

  In the modal:
  1. Type **cars currently parked** (0 to capacity). The hint previews the delta
     and the resulting free count before you commit.
  2. Pick a **reason** — required, and it goes in the audit log: *car reversed out
     after entering*, *two cars tailgated through*, *sensor missed a vehicle*,
     *power / network interruption*, *manual recount at the gate*.
  3. **Save count.**

  The correction is written with your name, the reason, and the before → after
  pair. **Corrections are not deletable** — the audit log is the only way to
  explain a wrong number later. Press Enter to save instead of clicking.

**Latest gate activity** — the live sensor feed, last 8 events, entries and exits
with gate name and timestamp.

Below that, **Turnover today** (entries, exits, average dwell, longest closed
session, currently inside — computed by pairing entries with exits) and **Peak
windows this week**.

> Note: the Peak windows percentages on this card are fixed sample values, not
> computed from the log. The Turnover figures are real.

### Event log — officers and admins

The raw gate stream, newest first, capped at 120 rows.

- Filter tabs: **All**, **Entry**, **Exit**, **Anomalies** (with counts).
- Search box filters by gate name or event id.
- Rows flagged **⚠ anomaly** are highlighted in red.
- The footer states how many events are shown of the total.

What counts as an anomaly here: **two events in the same second** (tailgating —
two cars, one counted event), plus a few seeded examples. Real stuck-session
detection needs entry→exit pairing, which this prototype does not model, so it
flags same-second duplicates only.

Below the table, the **manual corrections audit log**: timestamp, operator,
`previous → next`, reason. The **Export CSV** button is currently inert.

### Peak hours — students, officers, admins

- **Occupancy by day and hour** — a 7×24 heatmap of mean occupancy over 14 days.
  Read it to find the windows worth staffing.
- **Dwell time distribution** — how long cars stay. A hostel lot should turn over
  about once a day; a long tail above 24 h usually means missed exit events.
  (These bars use fixed sample numbers.)
- **What this means** — three plain-language findings.

### Campus calendar — everyone; editing is a separate right

One page, two modes. **View** is granted to every role, because residents need it
more than staff do. **Edit** needs `calendar.edit`, which is a separate grantable
right, not a page grant — an officer may legitimately need to read the calendar
without being allowed to change it.

**View mode:** month grid with events, upcoming and past lists, and a banner
stating today's events and their expected parking impact. Days are dotted
green (empties), amber (fills earlier) or grey (no expected effect).

The banner also surfaces the one weather line that matters: **when rain is
expected and how heavy**. Only rain plausibly moves hostel parking — people drive
instead of walking — so weather exists as a forecast input, not a weather panel.

**Edit mode** (adds three controls):

- **Add event** — title, start, end, type (Semester / Examinations / Break /
  Public holiday / Campus event), expected parking impact (empties / fills
  earlier / no effect), optional one-line note.
- **Import CSV** — see §7.
- **Remove** — the ✕ on a chip in the grid, or the Remove link on a list row.
  Deleting asks for confirmation, because forecasts that used the event get less
  accurate for those days.

Imported entries are tagged **imported** in the list, so you can tell a bulk load
from hand-entered rows.

### Users — admin only

Staff accounts only: officers and admins. **Students and visitors are not rows in
this table.**

- **Student** — recognised by any address ending `@student.university.edu.my` at
  sign-in. No account row, no manual entry.
- **Visitor** — gets a guest account on first open. Read-only, no email.
- **Officer / Admin** — added by email on this page, with the role chosen at
  invite time. Never self-registered.

**Add by email:** type the address, optionally a name (defaults to a guess from
the email — `rahim.officer@…` → "Rahim Officer"), choose Officer or Admin, send.
The form refuses a **student-domain address** with an explanation rather than a
generic error, and refuses a duplicate.

Columns are Name, Email, Role, Created — no matric, block, plate or last-seen,
because none of those are known for a staff account. The **Manage** button is
currently inert.

### Access control — admin only

Two matrices, deliberately independent.

1. **Page access by role** — one row per page, one column per role, one switch per
   cell. Changes apply **immediately**: that role's navigation re-renders, and if
   the current page was just revoked from the active role, the router falls back
   to the first page it can still open.
2. **Editing rights** — who may *change* what is on a page, as opposed to who may
   *open* it. Currently one row: **Edit campus calendar**. Admin keeps this
   locked, or nobody could fix a bad import.

Locked cells say **locked** and explain why on hover, rather than silently
disabling — a dead switch with no reason is what makes admins distrust the screen.

**Reset to defaults** restores every role's page grants (with a confirmation).
Nobody is signed out, and it does not touch anyone's ability to correct a count.

### Settings — admin only

- **Lot capacity** — the bay count, with current occupancy/free/% shown beneath.
  *In this prototype, Save only shows a confirmation toast; the underlying
  capacity is fixed at 120.*
- **Notification thresholds** — the free-slot threshold that alerts students
  (10–30% of capacity) and the cooldown between alerts (5–30 min).
- **Notifications** — switches for "alert when a lot opens up" and "alert when
  the lot becomes full", each with a **Send test** button, plus a locked-on
  "require a reason for manual corrections".
- **Danger zone** — "Clear event log…" is blocked with an explanation (prototype
  only), and "Export all data" is inert.
- **Data feed** — states plainly what is behind the screen: live simulator on a
  real clock, 14 days backfilled history, entry+exit counters only, occupancy
  replayed from the event log. No per-bay sensors.

The **Send test** buttons matter: they go through the same `deliver()` seam the
real push will use, *including the structured `data` payload*, so the payload
shape is exercised, not just the visuals.

### Profile — everyone

Your avatar, name, email, role and role note. **Edit profile** changes name and
email and propagates immediately to the sidebar and header. Role is assigned by
an admin on Users and cannot be changed here. **Switch account** is covered in §3.

The page also lists the capability strings this role holds and which pages it can
open — a quick way to answer "wait, can I do that?" without reading the matrix.

---

## 7. Importing calendar events (CSV)

In Campus calendar → **Edit** → **Import CSV**. Paste into the box; columns:

```
title,start,end,kind,impact,note
"Orientation week","2026-09-01","2026-09-07","semester","fuller","New intake arrives; visitor bays fill early"
"Final examinations","2026-11-16","2026-11-27","exam","fuller","Evening peak rises, morning trough disappears"
```

- Dates are **`yyyy-mm-dd`**, both ends inclusive.
- `kind`: `semester` | `exam` | `break` | `holiday` | `event`
- `impact`: `empties` | `fuller` | `neutral`
- `note` is optional and may contain commas if the row is quoted.
- A header row is optional and detected automatically.
- **Paste example** fills the box with a working sample.

Validation is per row and reports the line number: bad date format, end before
start, unknown kind, unknown impact. It also detects duplicates by **title +
start date** and offers a switch to skip them. The summary line shows how many
rows are valid / invalid / duplicate before you commit, and the Import button
says how many it will actually bring in.

The parser is deliberately permissive about whitespace and quoting but strict
about dates — a calendar entry with a silently wrong date is worse than a refused
row, because it quietly poisons the forecast.

---

## 8. When notifications fire

Not on every change — that would be noise. The rule is:

1. Only on the **FULL → open edge**, never on each individual exit.
2. The lot must have been **full for at least 2 minutes** first.
3. Then a **10-minute cooldown**, so cars flapping in and out cannot double-fire.
4. "Open again" uses the same **15%** band the ring uses for `ALMOST_FULL`.

In this prototype, delivery renders a toast in the bottom-right corner. The
notification is enabled for students and visitors only — staff already see the
lot on screen.

---

## 9. What is deliberately not real

Don't go looking for these; they were left out on purpose for a UI prototype:

- **No backend, no auth, no persistence.** A page reload resets everything,
  including page grants you edited and calendar events you added.
- **The account switcher is a preview control**, not a login.
- **The live simulator is a rate model, not a queue.** It doesn't track individual
  cars circling; 600× exists for demonstration.
- **Capacity save, CSV export, data export and "Manage" user are inert or
  toast-only.**
- **Anomaly detection flags same-second duplicates only** (plus seeded examples).
- **Some numbers are fixed samples**, not computed: the Peak windows percentages
  on Live lot, and the dwell distribution on Peak hours. Turnover on Live lot is
  computed from paired events.
- **Notifications only fire for students and visitors**, and only as toasts.

---

## 10. Checking it works

```
npx tsc -b                      # should exit clean
npx tsx scripts/verify-live.ts  # simulator property checks
```

The verify script proves the properties that actually matter:

- 30 real seconds at 1× produces ~0 events (a quiet minute is not a bug)
- a 5-minute 600× run produces traffic
- replaying the emitted events reproduces the reported occupancy **exactly**
- timestamps are monotonic and never in the future
- a 24-hour sweep never goes below 0 or above capacity

Current output on this machine: backfill 5100 events / 4025 points ending at 94
occupied; replay `replayed=99 simulator=99 match=true`; 24h sweep 77–101
occupancy, never under 0 or over capacity.

---

## 11. Where things live

```
src/
  design/tokens.json      colour, type scale, spacing, breakpoints (portable)
  api/types.ts            domain types
  api/mock.ts             backfill, LiveGate simulator, anomalies, heatmap
  api/store.tsx           store, live loop, occupancy replay, corrections
  api/calendar.ts         calendar types, seed data, CSV parser
  api/weather.ts          forecast + rainFactor (a demand input, not a panel)
  auth/roles.tsx          capabilities, page grants, locks, accounts, Can
  notify/notify.tsx       deliver() seam + the occupancy notification rule
  ui/RingGauge.tsx        ring gauge and mini ring
  ui/primitives.tsx       Card, Button, StatusPill, Modal, Switch, Field
  ui/charts.tsx           heatmap, dwell bars
  ui/Histogram.tsx        entries/exits paired bars
  ui/AppShell.tsx         sidebar / bottom nav / mobile drawer
  ui/Toaster.tsx          toast rendering
  screens/*.tsx           one file per screen
scripts/verify-live.ts    simulator property checks
scripts/check-balance.ts  per-day in/out balance report
```

Two things to know before editing:

- **Nav is declared once** in `NAV` (AppShell) and filtered by page grants, so the
  sidebar, bottom bar and mobile drawer cannot drift apart.
- **Design tokens are the single source of truth**, consumed by
  `tailwind.config.js`. Don't hardcode hex values in components — add a token.
  The Flutter port maps tokens → `ColorScheme`, `TextTheme`, spacing constants
  and the 768px breakpoint.

Layout responsive rules: below 768px navigation becomes a bottom bar holding 4
working pages + Profile; if a role has more than 4 working pages the fourth slot
becomes **More**, opening a drawer with the full sectioned list. At 768px and up
it is a sidebar.

---

## Quick reference

| I want to… | Go to |
|---|---|
| Check if there's a space, from across the room | Gate view |
| Correct the count after a tailgater | Live lot → Enter counted total |
| Find out why the count looks wrong | Event log (filter Anomalies, then the audit log below) |
| Know when to staff a guard | Peak hours → heatmap |
| Add exam week to the forecast | Campus calendar → Edit → Add event / Import CSV |
| Give an officer a staff account | Users → Add by email |
| Let an officer edit the calendar | Access control → Editing rights |
| Test what students will receive | Settings → Send test |
| Go back to defaults | Access control → Reset to defaults |
