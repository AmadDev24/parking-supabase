/**
 * Checks that each backfilled day has roughly balanced entries and exits —
 * a real gate cannot have 2 cars in and 62 out on the same day.
 */
import { backfill, CAPACITY } from '../src/api/mock';

const now = Date.now();
const { events, series } = backfill(14, now);

const dayKey = (ts: number) => {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

const perDay = new Map<number, { in: number; out: number }>();
for (const e of events) {
  const k = dayKey(e.ts);
  const cur = perDay.get(k) ?? { in: 0, out: 0 };
  if (e.direction === 'in') cur.in++;
  else cur.out++;
  perDay.set(k, cur);
}

console.log('day                 in    out   net   opening→closing occupancy');
const days = [...perDay.keys()].sort((a, b) => a - b);
for (const k of days) {
  const { in: i, out } = perDay.get(k)!;
  const open = series.find((p) => p.ts >= k)?.occupancy ?? 0;
  const close = [...series].reverse().find((p) => p.ts < k + 86_400_000)?.occupancy ?? 0;
  const label = new Date(k).toLocaleDateString("en-CA");
  console.log(
    `${label}       ${String(i).padStart(3)}   ${String(out).padStart(3)}   ${String(i - out).padStart(4)}   ${open} → ${close}`
  );
}

const totals = [...perDay.values()].reduce((a, b) => ({ in: a.in + b.in, out: a.out + b.out }), {
  in: 0,
  out: 0,
});
console.log(
  `\ntotals over ${days.length} days: ${totals.in} in, ${totals.out} out ` +
    `(ratio ${(totals.out / Math.max(1, totals.in)).toFixed(2)})`
);

// Bounds check across the whole series
const occ = series.map((p) => p.occupancy);
console.log(`occupancy range: ${Math.min(...occ)}–${Math.max(...occ)} (capacity ${CAPACITY})`);
