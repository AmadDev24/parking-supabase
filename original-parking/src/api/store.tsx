import { createContext, useContext, useMemo, useState, useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  CAPACITY,
  LOT_NAME,
  backfill,
  seedAnomalies,
  seedCorrections,
  LiveGate,
  type LiveGate as LiveGateType,
  type OccupancyPoint,
} from './mock';
import type { Correction, LotSnapshot, LotStatus, ParkingEvent } from './types';
import {
  seedCalendar,
  subscribeCalendarEvents,
  syncAddCalendarEvents,
  syncRemoveCalendarEvent,
  type CalendarEvent,
} from './calendar';
import { forecast, type WeatherHour } from './weather';
import { fetchBridgeState, isBoardOnline, type BridgeState, type BridgeZone } from './livegate';
import {
  listenToAIForecast,
  listenToCorrections,
  listenToGateEvents,
  listenToLot,
  saveCorrectionToFirebase,
  seedDatabaseToFirebase,
  syncOccupiedCountToFirebase,
  type AIForecast,
  type LotRecord,
} from './firebase';

/** Colour band cut-offs, as fractions of capacity that are FREE. */
export const TIGHT_FREE_RATIO = 0.5; // half the lot taken → yellow
export const ALMOST_FULL_FREE_RATIO = 0.15; // under 15% free → red
export const STALE_AFTER_SECONDS = 5 * 60;

export const tightFreeAt = (capacity: number) => Math.round(capacity * TIGHT_FREE_RATIO);
export const almostFullFreeAt = (capacity: number) => Math.round(capacity * ALMOST_FULL_FREE_RATIO);

export function statusFor(free: number, capacity: number, ageSeconds: number): LotStatus {
  if (ageSeconds > STALE_AFTER_SECONDS) return 'STALE';
  if (free <= 0) return 'FULL';
  if (free <= almostFullFreeAt(capacity)) return 'ALMOST_FULL';
  if (free <= tightFreeAt(capacity)) return 'TIGHT';
  return 'OPEN';
}

/** How fast the live gate runs. 1 = real time. */
export type Speed = 1 | 60 | 600;

interface Store {
  lotName: string;
  capacity: number;
  setLotCapacity: (capacity: number) => void;
  events: ParkingEvent[];
  corrections: Correction[];
  snapshot: LotSnapshot;
  /** Historical series, plus the live tail, so charts include "now". */
  series: OccupancyPoint[];
  /** Replace the occupied count with a counted value. */
  setOccupied: (to: number, reason: string, operator: string) => void;
  calendar: CalendarEvent[];
  addCalendarEvents: (events: Omit<CalendarEvent, 'id'>[]) => void;
  removeCalendarEvent: (id: string) => void;
  weather: WeatherHour[];
  toggleSignal: () => void;
  hasSignal: boolean;
  speed: Speed;
  setSpeed: (s: Speed) => void;
  /** number of events received in the last 60 s — proves the sim is live */
  recentEventCount: number;
  /**
   * Where the data comes from. 'demo' is the built-in simulator, 'live' means a
   * real ESP32 is reporting through server/bridge.mjs or Firebase Realtime Database.
   */
  source: 'demo' | 'live';
  /** true only while the board has reported within the last 20 s or Firebase hardware is active */
  boardOnline: boolean;
  /** per-zone breakdown from the board; empty in demo mode */
  zones: BridgeZone[];
  /** Real-time Random Forest AI prediction from Firebase (/ai_forecast) */
  aiForecast: AIForecast | null;
  /** Toggle between built-in simulator and Firebase live hardware mode */
  firebaseHardwareMode: boolean;
  setFirebaseHardwareMode: (enabled: boolean) => void;
}

const Ctx = createContext<Store | null>(null);

const HISTORY_DAYS = 14;

