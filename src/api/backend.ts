/**
 * Supabase backend — replaces the old Firebase Realtime Database module.
 *
 * Every table lives in Postgres (see supabase/schema.sql). Reads are an initial
 * select followed by a Realtime `postgres_changes` subscription, so screens
 * update live the same way the Firebase listeners did. Writes are guarded by
 * Row Level Security on the server: the browser can only do what the signed-in
 * account's role allows, whatever the UI shows.
 *
 * Design rule kept from the Firebase version: nothing here throws into the UI.
 * A missing or misconfigured backend logs a warning and the app keeps running
 * on its built-in simulator.
 */
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type { Correction } from './types';
import type { CalendarEvent, EventKind, ParkingImpact } from './calendar';
import type { ToastKind } from '../notify/notify';

export type Unsubscribe = () => void;

// VITE_* names for a manual setup; NEXT_PUBLIC_* names are what the Vercel
// Marketplace Supabase integration injects (vite.config.ts exposes both prefixes).
const env = import.meta.env;
const SUPABASE_URL = env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL;
const SUPABASE_ANON_KEY =
  env.VITE_SUPABASE_ANON_KEY ||
  env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
  env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/** Which lot row this dashboard shows. One Supabase project can hold several lots. */
export const LOT_ID = env.VITE_LOT_ID || 'main';

export const backendConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase: SupabaseClient | null = backendConfigured
  ? createClient(SUPABASE_URL as string, SUPABASE_ANON_KEY as string, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;

if (!backendConfigured) {
  console.warn(
    '[Supabase] VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are not set. Running in offline demo mode.'
  );
}

const noop: Unsubscribe = () => {};

function warn(what: string, error: unknown) {
  console.warn(`[Supabase] ${what}:`, error);
}

/**
 * Initial fetch + live refresh. `load` runs once and again on every change to
 * `table`. Fine for the small tables here; gate events use an incremental path.
 */
function watchTable<T>(
  table: string,
  load: (client: SupabaseClient) => Promise<T | null>,
  callback: (value: T) => void,
  filter?: string
): Unsubscribe {
  const client = supabase;
  if (!client) return noop;
  let active = true;

  const run = () =>
    load(client)
      .then((value) => {
        if (active && value !== null) callback(value);
      })
      .catch((error) => warn(`Failed to load ${table}`, error));

  run();
  const channel: RealtimeChannel = client
    .channel(`${table}-${Math.random().toString(36).slice(2)}`)
    .on('postgres_changes', { event: '*', schema: 'public', table, ...(filter ? { filter } : {}) }, () => run())
    .subscribe();

  return () => {
    active = false;
    client.removeChannel(channel);
  };
}

const ms = (iso: string | null | undefined, fallback = Date.now()) =>
  iso ? new Date(iso).getTime() : fallback;
const iso = (t: number) => new Date(t).toISOString();

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

export interface AIForecast {
  predictedFreeBays: number;
  predictedOccupied: number;
  horizonMinutes: number;
  dayContext: string;
  modelName: string;
  modelAccuracy: number;
  mae: number;
  capacity: number;
  targetTime: string;
  updatedAt: string;
}

export interface ForecastHour {
  ts: number;
  occupied: number;
  free: number;
  rate: number;
  model: string;
}

export interface LiveGateEvent {
  id?: string;
  type: 'entry' | 'exit';
  gate: string;
  zone?: string | null;
  timestamp: number;
  source?: 'sensor' | 'manual';
}

export interface ZoneRecord {
  id: string;
  occupied: number;
  capacity: number;
}

export interface LotRecord {
  occupied: number;
  free: number;
  capacity: number;
  lotName?: string;
  zones: ZoneRecord[];
  /** last time the ESP32 reported, ms epoch; 0 if never */
  lastSeen: number;
  uptimeMs: number;
  updatedAt: number;
}

export interface AccountRecord {
  id: string;
  authUid?: string;
  name: string;
  email: string;
  role: 'visitor' | 'student' | 'officer' | 'admin';
  staff?: boolean;
  createdAt: number;
  lastLoginAt?: number;
}

export interface RolesConfig {
  grantsVersion?: number;
  grants: Record<string, string[]>;
  actionGrants: Record<string, string[]>;
}

export interface NotificationRecord {
  id: string;
  kind: ToastKind;
  title: string;
  body?: string;
  data?: Record<string, string | number>;
  createdAt: number;
  read?: boolean;
}

/* ------------------------------------------------------------------ *
 * Lot
 * ------------------------------------------------------------------ */

type LotRow = {
  lot_name: string | null;
  capacity: number;
  occupied: number;
  zones: ZoneRecord[] | null;
  last_seen: string | null;
  uptime_ms: number | null;
  updated_at: string | null;
};

function toLot(row: LotRow): LotRecord {
  return {
    occupied: row.occupied,
    capacity: row.capacity,
    free: Math.max(0, row.capacity - row.occupied),
    lotName: row.lot_name ?? undefined,
    zones: Array.isArray(row.zones) ? row.zones : [],
    lastSeen: row.last_seen ? ms(row.last_seen) : 0,
    uptimeMs: row.uptime_ms ?? 0,
    updatedAt: ms(row.updated_at),
  };
}

export function listenToLot(callback: (lot: LotRecord) => void): Unsubscribe {
  return watchTable(
    'lot',
    async (c) => {
      const { data, error } = await c.from('lot').select('*').eq('id', LOT_ID).maybeSingle();
      if (error) throw error;
      return data ? toLot(data as LotRow) : null;
    },
    callback,
    `id=eq.${LOT_ID}`
  );
}

/** Admin only (RLS). Changes the lot's capacity; occupancy is clamped server-side. */
export async function saveLotCapacity(capacity: number): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase
    .from('lot')
    .update({ capacity, updated_at: new Date().toISOString() })
    .eq('id', LOT_ID);
  if (error) warn('Failed to save capacity (admin only)', error);
}

