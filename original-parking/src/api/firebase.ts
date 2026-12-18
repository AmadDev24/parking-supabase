import { initializeApp } from 'firebase/app';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  updateProfile,
  type User as FirebaseAuthUser,
  GoogleAuthProvider,
} from 'firebase/auth';
import {
  getDatabase,
  ref,
  onValue,
  set,
  get,
  update,
  remove,
  push,
  type Unsubscribe,
} from 'firebase/database';
import type { Correction } from './types';
import type { CalendarEvent } from './calendar';
import type { ToastKind } from '../notify/notify';

const firebaseConfig = {
  apiKey: 'AIzaSyBwyQqIH4wajxg312V_UU_v3Opt2f5LRsY',
  authDomain: 'hostel-parking.firebaseapp.com',
  databaseURL: 'https://hostel-parking-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'hostel-parking',
  storageBucket: 'hostel-parking.firebasestorage.app',
  messagingSenderId: '465838728755',
  appId: '1:465838728755:web:d4ea491b68e54cab3ce546',
  measurementId: 'G-VDSNRXJ2EE',
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const db = getDatabase(app);

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

/** Remove undefined fields recursively because Firebase RTDB rejects undefined values. */
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function localIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function shiftIsoDate(days: number, base = new Date()): string {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return localIsoDate(d);
}

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

export interface AIForecast {
  predictedFreeBays: number;
  horizonMinutes: number;
  dayContext: string;
  modelAccuracy: number;
  mae: number;
  updatedAt: string;
}

export interface LiveGateEvent {
  id?: string;
  type: 'entry' | 'exit';
  gate: string;
  timestamp: number;
  source?: 'sensor' | 'manual';
}

export interface LotRecord {
  occupied: number;
  free: number;
  capacity: number;
  lotName?: string;
  updatedAt: number;
}

export interface FirebaseAccountRecord {
  id: string;
  authUid?: string;
  name: string;
  email: string;
  role: 'visitor' | 'student' | 'officer' | 'admin';
  staff?: boolean;
  createdAt: number;
  lastLoginAt?: number;
}

export interface FirebaseRolesConfig {
  grantsVersion?: number;
  grants: Record<string, string[]>;
  actionGrants: Record<string, string[]>;
}

export interface FirebaseSession {
  currentAccountId: string;
  updatedAt: number;
}

export interface FirebaseNotification {
  id: string;
  kind: ToastKind;
  title: string;
  body?: string;
  data?: Record<string, string | number>;
  createdAt: number;
  read?: boolean;
}

/* ------------------------------------------------------------------ *
 * Parking Lot (/lot)
 * ------------------------------------------------------------------ */

export function listenToLot(callback: (lot: LotRecord) => void): Unsubscribe {
  const lotRef = ref(db, 'lot');
  return onValue(
    lotRef,
    (snapshot) => {
      const val = snapshot.val();
      if (val && typeof val.occupied === 'number' && typeof val.capacity === 'number') {
        callback({
          occupied: val.occupied,
          free: typeof val.free === 'number' ? val.free : Math.max(0, val.capacity - val.occupied),
          capacity: val.capacity,
          lotName: typeof val.lotName === 'string' ? val.lotName : undefined,
          updatedAt: typeof val.updatedAt === 'number' ? val.updatedAt : Date.now(),
        });
      }
    },
    (error) => {
      console.warn('[Firebase] Failed to listen to lot:', error);
    }
  );
}

export function syncOccupiedCountToFirebase(
  occupied: number,
  capacity: number,
  lotName?: string
): Promise<void> {
  const statusRef = ref(db, 'lot');
  const payload: LotRecord = stripUndefined({
    occupied,
    free: Math.max(0, capacity - occupied),
    capacity,
    lotName,
    updatedAt: Date.now(),
  });
  return set(statusRef, payload).catch((error) => {
    console.warn('[Firebase] Failed to sync lot occupancy:', error);
  });
}

/* ------------------------------------------------------------------ *
 * Gate Events (/gate_events)
 * ------------------------------------------------------------------ */

export function listenToGateEvents(callback: (events: LiveGateEvent[]) => void): Unsubscribe {
  const eventsRef = ref(db, 'gate_events');
  return onValue(
    eventsRef,
    (snapshot) => {
      const val = snapshot.val() as Record<string, Partial<LiveGateEvent>> | null;
      if (!val) {
        callback([]);
        return;
      }
      const list: LiveGateEvent[] = Object.entries(val).map(([key, item]) => ({
        id: key,
        type: item.type === 'exit' ? 'exit' : 'entry',
        gate: item.gate || 'Main Gate',
        timestamp: typeof item.timestamp === 'number' ? item.timestamp : Date.now(),
        source: item.source === 'manual' ? 'manual' : 'sensor',
      }));
      callback(list);
    },
    (error) => {
      console.warn('[Firebase] Failed to listen to gate_events:', error);
    }
  );
}

export function pushGateEventToFirebase(event: Omit<LiveGateEvent, 'id'>): Promise<void> {
  const eventsRef = ref(db, 'gate_events');
  const newRef = push(eventsRef);
  return set(newRef, stripUndefined(event)).catch((error) => {
    console.warn('[Firebase] Failed to push gate event:', error);
  });
}

/* ------------------------------------------------------------------ *
 * Manual Guard Corrections (/corrections)
 * ------------------------------------------------------------------ */

export function listenToCorrections(callback: (corrections: Correction[]) => void): Unsubscribe {
  const correctionsRef = ref(db, 'corrections');
  return onValue(
    correctionsRef,
    (snapshot) => {
      const val = snapshot.val() as Record<string, Partial<Correction>> | null;
      if (!val) {
        callback([]);
        return;
      }
      const list: Correction[] = Object.entries(val)
        .map(([key, item]) => ({
          id: item.id || key,
          ts: typeof item.ts === 'number' ? item.ts : Date.now(),
          operator: item.operator || 'Officer',
          previous: typeof item.previous === 'number' ? item.previous : 0,
          next: typeof item.next === 'number' ? item.next : 0,
          reason: item.reason || 'Manual correction',
        }))
        .sort((a, b) => a.ts - b.ts);
      callback(list);
    },
    (error) => {
      console.warn('[Firebase] Failed to listen to corrections:', error);
    }
  );
}

export function saveCorrectionToFirebase(correction: Correction): Promise<void> {
  const itemRef = ref(db, `corrections/${correction.id}`);
  return set(itemRef, stripUndefined(correction)).catch((error) => {
    console.warn('[Firebase] Failed to save correction:', error);
  });
}

/* ------------------------------------------------------------------ *
 * AI Forecast (/ai_forecast)
 * ------------------------------------------------------------------ */

export function listenToAIForecast(callback: (data: AIForecast) => void): Unsubscribe {
  const forecastRef = ref(db, 'ai_forecast');
  return onValue(
    forecastRef,
    (snapshot) => {
      const val = snapshot.val();
      if (val) callback(val as AIForecast);
    },
    (error) => {
      console.warn('[Firebase] Failed to listen to ai_forecast:', error);
    }
  );
}

export function syncAIForecastToFirebase(data: AIForecast): Promise<void> {
  const forecastRef = ref(db, 'ai_forecast');
  return set(forecastRef, stripUndefined(data)).catch((error) => {
    console.warn('[Firebase] Failed to sync ai_forecast:', error);
  });
}

/* ------------------------------------------------------------------ *
 * Campus Calendar (/calendar)
 * ------------------------------------------------------------------ */

export function listenToCalendarEvents(callback: (events: CalendarEvent[]) => void): Unsubscribe {
  const calendarRef = ref(db, 'calendar');
  return onValue(
    calendarRef,
    (snapshot) => {
      const val = snapshot.val() as Record<string, Partial<CalendarEvent>> | null;
      if (!val) {
        callback([]);
        return;
      }
      const list: CalendarEvent[] = Object.entries(val)
        .filter(([, item]) => item && typeof item.title === 'string' && typeof item.start === 'string')
        .map(([key, item]) => ({
          id: item.id || key,
          title: item.title as string,
          start: item.start as string,
          end: (item.end || item.start) as string,
          kind: item.kind ?? 'event',
          impact: item.impact ?? 'neutral',
          note: item.note,
          imported: item.imported,
        }))
        .sort((a, b) => a.start.localeCompare(b.start));
      callback(list);
    },
    (error) => {
      console.warn('[Firebase] Failed to listen to calendar:', error);
    }
  );
}

export function addCalendarEventsToFirebase(events: CalendarEvent[]): Promise<void> {
  if (!events.length) return Promise.resolve();
  const patch: Record<string, CalendarEvent> = {};
  for (const event of events) {
    patch[event.id] = stripUndefined(event);
  }
  return update(ref(db, 'calendar'), patch).catch((error) => {
    console.warn('[Firebase] Failed to add calendar events:', error);
  });
}

export function removeCalendarEventFromFirebase(id: string): Promise<void> {
  return remove(ref(db, `calendar/${id}`)).catch((error) => {
    console.warn('[Firebase] Failed to remove calendar event:', error);
  });
}

/* ------------------------------------------------------------------ *
 * Users, Roles & Session (/users)
 * ------------------------------------------------------------------ */

export function listenToUserAccounts(
  callback: (accounts: FirebaseAccountRecord[]) => void
): Unsubscribe {
  const accountsRef = ref(db, 'users/accounts');
  return onValue(
    accountsRef,
    (snapshot) => {
      const val = snapshot.val() as Record<string, Partial<FirebaseAccountRecord>> | null;
      if (!val) return;
      const list: FirebaseAccountRecord[] = Object.entries(val)
        .filter(([, item]) => item && typeof item.email === 'string')
        .map(([key, item]) => ({
          id: item.id || key,
          authUid: typeof item.authUid === 'string' ? item.authUid : undefined,
          name: item.name || item.email || 'User',
          email: item.email as string,
          role: item.role ?? 'visitor',
          staff: item.staff,
          createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
          lastLoginAt: typeof item.lastLoginAt === 'number' ? item.lastLoginAt : undefined,
        }))
        .sort((a, b) => a.createdAt - b.createdAt);
      callback(list);
    },
    (error) => {
      console.warn('[Firebase] Failed to listen to users/accounts:', error);
    }
  );
}

export function saveUserAccountToFirebase(account: FirebaseAccountRecord): Promise<void> {
  return set(ref(db, `users/accounts/${account.id}`), stripUndefined(account)).catch((error) => {
    console.warn('[Firebase] Failed to save user account:', error);
  });
}

export function listenToRoleGrants(callback: (roles: FirebaseRolesConfig) => void): Unsubscribe {
  const rolesRef = ref(db, 'users/roles');
  return onValue(
    rolesRef,
    (snapshot) => {
      const val = snapshot.val() as Partial<FirebaseRolesConfig> | null;
      if (val && val.grants && val.actionGrants) {
        callback({
          grantsVersion: typeof val.grantsVersion === 'number' ? val.grantsVersion : 1,
          grants: val.grants,
          actionGrants: val.actionGrants,
        });
      }
    },
    (error) => {
      console.warn('[Firebase] Failed to listen to users/roles:', error);
    }
  );
}

export function saveRoleGrantsToFirebase(
  grants: Record<string, string[]>,
  actionGrants: Record<string, string[]>,
  grantsVersion = 2
): Promise<void> {
  return set(ref(db, 'users/roles'), stripUndefined({ grantsVersion, grants, actionGrants })).catch(
    (error) => {
      console.warn('[Firebase] Failed to save role grants:', error);
    }
  );
}

export function listenToUserSession(callback: (session: FirebaseSession) => void): Unsubscribe {
  const sessionRef = ref(db, 'users/session');
  return onValue(
    sessionRef,
    (snapshot) => {
      const val = snapshot.val() as Partial<FirebaseSession> | null;
      if (val && typeof val.currentAccountId === 'string') {
        callback({
          currentAccountId: val.currentAccountId,
          updatedAt: typeof val.updatedAt === 'number' ? val.updatedAt : Date.now(),
        });
      }
    },
    (error) => {
      console.warn('[Firebase] Failed to listen to users/session:', error);
    }
  );
}

export function saveUserSessionToFirebase(currentAccountId: string): Promise<void> {
  const now = Date.now();
  return Promise.all([
    set(ref(db, 'users/session'), { currentAccountId, updatedAt: now }),
    update(ref(db, `users/accounts/${currentAccountId}`), { lastLoginAt: now }),
  ])
    .then(() => undefined)
    .catch((error) => {
      console.warn('[Firebase] Failed to save user session:', error);
    });
}

/* ------------------------------------------------------------------ *
 * Firebase Authentication (Email/Password)
 * ------------------------------------------------------------------ */

export type AuthUserSummary = {
  uid: string;
  email: string | null;
  displayName: string | null;
};

function toAuthSummary(user: FirebaseAuthUser | null): AuthUserSummary | null {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email,
    displayName: user.displayName,
  };
}

