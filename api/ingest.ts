/**
 * POST /api/ingest — what the ESP32 gate controller calls (replaces server/bridge.mjs).
 *
 * Same JSON body the firmware already builds:
 *   { lot, capacity, uptime_ms, zones: [{id, occupied, capacity}], events: [{ms, zone, dir: 'i'|'o'}] }
 *
 * Plus one header:  X-Device-Key: <DEVICE_INGEST_KEY>
 *
 * Event times arrive as the board's millis(), which restarts at 0 on reboot. The
 * old bridge kept a clock-skew offset in memory; a serverless function has no
 * memory between calls, so each event is placed at  now - (uptime_ms - ms),
 * i.e. "this many ms before the board sent the request". That needs nothing
 * stored and survives reboots.
 *
 * Everything is written by one Postgres function, ingest_board(), so a heartbeat
 * is atomic: events, zone counts and last_seen land together or not at all.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Helpers are inlined per function on purpose: Vercel bundles each file in api/ on its own.
/**
 * Server-side Supabase client for Vercel Functions. Uses the service-role key,
 * which bypasses Row Level Security, so it must never reach the browser: set
 * SUPABASE_SERVICE_ROLE_KEY in Vercel without the VITE_ prefix.
 */
function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) must be set in Vercel');
  }
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

function lotId(req: Request): string {
  const fromQuery = new URL(req.url).searchParams.get('lot');
  return fromQuery || process.env.LOT_ID || 'main';
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, X-Device-Key',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    },
  });
}


type IngestBody = {
  lot?: unknown;
  capacity?: unknown;
  uptime_ms?: unknown;
  zones?: unknown;
  events?: unknown;
};

function validate(body: IngestBody): string[] {
  const errors: string[] = [];
  if (!body || typeof body !== 'object') return ['body is not an object'];
  if (body.zones !== undefined) {
    if (!Array.isArray(body.zones)) errors.push('zones must be an array');
    else
      for (const z of body.zones as Array<Record<string, unknown>>) {
        if (!z || typeof z.id !== 'string') errors.push('zone needs a string id');
        else if (!Number.isFinite(z.occupied)) errors.push(`zone ${z.id} occupied must be a number`);
        else if ((z.occupied as number) < 0) errors.push(`zone ${z.id} occupied is negative`);
        else if (Number.isFinite(z.capacity) && (z.occupied as number) > (z.capacity as number))
          errors.push(`zone ${z.id} occupied ${z.occupied} exceeds capacity ${z.capacity}`);
      }
  }
  if (body.events !== undefined && !Array.isArray(body.events)) errors.push('events must be an array');
  if (Array.isArray(body.events) && body.events.length > 200) errors.push('at most 200 events per POST');
  return errors;
}

export function OPTIONS(): Response {
  return json({ ok: true });
}

export async function POST(req: Request): Promise<Response> {
  const expected = process.env.DEVICE_INGEST_KEY;
  if (!expected) return json({ ok: false, error: 'DEVICE_INGEST_KEY is not set on the server' }, 500);
  if (req.headers.get('x-device-key') !== expected) {
    return json({ ok: false, error: 'bad or missing X-Device-Key' }, 401);
  }

  let body: IngestBody;
  try {
    body = (await req.json()) as IngestBody;
  } catch {
    return json({ ok: false, error: 'invalid JSON' }, 400);
  }
  const errors = validate(body);
  if (errors.length) return json({ ok: false, errors }, 400);

  const now = Date.now();
  const uptime = Number(body.uptime_ms) || 0;
  const events = (Array.isArray(body.events) ? body.events : [])
    .filter((e): e is { ms?: number; zone?: string; dir: 'i' | 'o' } =>
      Boolean(e) && (e.dir === 'i' || e.dir === 'o')
    )
    .map((e) => {
      const ageMs = uptime && Number.isFinite(e.ms) ? Math.max(0, uptime - Number(e.ms)) : 0;
      return {
        direction: e.dir === 'i' ? 'in' : 'out',
        gate: e.dir === 'i' ? 'GATE-IN-01' : 'GATE-OUT-01',
        zone: typeof e.zone === 'string' ? e.zone : null,
        // never in the future, never more than 10 min back (a wild millis() value)
        ts: new Date(now - Math.min(ageMs, 10 * 60 * 1000)).toISOString(),
      };
    });

  const zones = Array.isArray(body.zones)
    ? (body.zones as Array<{ id: string; occupied: number; capacity?: number }>).map((z) => ({
        id: z.id,
        occupied: Math.max(0, Math.round(z.occupied)),
        capacity: Number.isFinite(z.capacity) ? z.capacity : 30,
      }))
    : null;

  try {
    const { data, error } = await adminClient().rpc('ingest_board', {
      p_lot_id: lotId(req),
      p_events: events,
      p_zones: zones,
      p_uptime_ms: Math.round(uptime),
    });
    if (error) throw error;
    return json({ ok: true, accepted: events.length, occupied: data });
  } catch (err) {
    console.error('[ingest] failed:', err);
    return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
  }
}
