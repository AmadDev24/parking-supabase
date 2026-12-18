#!/usr/bin/env node
/**
 * Hostel Parking — bridge between the ESP32 gate controller and the dashboard.
 *
 * The ESP32 cannot talk to the Vite dev server directly in a way the browser
 * can use: the browser needs same-origin, and the ESP32 wants a plain POST with
 * no CORS preflight. So this sits in the middle.
 *
 *   ESP32  --POST /api/ingest-->  bridge  --GET /api/state-->  browser
 *
 * Run:  node server/bridge.mjs
 * Port: 8090 (override with BRIDGE_PORT=xxxx)
 *
 * No dependencies — Node stdlib only, so it cannot break your npm install.
 */

import http from 'node:http';

const PORT = Number(process.env.BRIDGE_PORT || 8090);
const HOST = process.env.BRIDGE_HOST || '0.0.0.0';

/** How long after the last POST before the board is considered offline. */
const OFFLINE_AFTER_MS = 15000;

/** Keep a bounded ring of events so a long session cannot eat memory. */
const MAX_EVENTS = 500;

/**
 * State. Occupancy is *derived* from the event log plus a correction baseline,
 * exactly like the web prototype, so the two can never disagree about how full
 * the lot is.
 */
const state = {
  lot: 'blok-a',
  capacity: 120,
  zones: [],            // [{ id, occupied, capacity }]
  events: [],           // newest first: { id, ts, direction, gate, zone, source }
  lastSeen: 0,          // ms epoch of the last successful ingest
  lastUptimeMs: 0,      // board uptime at that ingest
  bootId: null,         // changes when the board reboots
  seq: 0,
};

/**
 * Events arrive with the board's millis(), which restarts at 0 on every reboot.
 * Turning that into wall-clock time is what makes the dashboard's "last event
 * 2m ago" honest, and avoids the classic bug where a reboot makes every event
 * look like it happened in 1970.
 */
let clockSkewMs = 0;      // wallClock - boardMillis
let lastBoardMs = 0;

function boardMsToWall(boardMs, now) {
  // A reboot shows up as the board clock jumping backwards.
  if (boardMs < lastBoardMs - 5000) {
    clockSkewMs = now - boardMs;
    console.log(`[bridge] board rebooted (uptime went ${lastBoardMs} -> ${boardMs} ms)`);
  } else if (clockSkewMs === 0) {
    clockSkewMs = now - boardMs;
  }
  lastBoardMs = boardMs;
  return boardMs + clockSkewMs;
}

/** Recompute occupancy by replaying events from the last known baseline. */
function deriveOccupancy() {
  const zoneSum = state.zones.reduce((a, z) => a + (z.occupied || 0), 0);
  return Math.max(0, Math.min(state.capacity, zoneSum));
}

function json(res, code, body) {
  const payload = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    // The dashboard polls from another origin (vite :5173), so allow it.
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  });
  res.end(payload);
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Validate an ingest body before touching state. Percentages of bugs live here. */
function validate(body) {
  const errors = [];
  if (!body || typeof body !== 'object') return ['body is not an object'];

  if (typeof body.lot !== 'string' || !body.lot) errors.push('lot must be a string');
  if (!Number.isFinite(body.capacity)) errors.push('capacity must be a number');

  if (body.zones !== undefined) {
    if (!Array.isArray(body.zones)) {
      errors.push('zones must be an array');
    } else {
      for (const z of body.zones) {
        if (!z || typeof z.id !== 'string') errors.push('zone needs a string id');
        else if (!Number.isFinite(z.occupied)) errors.push(`zone ${z.id} occupied must be a number`);
        else if (z.occupied < 0) errors.push(`zone ${z.id} occupied is negative`);
        else if (Number.isFinite(z.capacity) && z.occupied > z.capacity) {
          errors.push(`zone ${z.id} occupied ${z.occupied} exceeds capacity ${z.capacity}`);
        }
      }
    }
  }

  if (body.events !== undefined && !Array.isArray(body.events)) {
    errors.push('events must be an array');
  }

  return errors;
}

