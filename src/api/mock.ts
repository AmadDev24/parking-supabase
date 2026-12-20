import type { Correction, ParkingEvent } from './types';

export const CAPACITY = 120;
export const LOT_NAME = 'Kolej Kediaman Tuanku Tengku Fauziah';

const MIN_MS = 60 * 1000;
const BUCKET_MS = 5 * MIN_MS;
const DAY_MS = 24 * 60 * MIN_MS;

/** Deterministic PRNG so the backfilled history is identical on every reload. */
function mulberry32(seed: number) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Hostel shape: cars leave for class in the morning, trickle back through the
 * afternoon, the lot is fullest after dinner. Peak 19:00–22:30, trough 09:00–11:00.
 * The same curve drives the historical backfill and the live simulator's arrival
 * pressure, so a live count and its curve cannot disagree.
 */
function targetOccupancy(hour: number, weekend: boolean): number {
  const curve: Array<[number, number]> = weekend
    ? [
        [0, 0.8], [3, 0.74], [6, 0.56], [9, 0.44], [12, 0.52],
        [15, 0.6], [18, 0.72], [21, 0.85], [24, 0.8],
      ]
    : [
        [0, 0.63], [3, 0.56], [6, 0.32], [7.5, 0.18], [9, 0.14],
        [11, 0.2], [13, 0.32], [15, 0.45], [17, 0.6], [19, 0.88],
        [21, 0.94], [22.5, 0.88], [24, 0.72],
      ];
  for (let i = 0; i < curve.length - 1; i++) {
    const [h0, v0] = curve[i];
    const [h1, v1] = curve[i + 1];
    if (hour >= h0 && hour <= h1) {
      const t = (hour - h0) / (h1 - h0);
      const eased = t * t * (3 - 2 * t);
      return v0 + (v1 - v0) * eased;
    }
  }
  return curve[curve.length - 1][1];
}

export interface OccupancyPoint {
  ts: number;
  occupancy: number;
  free: number;
  pct: number;
}

export interface Simulation {
  events: ParkingEvent[];
  series: OccupancyPoint[];
}

let seqCounter = 0;

function makeEvent(ts: number, direction: 'in' | 'out'): ParkingEvent {
  return {
    id: `ev-${(seqCounter++).toString(36).padStart(6, '0')}`,
    ts: Math.round(ts),
    direction,
    gate: direction === 'in' ? 'GATE-IN-01' : 'GATE-OUT-01',
    source: 'sensor',
  };
}

/**
 * Backfill the last `days` days of gate events ending at `now`.
 *
 * Each bucket moves occupancy toward the day's target, but arrivals and
 * departures are always generated *together*: a real gate does not have a day
 * with 96 entries and zero exits. The net change is split into gross traffic —
 * the larger of the gap and a churn floor — so the histogram shows plausible,
 * balanced entry/exit bars instead of one-sided spikes.
 */
export function backfill(days: number, now: number): Simulation {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const from = start.getTime() - (days - 1) * DAY_MS;

  const rnd = mulberry32(20261104);
  const events: ParkingEvent[] = [];
  const series: OccupancyPoint[] = [];
  let occupancy = Math.round(CAPACITY * 0.6);

  for (let ts = from; ts <= now; ts += BUCKET_MS) {
    const d = new Date(ts);
    const hour = d.getHours() + d.getMinutes() / 60;
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    const target = Math.round(targetOccupancy(hour, weekend) * CAPACITY);

    const delta = Math.max(-6, Math.min(6, target - occupancy));

    /*
     * Gross traffic per 5-minute bucket. `churn` is a *paired* in+out count, so
     * the net stays exactly `delta` while the bars look like a real gate.
     *
     * Scale check: 288 buckets/day, so ~0.35 churn per bucket gives roughly
     * 100 paired movements a day on top of the net swing — about 300 events for
     * a 120-bay hostel lot, which is a plausible turnover. Raising this makes
     * the histogram look busy but stops being believable.
     */
    const churn = rnd() < 0.35 ? 1 : 0;
    const arriveCount = Math.min(
      Math.max(0, delta) + churn,
      Math.max(0, CAPACITY - occupancy)
    );
    const leaveCount = Math.min(Math.max(0, -delta) + churn, Math.max(0, occupancy));

    for (let k = 0; k < arriveCount; k++) {
      events.push(makeEvent(ts + rnd() * (BUCKET_MS - 1000), 'in'));
      occupancy++;
    }
    for (let k = 0; k < leaveCount; k++) {
      events.push(makeEvent(ts + rnd() * (BUCKET_MS - 1000), 'out'));
      occupancy--;
    }
    occupancy = Math.max(0, Math.min(CAPACITY, occupancy));

    series.push({
      ts,
      occupancy,
      free: CAPACITY - occupancy,
      pct: (occupancy / CAPACITY) * 100,
    });
  }

  return { events: events.sort((a, b) => a.ts - b.ts), series };
}