export function subscribeAuthState(
  callback: (user: AuthUserSummary | null) => void
): Unsubscribe {
  return onAuthStateChanged(auth, (user) => {
    callback(toAuthSummary(user));
  });
}

export async function signInWithFirebaseEmail(
  email: string,
  password: string
): Promise<AuthUserSummary> {
  const cred = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
  return {
    uid: cred.user.uid,
    email: cred.user.email,
    displayName: cred.user.displayName,
  };
}

export async function signInWithFirebaseGoogle(
  requiredDomain: string,
  roleLabel: string
): Promise<AuthUserSummary> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({
    prompt: 'select_account',
    hd: requiredDomain,
  });

  const cred = await signInWithPopup(auth, provider);
  const cleanEmail = (cred.user.email ?? '').trim().toLowerCase();
  if (!cleanEmail.endsWith(`@${requiredDomain.toLowerCase()}`)) {
    await signOut(auth).catch(() => {});
    throw new Error(
      `Only @${requiredDomain} Google accounts are allowed for ${roleLabel} sign-in.`
    );
  }

  return {
    uid: cred.user.uid,
    email: cleanEmail,
    displayName: cred.user.displayName,
  };
}

export async function registerWithFirebaseEmail(
  name: string,
  email: string,
  password: string
): Promise<AuthUserSummary> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim();
  const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
  if (cleanName) {
    await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
  }
  return {
    uid: cred.user.uid,
    email: cred.user.email ?? cleanEmail,
    displayName: cleanName || cred.user.displayName,
  };
}

