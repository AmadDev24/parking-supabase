/**
 * Live board status.
 *
 * The ESP32 POSTs to the Vercel function /api/ingest, which writes the zone
 * counts and a heartbeat (lot.last_seen) into Supabase. The dashboard reads
 * that row over Supabase Realtime, so there is no local bridge process and no
 * polling. /api/state still exists for checking the board with curl.
 */

/** How long after the last POST the board still counts as online. */
export const BOARD_ONLINE_MS = 20_000;

export function isBoardOnline(
  lot: { lastSeen: number } | null,
  now: number = Date.now()
): boolean {
  if (!lot || !lot.lastSeen) return false;
  return now - lot.lastSeen < BOARD_ONLINE_MS;
}
