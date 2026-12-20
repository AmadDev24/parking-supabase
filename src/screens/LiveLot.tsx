import { useMemo, useState } from 'react';
import { ForecastCard } from '../ui/ForecastCard';
import { useStore } from '../api/store';
import { useAuth } from '../auth/roles';
import { deliver } from '../notify/notify';
import { buildHeatmap } from '../api/mock';
import {
  Button,
  Card,
  Field,
  Modal,
  SectionTitle,
  StatusPill,
  cx,
  inputClass,
} from '../ui/primitives';
import { Heatmap, DwellBars } from '../ui/charts';
import { TrafficHistogram, type HistBucket } from '../ui/Histogram';
import { MiniRing } from '../ui/RingGauge';

const DAY_MS = 86400000;

const REASONS = [
  'Car reversed out after entering',
  'Two cars tailgated through',
  'Sensor missed a vehicle',
  'Power / network interruption',
  'Manual recount at the zone',
];

const ZONE_META: Record<string, { label: string; dot: string }> = {
  A: { label: 'Front Lot', dot: 'bg-emerald-500' },
  B: { label: 'West Lot', dot: 'bg-amber-500' },
  C: { label: 'Rear Lot', dot: 'bg-rose-500' },
  D: { label: 'East Lot', dot: 'bg-teal-500' },
};

function startOfDay(ts: number) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Entries and exits per hour for the chosen day — the histogram's input. */
function hourlyTraffic(
  events: { ts: number; direction: 'in' | 'out' }[],
  dayStart: number
): HistBucket[] {
  const buckets: HistBucket[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    entries: 0,
    exits: 0,
  }));
  for (const e of events) {
    if (e.ts < dayStart || e.ts >= dayStart + DAY_MS) continue;
    const h = new Date(e.ts).getHours();
    if (e.direction === 'in') buckets[h].entries++;
    else buckets[h].exits++;
  }
  return buckets;
}

/**
 * Guard correction controls.
 */