export function resetFirebasePassword(email: string): Promise<void> {
  return sendPasswordResetEmail(auth, email.trim().toLowerCase());
}

export function signOutFromFirebase(): Promise<void> {
  return signOut(auth);
}

export function updateFirebaseProfileName(name: string): Promise<void> {
  if (!auth.currentUser) return Promise.resolve();
  return updateProfile(auth.currentUser, { displayName: name.trim() }).catch((error) => {
    console.warn('[Firebase] Failed to update Auth profile name:', error);
  });
}

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';

  switch (code) {
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a moment and try again.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled yet in Firebase Console (Authentication → Sign-in method).';
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in popup was closed before completing sign-in.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by the browser. Allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Google sign-in in Firebase Console.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication.';
    default:
      return error instanceof Error ? error.message : 'Authentication failed.';
  }
}

/* ------------------------------------------------------------------ *
 * Notifications (/notifications)
 * ------------------------------------------------------------------ */

export function listenToNotifications(
  callback: (items: FirebaseNotification[]) => void
): Unsubscribe {
  const notificationsRef = ref(db, 'notifications');
  return onValue(
    notificationsRef,
    (snapshot) => {
      const val = snapshot.val() as Record<string, Partial<FirebaseNotification>> | null;
      if (!val) {
        callback([]);
        return;
      }
      const list: FirebaseNotification[] = Object.entries(val)
        .filter(([, item]) => item && typeof item.title === 'string')
        .map(([key, item]) => ({
          id: item.id || key,
          kind: item.kind ?? 'info',
          title: item.title as string,
          body: item.body,
          data: item.data,
          createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
          read: Boolean(item.read),
        }))
        .sort((a, b) => b.createdAt - a.createdAt);
      callback(list);
    },
    (error) => {
      console.warn('[Firebase] Failed to listen to notifications:', error);
    }
  );
}