/* ------------------------------------------------------------------ *
 * Gate events — incremental: latest N, then prepend inserts
 * ------------------------------------------------------------------ */

type GateRow = {
  id: number;
  direction: 'in' | 'out';
  gate: string | null;
  zone: string | null;
  source: string | null;
  ts: string;
};

const toGateEvent = (r: GateRow): LiveGateEvent => ({
  id: String(r.id),
  type: r.direction === 'out' ? 'exit' : 'entry',
  gate: r.gate || 'Main Gate',
  zone: r.zone,
  timestamp: ms(r.ts),
  source: r.source === 'manual' ? 'manual' : 'sensor',
});

const GATE_EVENT_WINDOW = 2000;

export function listenToGateEvents(callback: (events: LiveGateEvent[]) => void): Unsubscribe {
  const client = supabase;
  if (!client) return noop;
  let active = true;
  let list: LiveGateEvent[] = [];

  client
    .from('gate_events')
    .select('id, direction, gate, zone, source, ts')
    .eq('lot_id', LOT_ID)
    .order('ts', { ascending: false })
    .limit(GATE_EVENT_WINDOW)
    .then(({ data, error }) => {
      if (error) return warn('Failed to load gate_events', error);
      if (!active) return;
      const fetched = (data as GateRow[]).map(toGateEvent);
      const seen = new Set(fetched.map((e) => e.id));
      // keep any realtime inserts that raced the initial fetch
      list = [...list.filter((e) => !seen.has(e.id)), ...fetched].slice(0, GATE_EVENT_WINDOW);
      callback(list);
    });

  const channel = client
    .channel(`gate_events-${Math.random().toString(36).slice(2)}`)
    .on(
      'postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'gate_events', filter: `lot_id=eq.${LOT_ID}` },
      (payload) => {
        if (!active) return;
        list = [toGateEvent(payload.new as GateRow), ...list].slice(0, GATE_EVENT_WINDOW);
        callback(list);
      }
    )
    .subscribe();

  return () => {
    active = false;
    client.removeChannel(channel);
  };
}

