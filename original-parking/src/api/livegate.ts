/**
 * Live board client — reads the ESP32's data through the bridge.
 *
 * The board POSTs to server/bridge.mjs; the browser reads it back from
 * /api/state. Vite proxies /api to the bridge (see vite.config.ts), so this is
 * same-origin from the app's point of view and no CORS is involved.
 *
 * Design rule: this module NEVER throws into the UI. A missing bridge is a
 * normal condition — the sensors may simply not be plugged in — so every call
 * resolves to `null` and the caller falls back to the demo simulator.
 */

import type { ParkingEvent } from './types';

export interface BridgeZone {
  id: string;
  occupied: number;
  capacity: number;
}

export interface BridgeState {
  ok: boolean;
  online: boolean;
  lot: string;
  capacity: number;
  occupied: number;
  free: number;
  zones: BridgeZone[];
  events: ParkingEvent[];
  lastSeen: number;
  ageMs: number | null;
  uptimeMs: number;
  eventCount: number;
}

/** Refuse to hang the UI on a wedged bridge. */
const TIMEOUT_MS = 2500;

export async function fetchBridgeState(): Promise<BridgeState | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch('/api/state', { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as BridgeState;
    if (!data || data.ok !== true) return null;
    return data;
  } catch {
    // Bridge down, port closed, aborted — all the same to the caller.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * True when the board has genuinely reported recently. The bridge computes
 * this, but re-checking here means a stale cached response cannot be mistaken
 * for a live board.
 */
export function isBoardOnline(state: BridgeState | null): boolean {
  if (!state || !state.online || !state.lastSeen) return false;
  return Date.now() - state.lastSeen < 20_000;
}
