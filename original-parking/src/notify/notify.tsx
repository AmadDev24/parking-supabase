import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  listenToNotifications,
  markNotificationReadInFirebase,
  saveNotificationToFirebase,
  seedDatabaseToFirebase,
  type FirebaseNotification,
} from '../api/firebase';

export type ToastKind = 'lot_opened' | 'lot_full' | 'info' | 'success' | 'danger';

export interface NotifyPayload {
  kind: ToastKind;
  title: string;
  body?: string;
  /** structured data — this is what FCM will carry after the Flutter migration */
  data?: Record<string, string | number>;
}

interface Toast extends NotifyPayload {
  id: string;
  createdAt: number;
}

interface DispatchedPayload extends NotifyPayload {
  id: string;
  createdAt: number;
}

/**
 * The single delivery seam. Renders local toasts immediately and persists
 * alerts to Firebase Realtime Database (/notifications).
 */
export function deliver(payload: NotifyPayload): void {
  const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const createdAt = Date.now();
  window.dispatchEvent(
    new CustomEvent<DispatchedPayload>('app:notify', {
      detail: { ...payload, id, createdAt },
    })
  );
  saveNotificationToFirebase({
    id,
    kind: payload.kind,
    title: payload.title,
    body: payload.body,
    data: payload.data,
    createdAt,
    read: false,
  });
}

interface ToastCtx {
  toasts: Toast[];
  notifications: FirebaseNotification[];
  dismiss: (id: string) => void;
  notify: (p: NotifyPayload) => void;
}

const Ctx = createContext<ToastCtx | null>(null);

const TTL: Record<ToastKind, number> = {
  lot_opened: 6000,
  lot_full: 6000,
  info: 4000,
  success: 3500,
  danger: 6000,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [notifications, setNotifications] = useState<FirebaseNotification[]>([]);
  const timers = useRef<Map<string, number>>(new Map());
  const seenIdsRef = useRef<Set<string>>(new Set());
  const initialSnapshotDoneRef = useRef<boolean>(false);

  const dismiss = useCallback((id: string) => {
    setToasts((t) => t.filter((x) => x.id !== id));
    const handle = timers.current.get(id);
    if (handle) {
      window.clearTimeout(handle);
      timers.current.delete(id);
    }
    markNotificationReadInFirebase(id);
  }, []);

  const showToast = useCallback(
    (p: NotifyPayload, fixedId?: string, fixedCreatedAt?: number) => {
      const id = fixedId ?? `t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const createdAt = fixedCreatedAt ?? Date.now();
      seenIdsRef.current.add(id);
      setToasts((t) => [...t.slice(-2), { ...p, id, createdAt }]);
      const handle = window.setTimeout(() => dismiss(id), TTL[p.kind]);
      timers.current.set(id, handle);
    },
    [dismiss]
  );

  const notify = useCallback(
    (p: NotifyPayload) => {
      const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const createdAt = Date.now();
      showToast(p, id, createdAt);
      saveNotificationToFirebase({
        id,
        kind: p.kind,
        title: p.title,
        body: p.body,
        data: p.data,
        createdAt,
        read: false,
      });
    },
    [showToast]
  );

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<DispatchedPayload>).detail;
      showToast(detail, detail.id, detail.createdAt);
    };
    window.addEventListener('app:notify', handler);
    return () => window.removeEventListener('app:notify', handler);
  }, [showToast]);

  useEffect(() => {
    seedDatabaseToFirebase().catch(() => {});

    const unsub = listenToNotifications((items) => {
      setNotifications(items);
      if (!initialSnapshotDoneRef.current) {
        initialSnapshotDoneRef.current = true;
        for (const item of items) {
          seenIdsRef.current.add(item.id);
        }
        return;
      }

      // Show toast for newly arriving remote unread notifications not triggered locally.
      for (const item of items) {
        if (!seenIdsRef.current.has(item.id)) {
          seenIdsRef.current.add(item.id);
          if (!item.read) {
            showToast(
              {
                kind: item.kind,
                title: item.title,
                body: item.body,
                data: item.data,
              },
              item.id,
              item.createdAt
            );
          }
        }
      }
    });

    return () => unsub();
  }, [showToast]);

  return (
    <Ctx.Provider value={{ toasts, notifications, dismiss, notify }}>{children}</Ctx.Provider>
  );
}

export function useToasts() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useToasts outside ToastProvider');
  return v;
}

/**
 * Occupancy notification rule. Hysteresis + cooldown, deliberately:
 *  - fires only on FULL -> OPEN edge (not on every exit)
 *  - requires the lot to have been FULL for at least 2 minutes first
 *  - then silent for COOLDOWN_MS even if it flaps
 * Both numbers are the thing you'll tune later; the edge logic is the part
 * that must not be rewritten in Flutter.
 */
export function useOccupancyNotifier(free: number, capacity: number, enabled: boolean) {
  const state = useRef<'unknown' | 'full' | 'open'>('unknown');
  const fullSince = useRef<number | null>(null);
  const lastFired = useRef(0);

  const MIN_FULL_MS = 2 * 60 * 1000;
  const COOLDOWN_MS = 10 * 60 * 1000;
  // Same 15% band the gate gauge uses for ALMOST_FULL, so the notification and
  // the ring cannot disagree about what "open again" means.
  const OPEN_THRESHOLD = Math.round(capacity * 0.15);

  useEffect(() => {
    if (!enabled) return;
    const now = Date.now();

    if (free <= 0) {
      if (state.current !== 'full') {
        state.current = 'full';
        fullSince.current = now;
      }
      return;
    }

    if (free > OPEN_THRESHOLD) {
      const wasFull = state.current === 'full';
      const heldLongEnough = fullSince.current !== null && now - fullSince.current >= MIN_FULL_MS;
      state.current = 'open';
      if (wasFull && heldLongEnough && now - lastFired.current > COOLDOWN_MS) {
        lastFired.current = now;
        deliver({
          kind: 'lot_opened',
          title: `${free} slots now free`,
          body: 'A space opened up at the hostel lot. Tap for details.',
          data: { lot_id: 'blok-a', free, event: 'lot_opened' },
        });
      }
    }
  }, [free, capacity, enabled, OPEN_THRESHOLD]);
}