/** Stuck sessions and tailgating, for the event-log anomaly column. */
export function seedAnomalies(now: number): ParkingEvent[] {
  return [
    // Two entries in the same second: tailgating, only one likely counted.
    { id: 'ev-anom-1', ts: now - 4 * MIN_MS, direction: 'in', gate: 'GATE-IN-01', source: 'sensor' },
    { id: 'ev-anom-2', ts: now - 4 * MIN_MS, direction: 'in', gate: 'GATE-IN-01', source: 'sensor' },
    // Entered 41 hours ago, never exited.
    { id: 'ev-anom-3', ts: now - 41 * 60 * MIN_MS, direction: 'in', gate: 'GATE-IN-01', source: 'sensor' },
  ];
}

/**
 * Prior manual corrections, calibrated to the occupancy the backfill actually
 * held. A hardcoded baseline would silently override the replayed truth.
 */
export function seedCorrections(series: OccupancyPoint[], now: number): Correction[] {
  const at = (ts: number) => {
    let best = series[0];
    for (const p of series) if (p.ts <= ts) best = p;
    return best?.occupancy ?? 0;
  };
  const t1 = now - 26 * 60 * MIN_MS;
  const t2 = now - 3 * 60 * MIN_MS;
  return [
    {
      id: 'c-1',
      ts: t1,
      operator: 'Officer Rahim',
      previous: at(t1) + 2,
      next: at(t1),
      reason: 'Van reversed out after entering — counted twice',
    },
    {
      id: 'c-2',
      ts: t2,
      operator: 'Officer Rahim',
      previous: at(t2) - 2,
      next: at(t2),
      reason: 'Two cars tailgated through the entry gate',
    },
  ];
}

/** Knuth's method — fine for the small lambdas used here. */
function poisson(rnd: () => number, lambda: number): number {
  if (lambda <= 0) return 0;
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rnd();
  } while (p > L && k < 40);
  return k - 1;
}

function rateCurve(curve: Array<[number, number]>, hour: number) {
  for (let i = 0; i < curve.length - 1; i++) {
    const [h0, v0] = curve[i];
    const [h1, v1] = curve[i + 1];
    if (hour >= h0 && hour <= h1) {
      const t = (hour - h0) / (h1 - h0);
      return v0 + (v1 - v0) * t;
    }
  }
  return 6;
}

/**
 * Live gate simulator.
 *
 * Runs against the real wall clock: `tick(Date.now())` emits whatever vehicles
 * arrived or left since the previous tick. At 1× this is genuinely real-time —
 * a quiet hour really does produce only a handful of cars, and a tick usually
 * returns nothing. `speed` is a rate multiplier for demoing (it scales how many
 * cars per minute, never the timestamps), so the event log stays honest about
 * when things actually happened.
 */
export class LiveGate {
  private lastTick: number;
  private rnd: () => number;
  private occupancy: number;
  private idSeq = 0;

  constructor(startOccupancy: number, now: number) {
    this.occupancy = startOccupancy;
    this.lastTick = now;
    this.rnd = mulberry32(now & 0xffffff);
  }