/* ------------------------------------------------------------------ *
 * Manual guard corrections — officer/admin only (RLS).
 * A trigger sets lot.occupied to the corrected count.
 * ------------------------------------------------------------------ */

export function listenToCorrections(callback: (corrections: Correction[]) => void): Unsubscribe {
  return watchTable(
    'corrections',
    async (c) => {
      const { data, error } = await c
        .from('corrections')
        .select('*')
        .eq('lot_id', LOT_ID)
        .order('ts', { ascending: true })
        .limit(500);
      if (error) throw error;
      return (data ?? []).map((r) => ({
        id: r.id as string,
        ts: ms(r.ts),
        operator: (r.operator as string) || 'Officer',
        previous: r.previous as number,
        next: r.next as number,
        reason: (r.reason as string) || 'Manual correction',
      }));
    },
    callback
  );
}

export async function saveCorrection(correction: Correction): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('corrections').insert({
    id: correction.id,
    lot_id: LOT_ID,
    ts: iso(correction.ts),
    operator: correction.operator,
    previous: correction.previous,
    next: correction.next,
    reason: correction.reason,
  });
  if (error) warn('Failed to save correction (officer/admin only)', error);
}

/* ------------------------------------------------------------------ *
 * AI forecast — written by the model server, read-only here
 * ------------------------------------------------------------------ */

export function listenToAIForecast(callback: (data: AIForecast) => void): Unsubscribe {
  return watchTable(
    'ai_forecast',
    async (c) => {
      const { data, error } = await c.from('ai_forecast').select('*').eq('lot_id', LOT_ID).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        predictedFreeBays: data.predicted_free_bays,
        predictedOccupied: data.predicted_occupied,
        horizonMinutes: data.horizon_minutes,
        dayContext: data.day_context ?? '',
        modelName: data.model_name ?? '',
        modelAccuracy: Number(data.model_accuracy ?? 0),
        mae: Number(data.mae ?? 0),
        capacity: data.capacity,
        targetTime: data.target_time,
        updatedAt: data.updated_at,
      } satisfies AIForecast;
    },
    callback,
    `lot_id=eq.${LOT_ID}`
  );
}

export function listenToForecastHourly(callback: (rows: ForecastHour[]) => void): Unsubscribe {
  return watchTable(
    'forecast_hourly',
    async (c) => {
      const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const { data, error } = await c
        .from('forecast_hourly')
        .select('*')
        .eq('lot_id', LOT_ID)
        .gte('target_hour', since)
        .order('target_hour', { ascending: true })
        .limit(48);
      if (error) throw error;
      return (data ?? []).map((r) => ({
        ts: ms(r.target_hour),
        occupied: r.predicted_occupied,
        free: r.predicted_free,
        rate: Number(r.occupancy_rate),
        model: r.model,
      }));
    },
    callback,
    `lot_id=eq.${LOT_ID}`
  );
}

/* ------------------------------------------------------------------ *
 * Calendar — read by everyone, written by roles holding calendar.edit
 * ------------------------------------------------------------------ */

export function listenToCalendarEvents(callback: (events: CalendarEvent[]) => void): Unsubscribe {
  return watchTable(
    'calendar_events',
    async (c) => {
      const { data, error } = await c
        .from('calendar_events')
        .select('*')
        .order('start_date', { ascending: true });
      if (error) throw error;
      return (data ?? []).map((r) => ({
        id: r.id,
        title: r.title,
        start: r.start_date,
        end: r.end_date ?? r.start_date,
        kind: (r.kind ?? 'event') as EventKind,
        impact: (r.impact ?? 'neutral') as ParkingImpact,
        note: r.note ?? undefined,
        imported: r.imported ?? undefined,
      }));
    },
    callback
  );
}

