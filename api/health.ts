/** GET /api/health — liveness for Vercel and the board; also says whether the model server is reachable. */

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

export async function GET(): Promise<Response> {
  const modelUrl = process.env.MODEL_SERVER_URL;
  let model: 'not configured' | 'up' | 'down' = 'not configured';
  if (modelUrl) {
    try {
      const res = await fetch(`${modelUrl.replace(/\/$/, '')}/health`, { signal: AbortSignal.timeout(4000) });
      model = res.ok ? 'up' : 'down';
    } catch {
      model = 'down';
    }
  }
  return json({ ok: true, supabase: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY), model });
}
