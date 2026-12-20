#!/usr/bin/env node
/**
 * Fake ESP32 gate controller.
 *
 * Speaks the *identical* protocol as firmware/Hostel_Parking_esp.ino: same
 * endpoint, same JSON body, same uptime_ms/ms fields. Its only purpose is to let
 * you (and me) prove /api/ingest + Supabase + dashboard work with no hardware on the desk.
 *
 *   node server/simulate_board.mjs            # 4 zones, ~2 s heartbeat
 *   node server/simulate_board.mjs --traffic  # generate car movements
 *   DEVICE_INGEST_KEY=xxx INGEST_URL=https://<app>.vercel.app/api/ingest node server/simulate_board.mjs
 *
 * If the dashboard shows these numbers, switching to the real ESP32 is only a
 * change of who sends the POST.
 */

// Where to POST. `vercel dev` serves the API on :3000; point it at your
// deployment to test production:  INGEST_URL=https://<app>.vercel.app/api/ingest
const INGEST_URL = process.env.INGEST_URL || 'http://127.0.0.1:3000/api/ingest';
const DEVICE_KEY = process.env.DEVICE_INGEST_KEY || '';
const TRAFFIC = process.argv.includes('--traffic');

const ZONES = ['A', 'B', 'C', 'D'];
const BAYS = 30;
const CAPACITY = ZONES.length * BAYS;

// Start part-filled, which is realistic for a hostel lot in the evening.
const occupied = { A: 18, B: 22, C: 9, D: 24 };

const bootMs = Date.now();
const uptime = () => Date.now() - bootMs;

/** The exact body shape the .ino builds. */
function buildBody(events) {
  return {
    lot: 'blok-a',
    capacity: CAPACITY,
    uptime_ms: uptime(),
    zones: ZONES.map((id) => ({
      id,
      occupied: occupied[id],
      capacity: BAYS,
    })),
    events,
  };
}

let seq = 0;

function randomEvent() {
  const zone = ZONES[Math.floor(Math.random() * ZONES.length)];
  const dir = Math.random() < 0.55 ? 'i' : 'o'; // more arrivals than exits at peak

  if (dir === 'i' && occupied[zone] >= BAYS) return null;
  if (dir === 'o' && occupied[zone] <= 0) return null;

  occupied[zone] += dir === 'i' ? 1 : -1;
  seq++;
  return {
    // Board-relative time, exactly like millis() on the ESP32.
    ms: uptime() - Math.floor(Math.random() * 1500),
    zone,
    dir,
  };
}

async function post(body) {
  const res = await fetch(INGEST_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Key': DEVICE_KEY },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`HTTP ${res.status}: ${text}`);
  }
  return res.json();
}

async function tick() {
  const events = [];
  if (TRAFFIC) {
    // 0-2 cars per heartbeat, so the log fills at a watchable rate.
    const n = Math.random() < 0.45 ? 0 : Math.random() < 0.8 ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const e = randomEvent();
      if (e) events.push(e);
    }
  }

  const body = buildBody(events);
  try {
    const out = await post(body);
    const free = CAPACITY - ZONES.reduce((a, z) => a + occupied[z], 0);
    const zoneStr = ZONES.map((z) => `${z}:${occupied[z]}`).join(' ');
    console.log(
      `[board] up ${String(Math.round(uptime() / 1000)).padStart(4)}s · ` +
        `${zoneStr} · free ${String(free).padStart(3)}` +
        (events.length ? ` · +${events.length} ev` : '') +
        ` · server says occupied=${out.occupied}`
    );
  } catch (err) {
    console.error(`[board] POST failed (${err.message}) — is vercel dev running and DEVICE_INGEST_KEY set?`);
  }
}

console.log(`[board] simulating ESP32 -> ${INGEST_URL}`);
if (!DEVICE_KEY) console.warn('[board] DEVICE_INGEST_KEY is empty; the server will answer 401');
console.log(`[board] traffic ${TRAFFIC ? 'ON' : 'OFF (pass --traffic to move cars)'}`);
console.log(`[board] ${ZONES.length} zones x ${BAYS} bays = ${CAPACITY} bays\n`);

tick();
setInterval(tick, 2000);