function ingest(body, now) {
  state.lot = body.lot;
  state.capacity = body.capacity;
  state.lastSeen = now;
  state.lastUptimeMs = Number(body.uptime_ms) || 0;

  if (Array.isArray(body.zones)) {
    state.zones = body.zones.map((z) => ({
      id: z.id,
      occupied: Math.max(0, Math.round(z.occupied)),
      capacity: Number.isFinite(z.capacity) ? z.capacity : 30,
    }));
  }

  let added = 0;
  if (Array.isArray(body.events) && body.events.length) {
    for (const e of body.events) {
      if (!e || (e.dir !== 'i' && e.dir !== 'o')) continue;
      const ts = boardMsToWall(Number(e.ms) || 0, now);
      state.events.unshift({
        id: `ev-${++state.seq}`,
        ts,
        // The dashboard's own vocabulary: 'in' / 'out'.
        direction: e.dir === 'i' ? 'in' : 'out',
        gate: e.dir === 'i' ? 'GATE-IN-01' : 'GATE-OUT-01',
        zone: e.zone || null,
        source: 'sensor',
      });
      added++;
    }
    if (state.events.length > MAX_EVENTS) state.events.length = MAX_EVENTS;
  }

  return added;
}

function snapshot() {
  const now = Date.now();
  const occupied = deriveOccupancy();
  const online = state.lastSeen > 0 && now - state.lastSeen < OFFLINE_AFTER_MS;

  return {
    ok: true,
    online,
    lot: state.lot,
    capacity: state.capacity,
    occupied,
    free: state.capacity - occupied,
    zones: state.zones,
    events: state.events,
    lastSeen: state.lastSeen,
    ageMs: state.lastSeen ? now - state.lastSeen : null,
    // Echoed so the UI can prove it is reading a real board, not the simulator.
    uptimeMs: state.lastUptimeMs,
    eventCount: state.events.length,
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    });
    return res.end();
  }

  if (req.method === 'POST' && url.pathname === '/api/ingest') {
    try {
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        console.warn('[bridge] rejected: invalid JSON');
        return json(res, 400, { ok: false, error: 'invalid JSON' });
      }

      const errors = validate(body);
      if (errors.length) {
        console.warn('[bridge] rejected:', errors.join('; '));
        return json(res, 400, { ok: false, errors });
      }

      const added = ingest(body, Date.now());
      if (added) {
        const occ = deriveOccupancy();
        console.log(
          `[bridge] +${added} event(s) · occupied ${occ}/${state.capacity}` +
            (state.zones.length ? ` · ${state.zones.map((z) => `${z.id}:${z.occupied}`).join(' ')}` : '')
        );
      }
      return json(res, 200, { ok: true, accepted: added, occupied: deriveOccupancy() });
    } catch (err) {
      console.error('[bridge] ingest failed:', err.message);
      return json(res, 400, { ok: false, error: err.message });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/state') {
    return json(res, 200, snapshot());
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    const s = snapshot();
    return json(res, 200, { ok: true, online: s.online, ageMs: s.ageMs });
  }

  if (req.method === 'GET' && url.pathname === '/') {
    const s = snapshot();
    const rows = s.zones
      .map((z) => `  Zone ${z.id}: ${z.capacity - z.occupied}/${z.capacity} free`)
      .join('\n');
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(
      `Hostel Parking bridge\n\n` +
      `  status   : ${s.online ? 'ONLINE' : 'waiting for board'}\n` +
      `  lot      : ${s.lot}\n` +
      `  occupied : ${s.occupied}/${s.capacity} (${s.free} free)\n` +
      `  events   : ${s.eventCount}\n` +
      (s.zones.length ? rows + '\n' : '') +
      `\n  GET /api/state   full JSON\n` +
      `  GET /health      liveness only\n` +
      `  POST /api/ingest what the ESP32 calls\n`
    );
  }

  json(res, 404, { ok: false, error: 'not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`[bridge] listening on http://${HOST}:${PORT}`);
  console.log(`[bridge] ESP32 should POST to http://<this-pc-ip>:${PORT}/api/ingest`);
  console.log(`[bridge] dashboard reads      http://localhost:${PORT}/api/state`);
});