function GuardControls() {
  const { snapshot, setOccupied, corrections, hasSignal, toggleSignal, source } = useStore();
  const { can, userName } = useAuth();
  const [open, setOpen] = useState(false);
  const [counted, setCounted] = useState(String(snapshot.occupancy));
  const [reason, setReason] = useState(REASONS[0]);

  const parsed = Number(counted);
  const valid = counted.trim() !== '' && Number.isFinite(parsed) && parsed >= 0 && parsed <= snapshot.capacity;
  const delta = valid ? parsed - snapshot.occupancy : 0;

  function openModal() {
    setCounted(String(snapshot.occupancy));
    setOpen(true);
  }

  function confirm() {
    if (!valid) return;
    const previous = snapshot.occupancy;
    setOccupied(parsed, reason, userName);
    deliver({
      kind: 'success',
      title: `Occupied set to ${parsed}`,
      body:
        previous === parsed
          ? `${reason} · count unchanged`
          : `${previous} → ${parsed} · ${reason} · free slots now ${Math.max(0, snapshot.capacity - parsed)}`,
    });
    setOpen(false);
  }

  const live = source === 'live';

  return (
    <Card className="flex min-w-0 flex-col">
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-label text-textMuted">Guard controls</h3>
        <MiniRing
          occupancy={snapshot.occupancy}
          capacity={snapshot.capacity}
          status={snapshot.status}
          size={40}
          stroke={6}
        />
      </div>

      {can('count.adjust') ? (
        <>
          <div className="mt-4 rounded-md border border-border bg-surfaceRaised p-4">
            <p className="text-label text-textMuted">Current occupied</p>
            <div className="mt-1 flex items-end justify-between gap-3">
              <p className="tabular text-[40px] font-semibold leading-none text-text">
                {snapshot.occupancy}
                <span className="ml-1 text-h3 font-normal text-textFaint">/ {snapshot.capacity}</span>
              </p>
              <span className="tabular mb-0.5 text-caption text-textMuted">
                {snapshot.free} free
              </span>
            </div>
          </div>

          {live ? (
            <div className="mt-4 rounded-md border border-success/30 bg-success/[0.06] p-3">
              <p className="text-caption text-success">
                Counted by the zone controllers
              </p>
              <p className="mt-1 text-caption text-textMuted">
                The ESP32 reports its zone totals every 2 s, so manual corrections are
                disabled while it is connected. Use the IR sensors or fix the wiring
                instead — a correction here would be overwritten immediately.
              </p>
            </div>
          ) : (
            <>
              <Button variant="primary" block className="mt-3" onClick={openModal}>
                Enter counted total…
              </Button>
              <p className="mt-2 text-caption text-textFaint">
                Count the cars across zones, then enter the total.
              </p>
            </>
          )}

          <div className="mt-5 space-y-2 border-t border-border pt-4">
            <div className="flex items-baseline justify-between">
              <span className="text-caption text-textMuted">Corrections logged</span>
              <span className="tabular text-body text-text">{corrections.length}</span>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <span className="shrink-0 text-caption text-textMuted">Last</span>
              <span className="truncate text-right text-caption text-textFaint">
                {corrections.length
                  ? `${corrections[corrections.length - 1].previous} → ${corrections[corrections.length - 1].next} · ${corrections[corrections.length - 1].reason}`
                  : 'No corrections yet'}
              </span>
            </div>
          </div>

          <div className="mt-auto flex items-end justify-between gap-3 pt-4">
            <p className="text-caption text-textFaint">
              Logged with your name and a reason. Not deletable.
            </p>
            {!live && (
              <button
                onClick={toggleSignal}
                className="shrink-0 text-caption text-textFaint underline decoration-dotted hover:text-textMuted"
              >
                {hasSignal ? 'Drop signal' : 'Restore'}
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="mt-4 rounded-md border border-border bg-surfaceRaised p-4">
            <p className="text-label text-textMuted">Current occupied</p>
            <p className="tabular mt-1 text-[40px] font-semibold leading-none text-text">
              {snapshot.occupancy}
              <span className="ml-1 text-h3 font-normal text-textFaint">/ {snapshot.capacity}</span>
            </p>
          </div>
          <p className="mt-4 text-body text-textMuted">
            Your role can view the count but not change it. Contact the officer on duty.
          </p>
        </>
      )}

      {open && (
        <Modal
          title="Enter counted total"
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" onClick={confirm} disabled={!valid}>
                Save count
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Field
              label="Cars currently parked"
              hint={
                !valid
                  ? `Enter a whole number between 0 and ${snapshot.capacity}.`
                  : delta === 0
                    ? 'Same as the current reading — nothing will change.'
                    : `${delta > 0 ? '+' : '−'}${Math.abs(delta)} vs the current reading of ${snapshot.occupancy}.`
              }
            >
              <input
                type="number"
                inputMode="numeric"
                className={cx(inputClass, 'text-h2 tabular h-14')}
                value={counted}
                min={0}
                max={snapshot.capacity}
                onChange={(e) => setCounted(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && valid) confirm();
                }}
                autoFocus
              />
            </Field>

            <div className="flex items-center justify-between rounded-md border border-border bg-surfaceRaised px-3 py-2">
              <span className="text-caption text-textMuted">Free slots if saved</span>
              <span className="tabular text-body text-text">
                {valid ? Math.max(0, snapshot.capacity - parsed) : '—'}
              </span>
            </div>

            <Field label="Reason (required, goes in the audit log)">
              <select className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)}>
                {REASONS.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </Field>

            <p className="rounded-md border border-border bg-surfaceRaised px-3 py-2 text-caption text-textMuted">
              Operator <span className="text-text">{userName}</span> ·{' '}
              {new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </p>
          </div>
        </Modal>
      )}
    </Card>
  );
}

/** Live sensor feed across Main Gate & Zone sensors. */
function GateActivity() {
  const { events } = useStore();
  const recent = events.slice(0, 8);

  return (
    <Card className="flex min-w-0 flex-col" padded={false}>
      <div className="flex items-center justify-between border-b border-border px-5 py-4 sm:px-6">
        <h3 className="text-label text-textMuted">Latest sensor activity</h3>
        <span className="text-caption text-textFaint">Main Gate &amp; Zones</span>
      </div>
      <ul className="divide-y divide-border">
        {recent.map((e) => (
          <li key={e.id} className="flex items-center gap-3 px-5 sm:px-6" style={{ height: 44 }}>
            <span
              className={cx(
                'grid h-7 w-7 shrink-0 place-items-center rounded-md text-caption font-semibold',
                e.direction === 'in' ? 'bg-info/15 text-info' : 'bg-danger/15 text-danger'
              )}
            >
              {e.direction === 'in' ? '↓' : '↑'}
            </span>
            <span className="truncate text-body text-text">
              {e.direction === 'in' ? 'Entered' : 'Exited'}
            </span>
            <span className="hidden shrink-0 text-caption text-textFaint sm:inline">
              {e.gate.startsWith('GATE') ? 'MAIN-GATE' : e.gate}
            </span>
            <span className="tabular ml-auto shrink-0 text-caption text-textMuted">
              {new Date(e.ts).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function LiveLot() {
  const { snapshot, lotName, events, zones, source } = useStore();
  const { can } = useAuth();
  const [dayOffset, setDayOffset] = useState(0);

  const today = startOfDay(Date.now());

  const days = useMemo(() => {
    const out: { label: string; start: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const start = today - i * DAY_MS;
      out.push({
        label: new Date(start).toLocaleDateString([], {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        }),
        start,
      });
    }
    return out;
  }, [today]);

  const selected = days[days.length - 1 - dayOffset];
  const buckets = useMemo(() => hourlyTraffic(events, selected.start), [events, selected.start]);

  const busiest = buckets.reduce(
    (best, b) => (b.entries + b.exits > best.entries + best.exits ? b : best),
    buckets[0]
  );
  const dayTotals = buckets.reduce(
    (acc, b) => ({ entries: acc.entries + b.entries, exits: acc.exits + b.exits }),
    { entries: 0, exits: 0 }
  );

  // Fallback prototype zones when in Demo mode so the map always has live zone cards
  const displayZones = useMemo(() => {
    if (zones && zones.length > 0) return zones;
    const perZoneCap = Math.max(1, Math.round(snapshot.capacity / 4));
    const perZoneOcc = Math.round(snapshot.occupancy / 4);
    return [
      { id: 'A', capacity: perZoneCap, occupied: Math.min(perZoneCap, perZoneOcc) },
      { id: 'B', capacity: perZoneCap, occupied: Math.min(perZoneCap, Math.max(0, perZoneOcc - 1)) },
      { id: 'C', capacity: perZoneCap, occupied: Math.min(perZoneCap, perZoneOcc) },
      {
        id: 'D',
        capacity: Math.max(1, snapshot.capacity - perZoneCap * 3),
        occupied: Math.max(0, snapshot.occupancy - perZoneOcc * 2 - Math.max(0, perZoneOcc - 1)),
      },
    ];
  }, [zones, snapshot.capacity, snapshot.occupancy]);

  /** Dwell buckets from pairing entries with exits */
  const dwell = useMemo(() => {
    const todayEvents = events.filter((e) => e.ts >= today).sort((a, b) => a.ts - b.ts);
    const open: number[] = [];
    const closed: number[] = [];
    for (const e of todayEvents) {
      if (e.direction === 'in') open.push(e.ts);
      else if (open.length) closed.push((e.ts - open.shift()!) / 3600000);
    }
    const b = [
      { label: '< 1 h', count: 0 },
      { label: '1 – 3 h', count: 0 },
      { label: '3 – 8 h', count: 0 },
      { label: '8 – 24 h', count: 0 },
      { label: '> 24 h', count: 0 },
    ];
    for (const h of closed) {
      if (h < 1) b[0].count++;
      else if (h < 3) b[1].count++;
      else if (h < 8) b[2].count++;
      else if (h < 24) b[3].count++;
      else b[4].count++;
    }
    const avgDwell = closed.length ? closed.reduce((a, c) => a + c, 0) / closed.length : 0;
    return { buckets: b, avgDwell, longest: Math.max(...closed, 0) };
  }, [events, today]);

  const isToday = dayOffset === 0;

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* Summary */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-label text-textMuted">Free right now</p>
          <p className="mt-1 tabular text-h1 text-text">{snapshot.free}</p>
          <div className="mt-2">
            <StatusPill status={snapshot.status} />
          </div>
        </Card>
        <Card>
          <p className="text-label text-textMuted">Entries {isToday ? 'today' : 'that day'}</p>
          <p className="mt-1 tabular text-h1 text-info">{dayTotals.entries}</p>
          <p className="mt-2 text-caption text-textMuted">via Main Gate</p>
        </Card>
        <Card>
          <p className="text-label text-textMuted">Exits {isToday ? 'today' : 'that day'}</p>
          <p className="mt-1 tabular text-h1 text-danger">{dayTotals.exits}</p>
          <p className="mt-2 text-caption text-textMuted">via Main Gate</p>
        </Card>
        <Card>
          <p className="text-label text-textMuted">Busiest hour</p>
          <p className="mt-1 tabular text-h1 text-text">{String(busiest.hour).padStart(2, '0')}:00</p>
          <p className="mt-2 tabular text-caption text-textMuted">
            {busiest.entries} in · {busiest.exits} out
          </p>
        </Card>
      </div>

      <ForecastCard />

      {/* Campus Zone Map + Live Zone Occupancy */}
      <Card>
        <SectionTitle
          right={
            <span className="text-caption text-textFaint">
              1 Main Gate · {displayZones.length} Sensor Zones ({source === 'live' ? 'ESP32 Live' : 'Prototype Scale'})
            </span>
          }
        >
          Campus Parking Zone Map — KKTTF (PFI 2)
        </SectionTitle>

        <div className="grid gap-4 lg:grid-cols-3 lg:gap-6">
          {/* Left: Static Architectural Site Plan */}
          <div className="overflow-hidden rounded-lg border border-border bg-surfaceRaised lg:col-span-2">
            <img
              src="./assets/kkttf-plan.jpeg"
              alt="Kolej Kediaman Tuanku Tengku Fauziah Parking Zone Allocation Plan"
              className="h-full w-full object-cover"
            />
          </div>

          {/* Right: Real-time Zone Status Cards */}
          <div className="flex flex-col justify-between gap-3">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-1">
              {displayZones.map((z) => {
                const freeInZone = Math.max(0, z.capacity - z.occupied);
                const fillPct = z.capacity ? Math.round((z.occupied / z.capacity) * 100) : 0;
                const meta = ZONE_META[z.id] ?? { label: `Zone ${z.id}`, dot: 'bg-primary' };

                return (
                  <div
                    key={z.id}
                    className="rounded-md border border-border bg-surfaceRaised p-3"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className={cx('h-2.5 w-2.5 rounded-full', meta.dot)} />
                        <span className="text-label font-semibold text-text">Zone {z.id}</span>
                        <span className="text-caption text-textFaint">· {meta.label}</span>
                      </div>
                      <span className="tabular text-caption text-textFaint">{fillPct}%</span>
                    </div>

                    <div className="mt-1.5 flex items-baseline justify-between">
                      <p className="tabular text-h3 leading-none text-text">
                        {freeInZone} <span className="text-caption font-normal text-textFaint">free of {z.capacity}</span>
                      </p>
                      <span
                        className={cx(
                          'text-caption font-medium',
                          fillPct >= 90 ? 'text-danger' : fillPct >= 70 ? 'text-warn' : 'text-success'
                        )}
                      >
                        {fillPct >= 90 ? 'Full' : fillPct >= 70 ? 'Filling Fast' : 'Available'}
                      </span>
                    </div>

                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border">
                      <div
                        className={cx(
                          'h-full rounded-full transition-[width] duration-slow',
                          fillPct >= 90
                            ? 'bg-danger'
                            : fillPct >= 70
                              ? 'bg-warn'
                              : 'bg-success'
                        )}
                        style={{ width: `${fillPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <p className="text-caption text-textFaint">
              Single Main Gate entry/exit point with dedicated IR sensors installed across Zones A, B, C, and D.
            </p>
          </div>
        </div>
      </Card>

      {/* Histogram */}
      <Card>
        <SectionTitle
          right={
            <div className="no-scrollbar flex max-w-full gap-1 overflow-x-auto">
              {days
                .slice()
                .reverse()
                .map((d, i) => (
                  <button
                    key={d.start}
                    onClick={() => setDayOffset(i)}
                    className={cx(
                      'shrink-0 rounded-md px-3 py-1 text-caption transition-colors',
                      i === dayOffset
                        ? 'bg-primary/15 text-primary'
                        : 'text-textFaint hover:bg-surfaceRaised hover:text-textMuted'
                    )}
                  >
                    {i === 0 ? 'Today' : d.label}
                  </button>
                ))}
            </div>
          }
        >
          Entries and exits — {selected.label}
        </SectionTitle>
        <TrafficHistogram
          buckets={buckets}
          height={240}
          nowHour={isToday ? new Date().getHours() : undefined}
        />
        <p className="mt-4 text-caption text-textFaint">
          Hourly Main Gate counts for {lotName}. Each pair of bars is one hour; the faint line marks the
          current hour.
        </p>
      </Card>

      {/* Guard controls + hardware sensor activity feed (Admin only) */}
      {(can('count.adjust') || can('view.events')) && (
        <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
          <GuardControls />
          {can('view.events') && <GateActivity />}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        <Card>
          <SectionTitle>Turnover today</SectionTitle>
          <dl className="space-y-3">
            {[
              ['Entries', snapshot.todayEntries],
              ['Exits', snapshot.todayExits],
              ['Average dwell', dwell.avgDwell ? `${dwell.avgDwell.toFixed(1)} h` : '—'],
              ['Longest closed session', dwell.longest ? `${dwell.longest.toFixed(1)} h` : '—'],
              ['Currently inside', String(snapshot.occupancy)],
            ].map(([k, v]) => (
              <div
                key={String(k)}
                className="flex items-baseline justify-between border-b border-border pb-2 last:border-0"
              >
                <dt className="text-body text-textMuted">{k}</dt>
                <dd className="tabular text-h3 text-text">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card>
          <SectionTitle>Peak windows this week</SectionTitle>
          <ul className="space-y-3">
            {[
              ['Mon – Thu', '19:00 – 22:30', '94%', 'text-danger'],
              ['Friday', '19:30 – 23:00', '89%', 'text-warn'],
              ['Saturday', '18:00 – 22:00', '85%', 'text-warn'],
              ['Sunday', '15:00 – 20:00', '74%', 'text-success'],
            ].map(([d, w, pct, tone]) => (
              <li
                key={d}
                className="flex items-center justify-between border-b border-border pb-2 last:border-0"
              >
                <div>
                  <div className="text-body text-text">{d}</div>
                  <div className="tabular text-caption text-textFaint">{w}</div>
                </div>
                <span className={cx('tabular text-h3', tone)}>{pct}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

export function Peaks() {
  const { series } = useStore();
  const cells = useMemo(() => buildHeatmap(series), [series]);

  return (
    <div className="space-y-4 lg:space-y-6">
      <ForecastCard />

      <Card>
        <SectionTitle
          right={<span className="text-caption text-textFaint">mean occupancy, 14 days</span>}
        >
          Occupancy by day and hour
        </SectionTitle>
        <Heatmap cells={cells} />
      </Card>

      <Card>
        <SectionTitle>Dwell time distribution</SectionTitle>
        <DwellBars
          buckets={[
            { label: '< 1 h', count: 38 },
            { label: '1 – 3 h', count: 96 },
            { label: '3 – 8 h', count: 142 },
            { label: '8 – 24 h', count: 61 },
            { label: '> 24 h', count: 7 },
          ]}
        />
        <p className="mt-4 text-caption text-textFaint">
          A hostel lot should turn over about once a day. A long tail above 24 h usually means
          missed exit events.
        </p>
      </Card>
    </div>
  );
}