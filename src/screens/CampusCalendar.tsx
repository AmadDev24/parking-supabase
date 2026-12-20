import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useStore } from '../api/store';
import { useAuth } from '../auth/roles';
import { deliver } from '../notify/notify';
import {
  Button,
  Card,
  Field,
  Modal,
  Switch,
  cx,
  inputClass,
  Empty,
} from '../ui/primitives';
import {
  KIND_LABEL,
  KIND_TONE,
  IMPACT_LABEL,
  IMPACT_TONE,
  isoDate,
  parseIso,
  parseImport,
  dayImpact,
  type CalendarEvent,
  type EventKind,
  type ParkingImpact,
} from '../api/calendar';
import { CONDITION_ICON, CONDITION_TONE, rainyWindow } from '../api/weather';

const ALL_KINDS: EventKind[] = ['semester', 'exam', 'break', 'holiday', 'event'];

/**
 * Campus calendar — interactive month grid paired with a selected-day agenda
 * and quick category filters.
 *
 * Viewers (students and staff) can browse, search, and click any day to check
 * expected parking impact; admins can add, import CSV, or remove events directly.
 */
export function CampusCalendar() {
  const { calendar, addCalendarEvents, removeCalendarEvent, weather } = useStore();
  const { can } = useAuth();
  const canEdit = can('calendar.edit');

  const today = isoDate(new Date());
  const [selectedIso, setSelectedIso] = useState(today);
  const [monthOffset, setMonthOffset] = useState(0);
  const [kindFilter, setKindFilter] = useState<EventKind | 'all'>('all');
  const [query, setQuery] = useState('');
  const [agendaTab, setAgendaTab] = useState<'upcoming' | 'past'>('upcoming');
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<CalendarEvent | null>(null);

  const monthDate = useMemo(() => {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() + monthOffset);
    return d;
  }, [monthOffset]);

  const monthLabel = monthDate.toLocaleDateString([], { month: 'long', year: 'numeric' });

  const filteredCalendar = useMemo(() => {
    const q = query.trim().toLowerCase();
    return calendar.filter((e) => {
      if (kindFilter !== 'all' && e.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        (e.note?.toLowerCase().includes(q) ?? false) ||
        KIND_LABEL[e.kind].toLowerCase().includes(q)
      );
    });
  }, [calendar, kindFilter, query]);

  /** Events in the visible month, plus anything ongoing from earlier. */
  const monthEvents = useMemo(() => {
    const first = isoDate(monthDate);
    const last = isoDate(new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0));
    return filteredCalendar
      .filter((e) => e.end >= first && e.start <= last)
      .sort((a, b) => a.start.localeCompare(b.start));
  }, [filteredCalendar, monthDate]);

  const selectedEvents = useMemo(
    () =>
      filteredCalendar
        .filter((e) => selectedIso >= e.start && selectedIso <= e.end)
        .sort((a, b) => a.start.localeCompare(b.start)),
    [filteredCalendar, selectedIso]
  );

  const upcoming = useMemo(
    () =>
      filteredCalendar
        .filter((e) => e.end >= today)
        .sort((a, b) => a.start.localeCompare(b.start)),
    [filteredCalendar, today]
  );

  const past = useMemo(
    () =>
      filteredCalendar
        .filter((e) => e.end < today)
        .sort((a, b) => b.start.localeCompare(a.start)),
    [filteredCalendar, today]
  );

  const todayImpact = dayImpact(calendar, today);
  const todayEvents = calendar.filter((e) => today >= e.start && today <= e.end);
  const selectedImpact = dayImpact(calendar, selectedIso);
  const rain = rainyWindow(weather);

  function jumpToDate(iso: string) {
    const target = parseIso(iso);
    const now = new Date();
    const diffMonths =
      (target.getFullYear() - now.getFullYear()) * 12 + (target.getMonth() - now.getMonth());
    setMonthOffset(diffMonths);
    setSelectedIso(iso);
  }

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* Top summary & admin actions */}
      <Card className="border-primary/25 bg-primary/[0.04]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-h3 text-primary">
              ◈
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-body font-medium text-text">
                  Today:{' '}
                  {todayEvents.length
                    ? todayEvents.map((e) => e.title).join(' · ')
                    : 'No scheduled campus events'}
                </span>
                {todayImpact && (
                  <span
                    className={cx(
                      'rounded-full bg-surfaceRaised px-2.5 py-0.5 text-caption font-medium',
                      IMPACT_TONE[todayImpact]
                    )}
                  >
                    {IMPACT_LABEL[todayImpact]}
                  </span>
                )}
              </div>
              {rain ? (
                <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-caption text-textMuted">
                  <span className={cx('text-body leading-none', CONDITION_TONE[rain.peak.condition])}>
                    {CONDITION_ICON[rain.peak.condition]}
                  </span>
                  <span>
                    Rain expected {rain.label} (peak {rain.peak.rainMm} mm at{' '}
                    {new Date(rain.peak.ts).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                    ) — expect more students driving instead of walking.
                  </span>
                </p>
              ) : (
                <p className="mt-1 text-caption text-textMuted">
                  Select any date below to inspect campus events and expected parking demand.
                </p>
              )}
            </div>
          </div>

          {canEdit && (
            <div className="flex shrink-0 flex-wrap gap-2">
              <Button variant="primary" onClick={() => setAdding(true)}>
                + Add event
              </Button>
              <Button variant="subtle" onClick={() => setImporting(true)}>
                Import CSV
              </Button>
            </div>
          )}
        </div>
      </Card>

      {/* Filter & search bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          <button
            type="button"
            onClick={() => setKindFilter('all')}
            className={cx(
              'shrink-0 rounded-full border px-3 py-1 text-caption transition-colors',
              kindFilter === 'all'
                ? 'border-primary/50 bg-primary/15 text-primary font-medium'
                : 'border-border bg-surface text-textMuted hover:text-text'
            )}
          >
            All ({calendar.length})
          </button>
          {ALL_KINDS.map((k) => {
            const count = calendar.filter((e) => e.kind === k).length;
            return (
              <button
                key={k}
                type="button"
                onClick={() => setKindFilter(k)}
                className={cx(
                  'shrink-0 rounded-full border px-3 py-1 text-caption transition-colors',
                  kindFilter === k
                    ? 'border-primary/50 bg-primary/15 text-primary font-medium'
                    : 'border-border bg-surface text-textMuted hover:text-text'
                )}
              >
                {KIND_LABEL[k]} ({count})
              </button>
            );
          })}
        </div>

        <input
          className={cx(inputClass, 'sm:max-w-[240px]')}
          placeholder="Search events…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {/* Main split workspace: Month grid + Selected Day & Agenda */}
      <div className="grid gap-4 lg:grid-cols-[1.55fr_1fr] lg:gap-6">
        {/* Month Grid */}
        <Card padded={false} className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
            <div>
              <h3 className="text-h3 text-text">{monthLabel}</h3>
              <p className="mt-0.5 text-caption text-textFaint">
                {monthEvents.length} event{monthEvents.length === 1 ? '' : 's'} this month
              </p>
            </div>

            <div className="flex items-center gap-3">
              <div className="hidden items-center gap-3 text-[11px] text-textFaint sm:flex">
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-warn" />
                  Fuller
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-success" />
                  Empties
                </span>
              </div>

              <div className="flex gap-1">
                <button
                  onClick={() => setMonthOffset((m) => m - 1)}
                  className="h-9 w-9 rounded-md border border-border text-textMuted hover:bg-surfaceRaised hover:text-text"
                  aria-label="Previous month"
                >
                  ‹
                </button>
                <button
                  onClick={() => jumpToDate(today)}
                  className="h-9 rounded-md border border-border px-3 text-caption text-textMuted hover:bg-surfaceRaised hover:text-text"
                >
                  Today
                </button>
                <button
                  onClick={() => setMonthOffset((m) => m + 1)}
                  className="h-9 w-9 rounded-md border border-border text-textMuted hover:bg-surfaceRaised hover:text-text"
                  aria-label="Next month"
                >
                  ›
                </button>
              </div>
            </div>
          </div>

          <MonthGrid
            monthDate={monthDate}
            events={filteredCalendar}
            selectedIso={selectedIso}
            onSelectDay={setSelectedIso}
          />
        </Card>

        {/* Right Side Panel: Selected Day + Upcoming/Past */}
        <div className="space-y-4 lg:space-y-6">
          <Card>
            <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
              <div>
                <p className="text-label text-textFaint">Selected day</p>
                <h3 className="mt-0.5 text-h3 text-text">
                  {parseIso(selectedIso).toLocaleDateString([], {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })}
                </h3>
                <p
                  className={cx(
                    'mt-0.5 text-caption',
                    selectedImpact ? IMPACT_TONE[selectedImpact] : 'text-textFaint'
                  )}
                >
                  {selectedImpact ? IMPACT_LABEL[selectedImpact] : 'Normal weekday/weekend pattern'}
                </p>
              </div>
              {canEdit && (
                <Button size="sm" variant="subtle" onClick={() => setAdding(true)}>
                  + Add
                </Button>
              )}
            </div>

            {selectedEvents.length ? (
              <ul className="mt-3 space-y-3">
                {selectedEvents.map((e) => (
                  <EventRow
                    key={e.id}
                    event={e}
                    canEdit={canEdit}
                    onDelete={() => setConfirmDelete(e)}
                  />
                ))}
              </ul>
            ) : (
              <p className="mt-4 text-caption text-textFaint">
                No campus events on this date.
              </p>
            )}
          </Card>

          <Card>
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex gap-1 rounded-md bg-surfaceRaised p-1">
                <button
                  type="button"
                  onClick={() => setAgendaTab('upcoming')}
                  className={cx(
                    'rounded px-3 py-1 text-caption transition-colors',
                    agendaTab === 'upcoming'
                      ? 'bg-surface font-medium text-text'
                      : 'text-textMuted hover:text-text'
                  )}
                >
                  Upcoming ({upcoming.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAgendaTab('past')}
                  className={cx(
                    'rounded px-3 py-1 text-caption transition-colors',
                    agendaTab === 'past'
                      ? 'bg-surface font-medium text-text'
                      : 'text-textMuted hover:text-text'
                  )}
                >
                  Past ({past.length})
                </button>
              </div>
            </div>

            {agendaTab === 'upcoming' ? (
              upcoming.length ? (
                <ul className="max-h-[360px] space-y-3 overflow-y-auto pr-1">
                  {upcoming.map((e) => (
                    <EventRow
                      key={e.id}
                      event={e}
                      canEdit={canEdit}
                      onSelect={() => jumpToDate(e.start)}
                      onDelete={() => setConfirmDelete(e)}
                    />
                  ))}
                </ul>
              ) : (
                <Empty>No upcoming events match your filter.</Empty>
              )
            ) : past.length ? (
              <ul className="max-h-[360px] space-y-3 overflow-y-auto pr-1 opacity-80">
                {past.slice(0, 12).map((e) => (
                  <EventRow
                    key={e.id}
                    event={e}
                    canEdit={canEdit}
                    onSelect={() => jumpToDate(e.start)}
                    onDelete={() => setConfirmDelete(e)}
                  />
                ))}
              </ul>
            ) : (
              <Empty>No past events match your filter.</Empty>
            )}
          </Card>
        </div>
      </div>

      {adding && (
        <AddEventModal
          initialDate={selectedIso}
          onClose={() => setAdding(false)}
          onAdd={addCalendarEvents}
        />
      )}
      {importing && (
        <ImportModal
          onClose={() => setImporting(false)}
          onImport={addCalendarEvents}
          existing={calendar}
        />
      )}
      {confirmDelete && (
        <Modal
          title="Remove this event?"
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  removeCalendarEvent(confirmDelete.id);
                  deliver({
                    kind: 'success',
                    title: 'Event removed',
                    body: confirmDelete.title,
                  });
                  setConfirmDelete(null);
                }}
              >
                Remove
              </Button>
            </>
          }
        >
          <p className="text-body text-textMuted">
            <span className="text-text">{confirmDelete.title}</span> will be removed from{' '}
            {confirmDelete.start === confirmDelete.end
              ? confirmDelete.start
              : `${confirmDelete.start} to ${confirmDelete.end}`}
            .
          </p>
        </Modal>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function MonthGrid({
  monthDate,
  events,
  selectedIso,
  onSelectDay,
}: {
  monthDate: Date;
  events: CalendarEvent[];
  selectedIso: string;
  onSelectDay: (iso: string) => void;
}) {
  const year = monthDate.getFullYear();
  const month = monthDate.getMonth();
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const todayIso = isoDate(new Date());

  const cells: (string | null)[] = [
    ...Array.from({ length: firstDow }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => isoDate(new Date(year, month, i + 1))),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const dows = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return (
    <div className="relative">
      <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-8 bg-gradient-to-l from-surface to-transparent sm:hidden" />
      <div className="overflow-x-auto p-3 sm:p-4">
        <div className="w-full min-w-[560px]">
          <div className="mb-1.5 grid grid-cols-7 gap-1.5">
            {dows.map((d) => (
              <div key={d} className="px-1 py-1 text-center text-label text-textFaint">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {cells.map((iso, i) => {
              if (!iso) return <div key={`e${i}`} className="min-h-[82px] rounded-md" />;
              const on = events.filter((e) => iso >= e.start && iso <= e.end);
              const isToday = iso === todayIso;
              const isSelected = iso === selectedIso;
              const impact = dayImpact(events, iso);

              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => onSelectDay(iso)}
                  className={cx(
                    'flex min-h-[82px] flex-col rounded-md border p-1.5 text-left transition-colors',
                    isSelected
                      ? 'border-primary bg-primary/10 ring-1 ring-primary/50'
                      : isToday
                        ? 'border-primary/40 bg-primary/[0.04] hover:border-primary/60'
                        : 'border-border bg-surfaceRaised/40 hover:border-borderStrong hover:bg-surfaceRaised/70'
                  )}
                >
                  <div className="flex w-full items-center justify-between">
                    <span
                      className={cx(
                        'tabular inline-flex h-6 w-6 items-center justify-center rounded-full text-caption',
                        isToday
                          ? 'bg-primary font-semibold text-bg'
                          : isSelected
                            ? 'font-semibold text-primary'
                            : 'text-textMuted'
                      )}
                    >
                      {parseIso(iso).getDate()}
                    </span>
                    {impact && (
                      <span
                        className={cx(
                          'h-2 w-2 rounded-full',
                          impact === 'empties' && 'bg-success',
                          impact === 'fuller' && 'bg-warn',
                          impact === 'neutral' && 'bg-textFaint'
                        )}
                        title={IMPACT_LABEL[impact]}
                      />
                    )}
                  </div>
                  <div className="mt-1 w-full space-y-0.5">
                    {on.slice(0, 2).map((e) => (
                      <div
                        key={e.id}
                        className={cx(
                          'truncate rounded px-1.5 py-0.5 text-[10px] leading-tight font-medium',
                          KIND_TONE[e.kind]
                        )}
                        title={`${e.title} — ${KIND_LABEL[e.kind]} · ${IMPACT_LABEL[e.impact]}`}
                      >
                        {e.title}
                      </div>
                    ))}
                    {on.length > 2 && (
                      <div className="px-1 text-[10px] text-textFaint">+{on.length - 2} more</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function fmtRange(e: CalendarEvent) {
  if (e.start === e.end) {
    return parseIso(e.start).toLocaleDateString([], { day: 'numeric', month: 'short' });
  }
  const a = parseIso(e.start);
  const b = parseIso(e.end);
  const sameMonth = a.getMonth() === b.getMonth();
  return `${a.toLocaleDateString([], { day: 'numeric', month: sameMonth ? undefined : 'short' })} – ${b.toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
}

function EventRow({
  event,
  canEdit,
  onSelect,
  onDelete,
}: {
  event: CalendarEvent;
  canEdit: boolean;
  onSelect?: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="border-b border-border pb-3 last:border-0 last:pb-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {onSelect ? (
              <button
                type="button"
                onClick={onSelect}
                className="text-left text-body font-medium text-text hover:text-primary"
              >
                {event.title}
              </button>
            ) : (
              <span className="text-body font-medium text-text">{event.title}</span>
            )}
            <span
              className={cx(
                'rounded px-1.5 py-0.5 text-[10px] font-medium uppercase',
                KIND_TONE[event.kind]
              )}
            >
              {KIND_LABEL[event.kind]}
            </span>
            {event.imported && (
              <span className="rounded bg-surfaceRaised px-1.5 py-0.5 text-[10px] text-textFaint">
                imported
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-caption text-textFaint">
            <span className="tabular">{fmtRange(event)}</span>
            <span className={IMPACT_TONE[event.impact]}>· {IMPACT_LABEL[event.impact]}</span>
          </div>
          {event.note && <p className="mt-1 text-caption text-textMuted">{event.note}</p>}
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={onDelete}
            className="shrink-0 rounded px-2 py-1 text-caption text-danger hover:bg-danger/10"
            aria-label={`Remove ${event.title}`}
          >
            Remove
          </button>
        )}
      </div>
    </li>
  );
}

function AddEventModal({
  initialDate,
  onClose,
  onAdd,
}: {
  initialDate: string;
  onClose: () => void;
  onAdd: (e: Omit<CalendarEvent, 'id'>[]) => void;
}) {
  const [title, setTitle] = useState('');
  const [start, setStart] = useState(initialDate);
  const [end, setEnd] = useState(initialDate);
  const [kind, setKind] = useState<EventKind>('event');
  const [impact, setImpact] = useState<ParkingImpact>('neutral');
  const [note, setNote] = useState('');

  const valid = title.trim().length > 0 && start && end && end >= start;

  return (
    <Modal
      title="Add calendar event"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!valid}
            onClick={() => {
              onAdd([{ title: title.trim(), start, end, kind, impact, note: note.trim() || undefined }]);
              deliver({ kind: 'success', title: 'Event added', body: title.trim() });
              onClose();
            }}
          >
            Add event
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Title">
          <input
            className={inputClass}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Final examinations"
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Start">
            <input
              className={inputClass}
              type="date"
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                if (end < e.target.value) setEnd(e.target.value);
              }}
            />
          </Field>
          <Field label="End" hint={end < start ? 'End must not be before start.' : undefined}>
            <input
              className={inputClass}
              type="date"
              value={end}
              min={start}
              onChange={(e) => setEnd(e.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Type">
            <select
              className={inputClass}
              value={kind}
              onChange={(e) => setKind(e.target.value as EventKind)}
            >
              {Object.entries(KIND_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Expected parking impact">
            <select
              className={inputClass}
              value={impact}
              onChange={(e) => setImpact(e.target.value as ParkingImpact)}
            >
              {Object.entries(IMPACT_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Note" hint="Optional — why it matters, in one line.">
          <input
            className={inputClass}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Residents stay on campus; lot fills by midday."
          />
        </Field>
      </div>
    </Modal>
  );
}

const SAMPLE_CSV = `title,start,end,kind,impact,note
"Orientation week","2026-09-01","2026-09-07","semester","fuller","New intake arrives; visitor bays fill early"
"Mid-semester break","2026-10-12","2026-10-18","break","empties","Most residents travel home"
"Final examinations","2026-11-16","2026-11-27","exam","fuller","Evening peak rises, morning trough disappears"
"Christmas Day","2026-12-25","2026-12-25","holiday","empties","Public holiday"`;

function ImportModal({
  onClose,
  onImport,
  existing,
}: {
  onClose: () => void;
  onImport: (e: Omit<CalendarEvent, 'id'>[]) => void;
  existing: CalendarEvent[];
}) {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const rows = useMemo(() => (text.trim() ? parseImport(text) : []), [text]);
  const validRows = rows.filter((r) => r.event);
  const badRows = rows.filter((r) => r.error);

  const duplicates = validRows.filter((r) =>
    existing.some((e) => e.title === r.event!.title && e.start === r.event!.start)
  );

  const willImport = allowDuplicates ? validRows : validRows.filter((r) => !duplicates.includes(r));

  function readCsvFile(file: File) {
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result;
      if (typeof content === 'string') {
        setText(content);
        setFileName(file.name);
      }
    };
    reader.readAsText(file);
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) readCsvFile(file);
    e.target.value = '';
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) readCsvFile(file);
  }

  function downloadTemplate() {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'campus-calendar-template.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Modal
      title="Import calendar (CSV)"
      onClose={onClose}
      width="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!willImport.length}
            onClick={() => {
              onImport(willImport.map((r) => r.event!));
              deliver({
                kind: 'success',
                title: `${willImport.length} event${willImport.length === 1 ? '' : 's'} imported`,
                body: badRows.length ? `${badRows.length} row(s) skipped.` : undefined,
              });
              onClose();
            }}
          >
            Import {willImport.length || ''}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {/* Upload CSV file area */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={cx(
            'flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-8 text-center transition-colors',
            dragging
              ? 'border-primary bg-primary/10'
              : 'border-border bg-surfaceRaised/60 hover:border-primary/60 hover:bg-surfaceRaised'
          )}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileChange}
            className="hidden"
          />
          <p className="text-body font-medium text-text">
            {fileName ? `Selected file: ${fileName}` : 'Click to upload a .csv file or drag and drop'}
          </p>
          <p className="mt-1 text-caption text-textFaint">
            Columns: title, start, end, kind, impact, note (dates yyyy-mm-dd)
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="subtle"
              onClick={() => fileInputRef.current?.click()}
            >
              {fileName ? 'Change file' : 'Choose .csv file'}
            </Button>
            {fileName && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setText('');
                  setFileName(null);
                }}
              >
                Remove file
              </Button>
            )}
          </div>

          <Button size="sm" variant="ghost" onClick={downloadTemplate}>
            Download template (.csv)
          </Button>
        </div>

        {text.trim() && (
          <div className="space-y-2 rounded-md border border-border bg-surfaceRaised p-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption">
              <span className="text-success">{validRows.length} valid</span>
              {badRows.length > 0 && <span className="text-danger">{badRows.length} invalid</span>}
              {duplicates.length > 0 && (
                <span className="text-warn">{duplicates.length} duplicate</span>
              )}
            </div>

            {badRows.length > 0 && (
              <ul className="space-y-1">
                {badRows.map((r) => (
                  <li key={r.line} className="text-caption text-danger">
                    Line {r.line}: {r.error}
                  </li>
                ))}
              </ul>
            )}

            {duplicates.length > 0 && (
              <div className="flex items-center justify-between gap-3 rounded border border-border px-2 py-1.5">
                <span className="text-caption text-textMuted">
                  Skip rows whose title and start date already exist
                </span>
                <Switch
                  size="sm"
                  on={!allowDuplicates}
                  onChange={(v) => setAllowDuplicates(!v)}
                  label="Skip duplicate rows"
                />
              </div>
            )}

            {validRows.length > 0 && (
              <ul className="max-h-36 space-y-1 overflow-y-auto pt-1">
                {validRows.slice(0, 12).map((r) => (
                  <li key={r.line} className="truncate text-caption text-textMuted">
                    {r.event!.title} · {r.event!.start} → {r.event!.end}
                  </li>
                ))}
                {validRows.length > 12 && (
                  <li className="text-caption text-textFaint">+{validRows.length - 12} more…</li>
                )}
              </ul>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}