export function saveNotificationToFirebase(notification: FirebaseNotification): Promise<void> {
  return set(ref(db, `notifications/${notification.id}`), stripUndefined(notification)).catch(
    (error) => {
      console.warn('[Firebase] Failed to save notification:', error);
    }
  );
}

export function markNotificationReadInFirebase(id: string): Promise<void> {
  return update(ref(db, `notifications/${id}`), { read: true }).catch((error) => {
    console.warn('[Firebase] Failed to mark notification read:', error);
  });
}

/* ------------------------------------------------------------------ *
 * Auto-Seeder
 * ------------------------------------------------------------------ */

let seedPromise: Promise<void> | null = null;

function buildDefaultCalendarSeed(nowDate = new Date()): Record<string, CalendarEvent> {
  const y = nowDate.getFullYear();
  const items: CalendarEvent[] = [
    {
      id: 'cal-1',
      title: 'Mid-semester break',
      start: shiftIsoDate(-6, nowDate),
      end: shiftIsoDate(1, nowDate),
      kind: 'break',
      impact: 'empties',
      note: 'Most residents travel home; occupancy typically halves.',
    },
    {
      id: 'cal-2',
      title: 'Deepavali',
      start: shiftIsoDate(2, nowDate),
      end: shiftIsoDate(2, nowDate),
      kind: 'holiday',
      impact: 'empties',
      note: 'Public holiday — reduced evening arrivals.',
    },
    {
      id: 'cal-3',
      title: 'Study week',
      start: shiftIsoDate(9, nowDate),
      end: shiftIsoDate(15, nowDate),
      kind: 'semester',
      impact: 'fuller',
      note: 'Residents stay on campus all day, so the lot stays occupied midday.',
    },
    {
      id: 'cal-4',
      title: 'Final examinations',
      start: shiftIsoDate(16, nowDate),
      end: shiftIsoDate(27, nowDate),
      kind: 'exam',
      impact: 'fuller',
      note: 'Peak evening occupancy climbs and the morning trough disappears.',
    },
    {
      id: 'cal-5',
      title: 'Semester break',
      start: shiftIsoDate(28, nowDate),
      end: shiftIsoDate(48, nowDate),
      kind: 'break',
      impact: 'empties',
      note: 'Three-week closure of teaching; lot runs near empty.',
    },
    {
      id: 'cal-6',
      title: `Semester ${nowDate.getMonth() >= 6 ? 1 : 2} registration`,
      start: `${y}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-01`,
      end: `${y}-${String(nowDate.getMonth() + 1).padStart(2, '0')}-05`,
      kind: 'semester',
      impact: 'fuller',
      note: 'Move-in week — arrivals spike, many short stays.',
    },
    {
      id: 'cal-7',
      title: 'Christmas Day',
      start: `${y}-12-25`,
      end: `${y}-12-25`,
      kind: 'holiday',
      impact: 'empties',
      note: 'Public holiday.',
    },
    {
      id: 'cal-8',
      title: 'Inter-faculty sports carnival',
      start: shiftIsoDate(5, nowDate),
      end: shiftIsoDate(5, nowDate),
      kind: 'event',
      impact: 'fuller',
      note: 'Visitors park on campus for the day; expect visitor bays to fill by 08:00.',
    },
  ];
  const map: Record<string, CalendarEvent> = {};
  for (const item of items) {
    map[item.id] = stripUndefined(item);
  }
  return map;
}