  private arrivalRate(hour: number, weekend: boolean) {
    // cars per hour that want to enter
    return rateCurve(
      weekend
        ? [[0, 6], [7, 3], [10, 6], [14, 10], [18, 16], [21, 22], [24, 10]]
        : [[0, 8], [6, 22], [9, 6], [12, 8], [15, 12], [17, 26], [19, 34], [21, 30], [23, 14], [24, 8]],
      hour
    );
  }

  private departureRate(hour: number, weekend: boolean) {
    return rateCurve(
      weekend
        ? [[0, 3], [8, 6], [12, 10], [16, 12], [20, 8], [24, 4]]
        : [[0, 4], [7, 26], [9, 30], [12, 14], [15, 10], [18, 14], [21, 10], [23, 7], [24, 4]],
      hour
    );
  }

  /**
   * Advance to `now`, returning every gate event that occurred in between.
   * A tick that produced no vehicles returns [] — that is normal, not a bug.
   */
  tick(now: number, speed = 1): ParkingEvent[] {
    if (now <= this.lastTick) return [];
    const elapsedMs = now - this.lastTick;
    this.lastTick = now;

    const d = new Date(now);
    const hour = d.getHours() + d.getMinutes() / 60;
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    const target = Math.round(targetOccupancy(hour, weekend) * CAPACITY);

    const elapsedH = (elapsedMs / 3_600_000) * speed;
    const out: ParkingEvent[] = [];

    // Arrivals. When the lot is already above its daily target, arriving cars
    // are mostly turned away (they circle and leave) — this keeps live occupancy
    // pinned near the curve instead of drifting to 0 or to capacity over hours.
    const overTarget = this.occupancy - target;
    const arrivalPressure = overTarget > 0 ? Math.max(0.05, 1 - overTarget / 14) : 1;
    let arrivals = poisson(this.rnd, this.arrivalRate(hour, weekend) * elapsedH * arrivalPressure);
    arrivals = Math.min(arrivals, Math.max(0, CAPACITY - this.occupancy));
    for (let i = 0; i < arrivals; i++) {
      out.push(makeEvent(now - this.rnd() * elapsedMs, 'in'));
      this.occupancy++;
    }

    // Departures scale with how full the lot is.
    const fill = this.occupancy / CAPACITY;
    let departures = poisson(
      this.rnd,
      this.departureRate(hour, weekend) * elapsedH * Math.min(1, fill * 1.4)
    );
    departures = Math.min(departures, this.occupancy);
    for (let i = 0; i < departures; i++) {
      out.push(makeEvent(now - this.rnd() * elapsedMs, 'out'));
      this.occupancy--;
    }

    return out.sort((a, b) => a.ts - b.ts);
  }

  /** Jump the simulated occupancy, e.g. after a manual correction. */
  setOccupancy(n: number) {
    this.occupancy = Math.max(0, Math.min(CAPACITY, n));
  }

  get currentOccupancy() {
    return this.occupancy;
  }

  get seq() {
    return this.idSeq++;
  }
}

export interface HeatCell {
  dow: number;
  hour: number;
  pct: number;
}

/** Day-of-week × hour mean occupancy — the basis of the peak-hours heatmap. */
export function buildHeatmap(series: OccupancyPoint[]): HeatCell[] {
  const sums = new Map<string, { sum: number; n: number }>();
  for (const p of series) {
    const d = new Date(p.ts);
    const key = `${d.getDay()}-${d.getHours()}`;
    const cur = sums.get(key) ?? { sum: 0, n: 0 };
    cur.sum += p.pct;
    cur.n += 1;
    sums.set(key, cur);
  }
  const cells: HeatCell[] = [];
  for (let dow = 0; dow < 7; dow++) {
    for (let hour = 0; hour < 24; hour++) {
      const cur = sums.get(`${dow}-${hour}`);
      cells.push({ dow, hour, pct: cur ? cur.sum / cur.n : 0 });
    }
  }
  return cells;
}