export async function addCalendarEventsRemote(events: CalendarEvent[]): Promise<void> {
  if (!supabase || !events.length) return;
  const { error } = await supabase.from('calendar_events').upsert(
    events.map((e) => ({
      id: e.id,
      title: e.title,
      start_date: e.start,
      end_date: e.end,
      kind: e.kind,
      impact: e.impact,
      note: e.note ?? null,
      imported: e.imported ?? false,
    }))
  );
  if (error) warn('Failed to add calendar events (needs calendar.edit)', error);
}

export async function removeCalendarEventRemote(id: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('calendar_events').delete().eq('id', id);
  if (error) warn('Failed to remove calendar event (needs calendar.edit)', error);
}

/* ------------------------------------------------------------------ *
 * Accounts & role grants
 * ------------------------------------------------------------------ */

type AccountRow = {
  id: string;
  auth_uid: string | null;
  name: string | null;
  email: string;
  role: AccountRecord['role'];
  staff: boolean | null;
  created_at: string;
  last_login_at: string | null;
};

const toAccount = (r: AccountRow): AccountRecord => ({
  id: r.id,
  authUid: r.auth_uid ?? undefined,
  name: r.name || r.email,
  email: r.email,
  role: r.role ?? 'visitor',
  staff: r.staff ?? undefined,
  createdAt: ms(r.created_at),
  lastLoginAt: r.last_login_at ? ms(r.last_login_at) : undefined,
});

/** RLS returns every account to an admin, and only your own row to anyone else. */
export function listenToUserAccounts(callback: (accounts: AccountRecord[]) => void): Unsubscribe {
  return watchTable(
    'accounts',
    async (c) => {
      const { data, error } = await c.from('accounts').select('*').order('created_at');
      if (error) throw error;
      return (data as AccountRow[]).map(toAccount);
    },
    callback
  );
}

/** Fetch the account row linked to a Supabase Auth user (created by the signup trigger). */
export async function fetchAccountForAuthUser(authUid: string): Promise<AccountRecord | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from('accounts').select('*').eq('auth_uid', authUid).maybeSingle();
  if (error) {
    warn('Failed to load own account', error);
    return null;
  }
  return data ? toAccount(data as AccountRow) : null;
}

/**
 * Insert or update an account. Admins can set anything; everyone else can only
 * change their own name (a trigger rejects role/email changes from non-admins).
 */
export async function saveUserAccount(account: AccountRecord): Promise<void> {
  if (!supabase) return;
  const row = {
    name: account.name,
    email: account.email.toLowerCase(),
    role: account.role,
    staff: account.role === 'officer' || account.role === 'admin',
  };
  // Update first: an upsert would also need the INSERT policy, which only admins pass.
  const { data, error } = await supabase.from('accounts').update(row).eq('id', account.id).select('id');
  if (error) return warn('Failed to save account', error);
  if (data && data.length > 0) return;
  const { error: insertError } = await supabase.from('accounts').insert({ id: account.id, ...row });
  if (insertError) warn('Failed to create account (admin only)', insertError);
}

export async function touchLastLogin(): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.rpc('touch_last_login');
  if (error) warn('Failed to record last login', error);
}

export function listenToRoleGrants(callback: (roles: RolesConfig) => void): Unsubscribe {
  return watchTable(
    'role_grants',
    async (c) => {
      const { data, error } = await c.from('role_grants').select('*').eq('id', 1).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        grantsVersion: data.grants_version,
        grants: data.grants,
        actionGrants: data.action_grants,
      };
    },
    callback
  );
}

/** Admin only (RLS). */
export async function saveRoleGrants(
  grants: Record<string, string[]>,
  actionGrants: Record<string, string[]>,
  grantsVersion = 2
): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.from('role_grants').upsert({
    id: 1,
    grants_version: grantsVersion,
    grants,
    action_grants: actionGrants,
    updated_at: new Date().toISOString(),
  });
  if (error) warn('Failed to save role grants (admin only)', error);
}

/* ------------------------------------------------------------------ *
 * Supabase Auth (Google OAuth)
 * ------------------------------------------------------------------ */