/**
 * Automatically populate initial default data into Firebase
 * (`lot`, `users`, `calendar`, `notifications`, `corrections`, `ai_forecast`)
 * on app startup ONLY if those nodes do not exist yet in the database.
 */
export function seedDatabaseToFirebase(): Promise<void> {
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    const now = Date.now();
    const nowDate = new Date(now);
    const capacity = 120;
    const occupied = Math.round(capacity * 0.6);

    const targets: Array<{ key: string; buildValue: () => unknown }> = [
      {
        key: 'lot',
        buildValue: () => ({
          occupied,
          free: capacity - occupied,
          capacity,
          lotName: 'Kolej Kediaman Tuanku Tengku Fauziah',
          updatedAt: now,
        }),
      },
      {
        key: 'users',
        buildValue: () => ({
          accounts: {
            'acc-visitor': {
              id: 'acc-visitor',
              name: 'Guest',
              email: 'guest@visitor.local',
              role: 'visitor',
              createdAt: now - 2 * DAY_MS,
            },
            'acc-student': {
              id: 'acc-student',
              name: 'Aina Zulkifli',
              email: 'aina.zulkifli@student.university.edu.my',
              role: 'student',
              createdAt: now - 431 * DAY_MS,
            },
            'acc-officer': {
              id: 'acc-officer',
              name: 'Officer Rahim',
              email: 'rahim.officer@university.edu.my',
              role: 'officer',
              staff: true,
              createdAt: now - 167 * DAY_MS,
            },
            'acc-admin': {
              id: 'acc-admin',
              name: 'Admin Siti',
              email: 'siti.admin@university.edu.my',
              role: 'admin',
              staff: true,
              createdAt: now - 214 * DAY_MS,
            },
            'u-3': {
              id: 'u-3',
              name: 'Officer Hafiz',
              email: 'hafiz.officer@university.edu.my',
              role: 'officer',
              staff: true,
              createdAt: now - 61 * DAY_MS,
            },
            'u-4': {
              id: 'u-4',
              name: 'Officer Kavitha',
              email: 'kavitha.officer@university.edu.my',
              role: 'officer',
              staff: true,
              createdAt: now - 12 * DAY_MS,
            },
          },
          roles: {
            grantsVersion: 2,
            grants: {
              visitor: ['gate', 'profile'],
              student: ['gate', 'live', 'peaks', 'calendar', 'profile'],
              officer: ['gate', 'live', 'peaks', 'calendar', 'profile'],
              admin: [
                'gate',
                'live',
                'events',
                'peaks',
                'calendar',
                'users',
                'access',
                'settings',
                'profile',
              ],
            },
            actionGrants: {
              'calendar.edit': ['admin'],
            },
          },
          session: {
            currentAccountId: 'acc-visitor',
            updatedAt: now,
          },
        }),
      },
      {
        key: 'calendar',
        buildValue: () => buildDefaultCalendarSeed(nowDate),
      },
      {
        key: 'notifications',
        buildValue: () => ({
          'notif-seed-1': {
            id: 'notif-seed-1',
            kind: 'info',
            title: 'Hostel Parking system initialized',
            body: 'Connected to Firebase Realtime Database for live monitoring.',
            data: { lot_id: 'blok-a', event: 'system_init' },
            createdAt: now - 60 * MIN_MS,
            read: true,
          },
          'notif-seed-2': {
            id: 'notif-seed-2',
            kind: 'lot_opened',
            title: `${capacity - occupied} slots now free`,
            body: 'Kolej Kediaman Tuanku Tengku Fauziah lot status is OPEN.',
            data: { lot_id: 'blok-a', free: capacity - occupied, event: 'lot_opened' },
            createdAt: now - 30 * MIN_MS,
            read: true,
          },
        }),
      },
      {
        key: 'corrections',
        buildValue: () => ({
          'c-1': {
            id: 'c-1',
            ts: now - 26 * MIN_MS,
            operator: 'Officer Rahim',
            previous: occupied + 2,
            next: occupied,
            reason: 'Van reversed out after entering — counted twice',
          },
          'c-2': {
            id: 'c-2',
            ts: now - 3 * MIN_MS,
            operator: 'Officer Rahim',
            previous: occupied - 2,
            next: occupied,
            reason: 'Two cars tailgated through the entry gate',
          },
        }),
      },
      {
        key: 'ai_forecast',
        buildValue: () => ({
          predictedFreeBays: 44,
          horizonMinutes: 60,
          dayContext: 'Normal weekday evening demand',
          modelAccuracy: 0.91,
          mae: 4.2,
          updatedAt: new Date(now).toISOString(),
        }),
      },
    ];

    try {
      const seededNodes: string[] = [];
      await Promise.all(
        targets.map(async ({ key, buildValue }) => {
          const nodeRef = ref(db, key);
          const snap = await get(nodeRef);
          if (!snap.exists()) {
            await set(nodeRef, stripUndefined(buildValue()));
            seededNodes.push(key);
          }
        })
      );

      if (seededNodes.length > 0) {
        console.info('[Firebase] Seeded initial nodes:', seededNodes.join(', '));
      } else {
        console.info('[Firebase] All initial nodes already exist; skipping seed.');
      }
    } catch (error) {
      console.warn('[Firebase] Auto-seeder skipped due to connection or rules error:', error);
    }
  })();

  return seedPromise;
}
