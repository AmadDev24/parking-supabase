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
import { isBoardOnline } from './livegate';
import {
  listenToAIForecast,
  listenToCorrections,
  listenToForecastHourly,
  listenToGateEvents,
  listenToLot,
  saveCorrection,
  saveLotCapacity,
  type AIForecast,
  type ForecastHour,
  type LotRecord,
  type ZoneRecord,
} from './backend';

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
   * real ESP32 is reporting through /api/ingest into Supabase.
   */
  source: 'demo' | 'live';
  /** true only while the board has reported within the last 20 s, or gate events exist */
  boardOnline: boolean;
  /** per-zone breakdown from the board; empty in demo mode */
  zones: ZoneRecord[];
  /** Next-hour prediction written by the model server (ai_forecast table) */
  aiForecast: AIForecast | null;
  /** Hour-by-hour prediction for the next 24 h (forecast_hourly table) */
  forecastHourly: ForecastHour[];
  /** Toggle between built-in simulator and live hardware data from Supabase */
  hardwareMode: boolean;
  setHardwareMode: (enabled: boolean) => void;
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
   * Supabase (lot, gate events, corrections, calendar, model forecast)
   * ---------------------------------------------------------------- */
  const [aiForecast, setAiForecast] = useState<AIForecast | null>(null);
  const [forecastHourly, setForecastHourly] = useState<ForecastHour[]>([]);
  const [remoteEvents, setRemoteEvents] = useState<ParkingEvent[]>([]);
  const [remoteLot, setRemoteLot] = useState<LotRecord | null>(null);
  const [hardwareMode, setHardwareMode] = useState<boolean>(false);
  const remoteLoadedRef = useRef<boolean>(false);

  useEffect(() => {
    let active = true;

    const unsubForecast = listenToAIForecast((data) => {
      if (active) setAiForecast(data);
    });
    const unsubHourly = listenToForecastHourly((rows) => {
      if (active) setForecastHourly(rows);
    });

    const unsubLot = listenToLot((lot) => {
      if (!active) return;
      remoteLoadedRef.current = true;
      setRemoteLot(lot);
      if (lot.capacity > 0) setCapacity(lot.capacity);
    });

    const unsubEvents = listenToGateEvents((rawEvents) => {
      if (!active) return;
      const mapped: ParkingEvent[] = rawEvents
        .map((item, idx) => ({
          id: item.id || `sb-${idx}`,
          ts: item.timestamp,
          direction: (item.type === 'exit' ? 'out' : 'in') as 'in' | 'out',
          gate: item.gate,
          source: (item.source === 'manual' ? 'manual' : 'sensor') as 'sensor' | 'manual',
        }))
        .sort((a, b) => b.ts - a.ts);
      setRemoteEvents(mapped);
      if (mapped.length > 0) setHardwareMode(true);
    });

    const unsubCorrections = listenToCorrections((remoteCorrections) => {
      if (!active) return;
      if (remoteCorrections.length > 0 || remoteLoadedRef.current) {
        setCorrections(remoteCorrections);
      }
    });

    const unsubCalendar = subscribeCalendarEvents((remoteCalendar) => {
      if (!active) return;
      if (remoteCalendar.length > 0 || remoteLoadedRef.current) {
        setCalendarEvents(remoteCalendar);
      }
    });

    return () => {
      active = false;
      unsubForecast();
      unsubHourly();
      unsubLot();
      unsubEvents();
      unsubCorrections();
      unsubCalendar();
    };
  }, []);

  /* ---------------------------------------------------------------- *
   * ESP32 board status, as last written by /api/ingest into the lot row
   * ---------------------------------------------------------------- */
  const bridgeOnline = isBoardOnline(remoteLot, now);

  /** The board is the source of truth whenever it is reporting or live events exist. */
  const boardOnline = bridgeOnline || hardwareMode;
  const source: 'demo' | 'live' = boardOnline ? 'live' : 'demo';
  const liveMode = source === 'live';

  const liveEvents = remoteEvents;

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
    ? Math.max(0, Math.floor((now - (remoteLot?.lastSeen ?? now)) / 1000))
    : hasSignal
      ? Math.max(0, Math.floor((now - lastEventAt) / 1000))
      : 900;

  const occupancy = useMemo(() => {
    if (liveMode) {
      // lot.occupied is kept by Postgres: gate_events and corrections triggers,
      // or the zone totals the board reports through /api/ingest.
      return Math.max(0, Math.min(capacity, remoteLot?.occupied ?? 0));
    }
    const c = corrections.at(-1);
    const baseline = c ? c.next : 0;
    const since = c ? c.ts : 0;
    const replayed = events
      .filter((e) => e.ts > since)
      .reduce((acc, e) => acc + (e.direction === 'in' ? 1 : -1), 0);
    return Math.max(0, Math.min(capacity, baseline + replayed));
  }, [events, corrections, liveMode, remoteLot, capacity]);

  // Keep the simulator's internal count aligned with the displayed number.
  useEffect(() => {
    if (!liveMode) gateRef.current.setOccupancy(occupancy);
  }, [occupancy, liveMode]);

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
      // officer/admin only (RLS); a trigger copies `next` into lot.occupied
      saveCorrection(correction);
    },
    [occupancy, capacity, liveMode]
  );

  const setLotCapacity = useCallback(
    (nextCap: number) => {
      const clamped = Math.max(1, Math.round(nextCap));
      setCapacity(clamped);
      saveLotCapacity(clamped); // admin only (RLS)
    },
    []
  );

  const value: Store = {
    lotName: remoteLot?.lotName || LOT_NAME,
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
    zones: remoteLot?.zones ?? [],
    aiForecast,
    forecastHourly,
    hardwareMode,
    setHardwareMode,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStore outside StoreProvider');
  return v;
}
