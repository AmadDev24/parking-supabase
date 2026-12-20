/**
 * Proves the live gate actually advances with the wall clock, and that replaying
 * its events reproduces the occupancy it reports. Run: npx tsx scripts/verify-live.ts
 */
import { LiveGate, backfill, CAPACITY } from '../src/api/mock';
import type { ParkingEvent } from '../src/api/types';

const now = Date.now();
const hist = backfill(14, now);
const startOcc = hist.series.at(-1)!.occupancy;

console.log(`backfill: ${hist.events.length} events, ${hist.series.length} points, ends at ${startOcc} occupied`);
console.log(`backfill curve last 6 pts: ${hist.series.slice(-6).map((p) => p.occupancy).join(' → ')}`);

// --- 1x: 30 simulated seconds of wall clock should produce ~0 events
{
  const g = new LiveGate(startOcc, now);
  let events = 0;
  for (let s = 1; s <= 30; s++) events += g.tick(now + s * 1000, 1).length;
  console.log(`\n1x for 30s: ${events} events (expected 0–1 at this hour)`);
}

// --- 600x: 5 simulated minutes of wall clock ≈ 50 simulated minutes
{
  const g = new LiveGate(startOcc, now);
  let events = 0;
  const perTick: number[] = [];
  for (let s = 1; s <= 300; s++) {
    const n = g.tick(now + s * 1000, 600).length;
    events += n;
    if (n) perTick.push(n);
  }
  console.log(`600x for 5 min : ${events} events across ${perTick.length} ticks with traffic`);
  console.log(`  occupancy ${startOcc} → ${g.currentOccupancy} (capacity ${CAPACITY})`);
  console.log(`  events/tick with traffic: max ${Math.max(...perTick, 0)}`);
}

// --- replay check: is the reported count explainable from the events?
{
  const g = new LiveGate(60, now);
  const emitted: { direction: string }[] = [];
  for (let s = 1; s <= 600; s++) emitted.push(...g.tick(now + s * 1000, 600));
  const replayed = emitted.reduce((a, e) => a + (e.direction === 'in' ? 1 : -1), 60);
  const clamped = Math.max(0, Math.min(CAPACITY, replayed));
  console.log(`\nreplay check  : replayed=${clamped} simulator=${g.currentOccupancy} match=${clamped === g.currentOccupancy}`);
}

// --- timestamps must be monotonic and never in the future
{
  const g = new LiveGate(80, now);
  const evts: ParkingEvent[] = [];
  for (let s = 1; s <= 200; s++) evts.push(...g.tick(now + s * 1000, 600));
  const future = evts.filter((e) => e.ts > now + 200 * 1000 + 1000).length;
  const sorted = evts.every((e, i) => i === 0 || e.ts >= evts[i - 1].ts);
  console.log(`timestamps    : ${evts.length} events, sorted=${sorted}, any-in-future=${future > 0}`);
}

// --- 24h at 60x, sampled per simulated hour, should stay inside bounds
{
  const g = new LiveGate(startOcc, now);
  const seen: number[] = [];
  // 60 ticks, each advancing one simulated hour (60 real minutes would be too
  // slow; 1 real minute at 60x = 1 simulated hour).
  for (let s = 1; s <= 60; s++) {
    g.tick(now + s * 60_000, 60);
    seen.push(g.currentOccupancy);
  }
  console.log(
    `\n24h sweep     : occupancy ${Math.min(...seen)}–${Math.max(...seen)}` +
      ` (never <0: ${Math.min(...seen) >= 0}, never >cap: ${Math.max(...seen) <= CAPACITY})`
  );
}
