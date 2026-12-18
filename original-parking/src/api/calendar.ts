/**
 * Campus calendar — the events that actually move parking demand.
 *
 * This exists because occupancy is forecast from *regimes*, not just from
 * hour-of-week: exam week, mid-sem break, a public holiday and Ramadan all
 * reshape the day. Nothing in the gate log explains those shifts on its own, so
 * they have to be recorded separately and joined on date.
 */

export type EventKind = 'semester' | 'exam' | 'break' | 'holiday' | 'event';

/** How the event is expected to move occupancy. Drives the wording in the UI. */
export type ParkingImpact = 'empties' | 'fuller' | 'neutral';

export interface CalendarEvent {
  id: string;
  title: string;
  /** ISO date, inclusive */
  start: string;
  /** ISO date, inclusive */
  end: string;
  kind: EventKind;
  impact: ParkingImpact;
  note?: string;
  /** true when added via import, so the UI can show provenance */
  imported?: boolean;
}

export const KIND_LABEL: Record<EventKind, string> = {
  semester: 'Semester',
  exam: 'Examinations',
  break: 'Break',
  holiday: 'Public holiday',
  event: 'Campus event',
};

export const KIND_TONE: Record<EventKind, string> = {
  semester: 'bg-primary/15 text-primary',
  exam: 'bg-warn/15 text-warn',
  break: 'bg-success/15 text-success',
  holiday: 'bg-info/15 text-info',
  event: 'bg-surfaceRaised text-textMuted',
};

export const IMPACT_LABEL: Record<ParkingImpact, string> = {
  empties: 'Lot empties',
  fuller: 'Lot fills earlier',
  neutral: 'No expected effect',
};

export const IMPACT_TONE: Record<ParkingImpact, string> = {
  empties: 'text-success',
  fuller: 'text-warn',
  neutral: 'text-textFaint',
};