export type AuthUserSummary = {
  uid: string;
  email: string | null;
  displayName: string | null;
};

const PENDING_PORTAL_KEY = 'parking.pendingGoogleDomain';

export function subscribeAuthState(callback: (user: AuthUserSummary | null) => void): Unsubscribe {
  const client = supabase;
  if (!client) {
    callback(null);
    return noop;
  }
  const { data } = client.auth.onAuthStateChange((_event, session) => {
    const u = session?.user;
    callback(
      u
        ? {
            uid: u.id,
            email: u.email?.toLowerCase() ?? null,
            displayName:
              (u.user_metadata?.full_name as string | undefined) ??
              (u.user_metadata?.name as string | undefined) ??
              null,
          }
        : null
    );
  });
  return () => data.subscription.unsubscribe();
}

/**
 * Starts Google sign-in. Supabase uses a full-page redirect (not a popup), so
 * this resolves just before the browser navigates away; the result arrives via
 * subscribeAuthState when the user comes back.
 */
export async function startGoogleSignIn(requiredDomain: string): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured for this deployment.');
  try {
    window.localStorage.setItem(PENDING_PORTAL_KEY, requiredDomain.toLowerCase());
  } catch {
    /* private mode */
  }
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin,
      queryParams: { prompt: 'select_account', hd: requiredDomain },
    },
  });
  if (error) throw error;
}

/** Returns and clears the domain the last Google sign-in was started for. */
export function takePendingGoogleDomain(): string | null {
  try {
    const v = window.localStorage.getItem(PENDING_PORTAL_KEY);
    window.localStorage.removeItem(PENDING_PORTAL_KEY);
    return v;
  } catch {
    return null;
  }
}

export async function signOutAuth(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
}

export async function updateAuthProfileName(name: string): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.auth.updateUser({ data: { full_name: name.trim() } });
  if (error) warn('Failed to update auth profile name', error);
}

export function formatAuthError(error: unknown): string {
  const message =
    error && typeof error === 'object' && 'message' in error
      ? String((error as { message?: unknown }).message)
      : '';
  if (/provider is not enabled|Unsupported provider/i.test(message)) {
    return 'Google sign-in is not enabled yet in Supabase (Authentication → Providers → Google).';
  }
  if (/redirect/i.test(message)) {
    return 'This site URL is not in Supabase Authentication → URL Configuration → Redirect URLs.';
  }
  if (/fetch|network/i.test(message)) return 'Network error while contacting Supabase.';
  return message || 'Authentication failed.';
}

/* ------------------------------------------------------------------ *
 * Notifications
 * ------------------------------------------------------------------ */

export function listenToNotifications(callback: (items: NotificationRecord[]) => void): Unsubscribe {
  return watchTable(
    'notifications',
    async (c) => {
      const { data, error } = await c
        .from('notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []).map((r) => ({
        id: r.id,
        kind: (r.kind ?? 'info') as ToastKind,
        title: r.title,
        body: r.body ?? undefined,
        data: r.data ?? undefined,
        createdAt: ms(r.created_at),
        read: Boolean(r.read),
      }));
    },
    callback
  );
}

/** Signed-in users only (RLS); visitors just see the toast. */
export async function saveNotification(n: NotificationRecord): Promise<void> {
  if (!supabase) return;
  const { data } = await supabase.auth.getSession();
  if (!data.session) return;
  const { error } = await supabase.from('notifications').upsert({
    id: n.id,
    kind: n.kind,
    title: n.title,
    body: n.body ?? null,
    data: n.data ?? null,
    created_at: iso(n.createdAt),
    read: Boolean(n.read),
  });
  if (error) warn('Failed to save notification', error);
}

export async function markNotificationRead(id: string): Promise<void> {
  if (!supabase) return;
  const { data } = await supabase.auth.getSession();
  if (!data.session) return;
  const { error } = await supabase.from('notifications').update({ read: true }).eq('id', id);
  if (error) warn('Failed to mark notification read', error);
}