export function StoreProvider({ children }: { children: ReactNode }) {
  // Backfill is anchored on the *real* clock at mount, then the live gate takes over.
  const boot = useMemo(() => {
    const now = Date.now();
    const hist = backfill(HISTORY_DAYS, now);
    const last = hist.series.at(-1)?.occupancy ?? 0;
    return { now, hist, last };
  }, []);

  const gateRef = useRef<LiveGateType>(null as unknown as LiveGateType);
  if (gateRef.current === null) {
    gateRef.current = new LiveGate(boot.last, boot.now);
  }

  const [capacity, setCapacity] = useState<number>(CAPACITY);
  const [events, setEvents] = useState<ParkingEvent[]>(() =>
    [...boot.hist.events.slice(-800), ...seedAnomalies(boot.now)].sort((a, b) => b.ts - a.ts)
  );

  const [corrections, setCorrections] = useState<Correction[]>(() =>
    seedCorrections(boot.hist.series, boot.now)
  );

  const [now, setNow] = useState(boot.now);
  const [hasSignal, setHasSignal] = useState(true);
  const [speed, setSpeed] = useState<Speed>(1);
  const [liveTail, setLiveTail] = useState<OccupancyPoint[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>(() => seedCalendar());
  const weather = useMemo(() => forecast(new Date(boot.now)), [boot.now]);

  /* ---------------------------------------------------------------- *
   * Firebase Realtime Database (Lot, Events, Corrections, Calendar, AI)
   * ---------------------------------------------------------------- */
  const [firebaseReady, setFirebaseReady] = useState<boolean>(false);
  const [aiForecast, setAiForecast] = useState<AIForecast | null>(null);
  const [firebaseEvents, setFirebaseEvents] = useState<ParkingEvent[]>([]);
  const [firebaseLot, setFirebaseLot] = useState<LotRecord | null>(null);
  const [firebaseHardwareMode, setFirebaseHardwareMode] = useState<boolean>(false);
  const seedDoneRef = useRef<boolean>(false);
  const lastSyncedLotRef = useRef<{ occupied: number; capacity: number } | null>(null);

  useEffect(() => {
    let active = true;

    seedDatabaseToFirebase()
      .catch(() => {})
      .finally(() => {
        if (!active) return;
        seedDoneRef.current = true;
        setFirebaseReady(true);
      });

    const unsubForecast = listenToAIForecast((data) => {
      if (!active) return;
      setAiForecast(data);
    });

    const unsubLot = listenToLot((lot) => {
      if (!active) return;
      setFirebaseLot(lot);
      if (lot.capacity > 0) {
        setCapacity(lot.capacity);
      }
    });

    const unsubEvents = listenToGateEvents((rawEvents) => {
      if (!active) return;
      const mapped: ParkingEvent[] = rawEvents
        .map((item, idx) => ({
          id: item.id || `fb-${idx}`,
          ts: item.timestamp,
          direction: (item.type === 'exit' ? 'out' : 'in') as 'in' | 'out',
          gate: item.gate,
          source: (item.source === 'manual' ? 'manual' : 'sensor') as 'sensor' | 'manual',
        }))
        .sort((a, b) => b.ts - a.ts);

      setFirebaseEvents(mapped);
      if (mapped.length > 0) {
        setFirebaseHardwareMode(true);
      }
    });

    const unsubCorrections = listenToCorrections((remoteCorrections) => {
      if (!active) return;
      if (remoteCorrections.length > 0 || seedDoneRef.current) {
        setCorrections(remoteCorrections);
      }
    });

    const unsubCalendar = subscribeCalendarEvents((remoteCalendar) => {
      if (!active) return;
      if (remoteCalendar.length > 0 || seedDoneRef.current) {
        setCalendarEvents(remoteCalendar);
      }
    });

    return () => {
      active = false;
      unsubForecast();
      unsubLot();
      unsubEvents();
      unsubCorrections();
      unsubCalendar();
    };
  }, []);

  /* ---------------------------------------------------------------- *
   * Local Live board (ESP32 through server/bridge.mjs)
   * ---------------------------------------------------------------- */
  const [bridge, setBridge] = useState<BridgeState | null>(null);
  const [bridgeOnline, setBridgeOnline] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const poll = async () => {
      const state = await fetchBridgeState();
      if (cancelled) return;
      setBridge(state);
      setBridgeOnline(isBoardOnline(state));
      timer = window.setTimeout(poll, 1000);
    };

    poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  /** The board is the source of truth whenever local bridge OR Firebase hardware is active. */
  const boardOnline = bridgeOnline || firebaseHardwareMode;
  const source: 'demo' | 'live' = boardOnline ? 'live' : 'demo';
  const liveMode = source === 'live';

  // Use local bridge events if online, otherwise Firebase hardware events in live mode.
  const liveEvents = bridgeOnline ? (bridge?.events ?? []) : firebaseEvents;

  const addCalendarEvents = useCallback((incoming: Omit<CalendarEvent, 'id'>[]) => {
    const timestamp = Date.now();
    const created: CalendarEvent[] = incoming.map((e, i) => ({
      ...e,
      id: `cal-${timestamp}-${i}-${Math.random().toString(36).slice(2, 5)}`,
    }));
    setCalendarEvents((prev) => [...prev, ...created]);
    syncAddCalendarEvents(created);
  }, []);

  const removeCalendarEvent = useCallback((id: string) => {
    setCalendarEvents((prev) => prev.filter((e) => e.id !== id));
    syncRemoveCalendarEvent(id);
  }, []);

  const speedRef = useRef(speed);
  speedRef.current = speed;

  const capacityRef = useRef(capacity);
  useEffect(() => {
    capacityRef.current = capacity;
  }, [capacity]);

  /**
   * The live loop. Every second, ask the gate what happened since the last tick
   * and append only those events.
   */
  useEffect(() => {
    const id = setInterval(() => {
      const wall = Date.now();
      setNow(wall);
      if (!hasSignal) return;
      if (liveMode) return;

      const fresh = gateRef.current.tick(wall, speedRef.current);
      if (fresh.length) {
        const cap = capacityRef.current;
        const occ = Math.max(0, Math.min(cap, gateRef.current.currentOccupancy));
        setEvents((prev) => [...fresh.slice().reverse(), ...prev]);
        setLiveTail((tail) =>
          [
            ...tail,
            {
              ts: wall,
              occupancy: occ,
              free: Math.max(0, cap - occ),
              pct: cap > 0 ? (occ / cap) * 100 : 0,
            },
          ].slice(-720)
        );
      }
    }, 1000);
    return () => clearInterval(id);
  }, [hasSignal, liveMode]);

  const viewEvents = liveMode ? liveEvents : events;

  const lastEventAt = viewEvents.length ? Math.max(...viewEvents.map((e) => e.ts)) : boot.now;

  const ageSeconds = bridgeOnline
    ? Math.floor((bridge?.ageMs ?? 0) / 1000)
    : hasSignal
      ? Math.max(0, Math.floor((now - lastEventAt) / 1000))
      : 900;

  const occupancy = useMemo(() => {
    if (bridgeOnline) {
      return Math.max(0, Math.min(capacity, bridge?.occupied ?? 0));
    }
    if (firebaseHardwareMode) {
      if (firebaseEvents.length > 0) {
        const net = firebaseEvents.reduce((acc, e) => acc + (e.direction === 'in' ? 1 : -1), 0);
        return Math.max(0, Math.min(capacity, net));
      }
      if (firebaseLot) {
        return Math.max(0, Math.min(capacity, firebaseLot.occupied));
      }
      return 0;
    }
    const c = corrections.at(-1);
    const baseline = c ? c.next : 0;
    const since = c ? c.ts : 0;
    const replayed = events
      .filter((e) => e.ts > since)
      .reduce((acc, e) => acc + (e.direction === 'in' ? 1 : -1), 0);
    return Math.max(0, Math.min(capacity, baseline + replayed));
  }, [events, corrections, bridgeOnline, bridge, firebaseHardwareMode, firebaseEvents, firebaseLot, capacity]);

  // Keep the simulator's internal count aligned and sync current occupancy to Firebase after seeding.
  useEffect(() => {
    if (!liveMode) {
      gateRef.current.setOccupancy(occupancy);
    }
    if (!firebaseReady) return;
    const prev = lastSyncedLotRef.current;
    if (prev && prev.occupied === occupancy && prev.capacity === capacity) {
      return;
    }
    lastSyncedLotRef.current = { occupied: occupancy, capacity };
    syncOccupiedCountToFirebase(occupancy, capacity, LOT_NAME);
  }, [occupancy, capacity, liveMode, firebaseReady]);

  const free = Math.max(0, capacity - occupancy);

  const todayStart = useMemo(() => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }, [now]);

  const snapshot: LotSnapshot = useMemo(() => {
    const todays = viewEvents.filter((e) => e.ts >= todayStart && e.ts <= now);
    return {
      capacity,
      occupancy,
      free,
      status: statusFor(free, capacity, ageSeconds),
      lastEventAt,
      ageSeconds,
      todayEntries: todays.filter((e) => e.direction === 'in').length,
      todayExits: todays.filter((e) => e.direction === 'out').length,
    };
  }, [capacity, occupancy, free, ageSeconds, lastEventAt, viewEvents, todayStart, now]);

  const recentEventCount = useMemo(
    () => viewEvents.filter((e) => e.ts >= now - 60_000).length,
    [viewEvents, now]
  );

  /** History up to the boot moment, plus the live tail. */
  const series = useMemo(() => {
    const hist = boot.hist.series.filter((p) => p.ts <= boot.now);
    return [...hist, ...liveTail];
  }, [boot, liveTail]);

  const setOccupied = useCallback(
    (to: number, reason: string, operator: string) => {
      if (liveMode) return;
      const next = Math.max(0, Math.min(capacity, Math.round(to)));
      if (next === occupancy) return;
      const correction: Correction = {
        id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ts: Date.now(),
        operator,
        previous: occupancy,
        next,
        reason,
      };
      setCorrections((prev) => [...prev, correction]);
      saveCorrectionToFirebase(correction);
      lastSyncedLotRef.current = { occupied: next, capacity };
      syncOccupiedCountToFirebase(next, capacity, LOT_NAME);
    },
    [occupancy, capacity, liveMode]
  );

  const setLotCapacity = useCallback(
    (nextCap: number) => {
      const clamped = Math.max(1, Math.round(nextCap));
      setCapacity(clamped);
      const clampedOcc = Math.min(occupancy, clamped);
      lastSyncedLotRef.current = { occupied: clampedOcc, capacity: clamped };
      syncOccupiedCountToFirebase(clampedOcc, clamped, LOT_NAME);
    },
    [occupancy]
  );

  const value: Store = {
    lotName: LOT_NAME,
    capacity,
    setLotCapacity,
    events: viewEvents,
    corrections,
    snapshot,
    series,
    setOccupied,
    calendar: calendarEvents,
    addCalendarEvents,
    removeCalendarEvent,
    weather,
    hasSignal,
    toggleSignal: () => setHasSignal((s) => !s),
    speed,
    setSpeed,
    recentEventCount,
    source,
    boardOnline,
    zones: bridge?.zones ?? [],
    aiForecast,
    firebaseHardwareMode,
    setFirebaseHardwareMode,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStore outside StoreProvider');
  return v;
}