/** yyyy-mm-dd for a Date, in local time (never UTC — a calendar day is local). */
export function isoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseIso(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

function shift(days: number, base = new Date()): string {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

/**
 * Seeded relative to today so the calendar always has content in the visible
 * month, whatever day the prototype is opened.
 */
export function seedCalendar(now = new Date()): CalendarEvent[] {
  const y = now.getFullYear();
  return [
    {
      id: 'cal-1',
      title: 'Mid-semester break',
      start: shift(-6, now),
      end: shift(1, now),
      kind: 'break',
      impact: 'empties',
      note: 'Most residents travel home; occupancy typically halves.',
    },
    {
      id: 'cal-2',
      title: 'Deepavali',
      start: shift(2, now),
      end: shift(2, now),
      kind: 'holiday',
      impact: 'empties',
      note: 'Public holiday — reduced evening arrivals.',
    },
    {
      id: 'cal-3',
      title: 'Study week',
      start: shift(9, now),
      end: shift(15, now),
      kind: 'semester',
      impact: 'fuller',
      note: 'Residents stay on campus all day, so the lot stays occupied midday.',
    },
    {
      id: 'cal-4',
      title: 'Final examinations',
      start: shift(16, now),
      end: shift(27, now),
      kind: 'exam',
      impact: 'fuller',
      note: 'Peak evening occupancy climbs and the morning trough disappears.',
    },
    {
      id: 'cal-5',
      title: 'Semester break',
      start: shift(28, now),
      end: shift(48, now),
      kind: 'break',
      impact: 'empties',
      note: 'Three-week closure of teaching; lot runs near empty.',
    },
    {
      id: 'cal-6',
      title: `Semester ${now.getMonth() >= 6 ? 1 : 2} registration`,
      start: `${y}-${String(now.getMonth() + 1).padStart(2, '0')}-01`,
      end: `${y}-${String(now.getMonth() + 1).padStart(2, '0')}-05`,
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
      start: shift(5, now),
      end: shift(5, now),
      kind: 'event',
      impact: 'fuller',
      note: 'Visitors park on campus for the day; expect visitor bays to fill by 08:00.',
    },
  ];
}

/* ------------------------------------------------------------------ *
 * Import
 * ------------------------------------------------------------------ */

export interface ImportRow {
  line: number;
  raw: string;
  event?: Omit<CalendarEvent, 'id'>;
  error?: string;
}

const KINDS: EventKind[] = ['semester', 'exam', 'break', 'holiday', 'event'];
const IMPACTS: ParkingImpact[] = ['empties', 'fuller', 'neutral'];

/**
 * CSV import: `title,start,end,kind,impact[,note]`
 *
 * Deliberately permissive about whitespace and quoting, strict about dates —
 * a calendar with a silently wrong date is worse than a refused row, because it
 * quietly poisons the forecast rather than showing an error.
 */
export function parseImport(text: string): ImportRow[] {
  const rows: ImportRow[] = [];
  const lines = text.split(/\r?\n/);

  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    // Skip a header row if present.
    if (i === 0 && /title/i.test(line) && /start/i.test(line)) return;

    const cells = line.match(/("([^"]*)"|[^,]*)(,|$)/g);
    const parts = (cells ?? line.split(',')).map((c) =>
      c.replace(/,$/, '').replace(/^"|"$/g, '').trim()
    );

    if (parts.length < 5) {
      rows.push({ line: i + 1, raw: line, error: 'Expected at least 5 columns' });
      return;
    }
    const [title, start, end, kind, impact, ...rest] = parts;
    const iso = /^\d{4}-\d{2}-\d{2}$/;
    if (!title) {
      rows.push({ line: i + 1, raw: line, error: 'Missing title' });
      return;
    }
    if (!iso.test(start) || !iso.test(end)) {
      rows.push({ line: i + 1, raw: line, error: 'Dates must be yyyy-mm-dd' });
      return;
    }
    if (parseIso(end) < parseIso(start)) {
      rows.push({ line: i + 1, raw: line, error: 'End date is before start date' });
      return;
    }
    const k = kind.toLowerCase() as EventKind;
    if (!KINDS.includes(k)) {
      rows.push({ line: i + 1, raw: line, error: `Unknown kind "${kind}"` });
      return;
    }
    const im = (impact || 'neutral').toLowerCase() as ParkingImpact;
    if (!IMPACTS.includes(im)) {
      rows.push({ line: i + 1, raw: line, error: `Unknown impact "${impact}"` });
      return;
    }
    rows.push({
      line: i + 1,
      raw: line,
      event: {
        title,
        start,
        end,
        kind: k,
        impact: im,
        note: rest.join(',').trim() || undefined,
        imported: true,
      },
    });
  });

  return rows;
}

/** Events overlapping a given ISO date, inclusive of both ends. */
export function eventsOn(events: CalendarEvent[], iso: string): CalendarEvent[] {
  return events.filter((e) => iso >= e.start && iso <= e.end);
}

/** Aggregate impact for a date — "fuller" wins over "empties" only if unmixed. */
export function dayImpact(events: CalendarEvent[], iso: string): ParkingImpact | null {
  const on = eventsOn(events, iso);
  if (!on.length) return null;
  const set = new Set(on.map((e) => e.impact));
  if (set.size === 1) return [...set][0];
  return 'neutral';
}

/* ------------------------------------------------------------------ *
 * Firebase Realtime Database Sync (/calendar)
 * ------------------------------------------------------------------ */

import {
  listenToCalendarEvents,
  addCalendarEventsToFirebase,
  removeCalendarEventFromFirebase,
} from './firebase';

export function subscribeCalendarEvents(callback: (events: CalendarEvent[]) => void) {
  return listenToCalendarEvents(callback);
}

export function syncAddCalendarEvents(events: CalendarEvent[]): Promise<void> {
  return addCalendarEventsToFirebase(events);
}

export function syncRemoveCalendarEvent(id: string): Promise<void> {
  return removeCalendarEventFromFirebase(id);
}
