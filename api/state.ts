/**
 * GET /api/state — the same snapshot server/bridge.mjs used to serve, now read
 * from Supabase. The dashboard itself uses Supabase Realtime; this endpoint is
 * for checking the board from a terminal:  curl https://<app>.vercel.app/api/state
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


const OFFLINE_AFTER_MS = 15_000;

export async function GET(req: Request): Promise<Response> {
  try {
    const db = adminClient();
    const id = lotId(req);
    const [{ data: lot, error: lotErr }, { data: events, error: evErr }] = await Promise.all([
      db.from('lot').select('*').eq('id', id).maybeSingle(),
      db
        .from('gate_events')
        .select('id, ts, direction, gate, zone, source')
        .eq('lot_id', id)
        .order('ts', { ascending: false })
        .limit(100),
    ]);
    if (lotErr) throw lotErr;
    if (evErr) throw evErr;
    if (!lot) return json({ ok: false, error: `no lot row with id '${id}'` }, 404);

    const now = Date.now();
    const lastSeen = lot.last_seen ? new Date(lot.last_seen).getTime() : 0;
    return json({
      ok: true,
      online: lastSeen > 0 && now - lastSeen < OFFLINE_AFTER_MS,
      lot: id,
      lotName: lot.lot_name,
      capacity: lot.capacity,
      occupied: lot.occupied,
      free: Math.max(0, lot.capacity - lot.occupied),
      zones: lot.zones ?? [],
      events: (events ?? []).map((e) => ({ ...e, ts: new Date(e.ts).getTime() })),
      lastSeen,
      ageMs: lastSeen ? now - lastSeen : null,
      uptimeMs: lot.uptime_ms ?? 0,
      eventCount: events?.length ?? 0,
    });
  } catch (err) {
    return json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 500);
  }
}
