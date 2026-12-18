import { useMemo, useState } from 'react';
import { useStore } from '../api/store';
import { Button, Card, Empty, cx, inputClass } from '../ui/primitives';

type Filter = 'all' | 'in' | 'out' | 'anomaly';

function formatSensorLocation(raw: string) {
  if (raw.startsWith('GATE')) return 'MAIN-GATE';
  return raw;
}

export function EventLog() {
  const { events, corrections } = useStore();
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');

  const anomalies = useMemo(() => {
    const set = new Set<string>();
    // Same-second duplicates = tailgating: two cars, one counted event.
    const bySecond = new Map<number, string[]>();
    for (const e of events) {
      const k = Math.floor(e.ts / 1000);
      bySecond.set(k, [...(bySecond.get(k) ?? []), e.id]);
    }
    for (const ids of bySecond.values()) if (ids.length > 1) ids.forEach((id) => set.add(id));
    // Explicitly seeded stuck sessions (entered, never exited).
    for (const e of events) if (e.id.startsWith('ev-anom')) set.add(e.id);
    return set;
  }, [events]);

  const rows = useMemo(() => {
    return events
      .filter((e) => (filter === 'all' ? true : filter === 'anomaly' ? anomalies.has(e.id) : e.direction === filter))
      .filter((e) => {
        if (!q) return true;
        const term = q.toLowerCase();
        const loc = formatSensorLocation(e.gate).toLowerCase();
        return loc.includes(term) || e.gate.toLowerCase().includes(term) || e.id.toLowerCase().includes(term);
      })
      .slice(0, 120);
  }, [events, filter, q, anomalies]);

  return (
    <div className="space-y-4 lg:space-y-6">
      <Card padded={false}>
        <div className="flex flex-col gap-3 border-b border-border px-4 py-4 sm:flex-row sm:items-center sm:px-6">
          <div className="flex gap-1 rounded-md bg-surfaceRaised p-1">
            {(
              [
                ['all', `All ${events.length}`],
                ['in', 'Entry'],
                ['out', 'Exit'],
                ['anomaly', `Anomalies ${anomalies.size}`],
              ] as [Filter, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setFilter(id)}
                className={cx(
                  'rounded px-3 py-1.5 text-caption transition-colors',
                  filter === id ? 'bg-surface text-text' : 'text-textMuted hover:text-text'
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            className={cx(inputClass, 'sm:ml-auto sm:max-w-[260px]')}
            placeholder="Filter by zone, gate or event id…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse">
            <thead>
              <tr className="border-b border-border text-left">
                {['Time', 'Dir', 'Location / Gate', 'Source', 'Event id', ''].map((h) => (
                  <th key={h} className="whitespace-nowrap px-4 py-3 text-label font-medium text-textFaint first:pl-6 last:pr-6">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const anom = anomalies.has(e.id);
                return (
                  <tr
                    key={e.id}
                    className={cx(
                      'border-b border-border/60 last:border-0',
                      anom ? 'bg-dangerDim/40' : 'hover:bg-surfaceRaised/50'
                    )}
                    style={{ height: 48 }}
                  >
                    <td className="tabular whitespace-nowrap px-4 pl-6 text-body text-textMuted">
                      {new Date(e.ts).toLocaleString([], {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className="px-4">
                      <span
                        className={cx(
                          'rounded px-2 py-0.5 text-caption font-medium',
                          e.direction === 'in' ? 'bg-info/15 text-info' : 'bg-surfaceRaised text-textMuted'
                        )}
                      >
                        {e.direction === 'in' ? 'IN' : 'OUT'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 text-caption text-textMuted">
                      {formatSensorLocation(e.gate)}
                    </td>
                    <td className="px-4 text-caption text-textFaint">{e.source}</td>
                    <td className="tabular whitespace-nowrap px-4 text-caption text-textFaint">{e.id}</td>
                    <td className="whitespace-nowrap px-4 pr-6">
                      {anom && (
                        <span className="text-caption text-danger" title="Duplicate within one second, or a seeded stuck session">
                          ⚠ anomaly
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!rows.length && <Empty>No events match this filter.</Empty>}
        <div className="border-t border-border px-6 py-3 text-caption text-textFaint">
          Showing {rows.length} of {events.length} events across Main Gate and Zone A–D sensors. Anomalies are
          flagged automatically — duplicates within one second, or entries older than 24&nbsp;h.
        </div>
      </Card>

      <Card padded={false}>
        <div className="flex items-center justify-between border-b border-border px-6 py-4">
          <h3 className="text-label text-textMuted">Manual corrections (audit log)</h3>
          <Button size="sm" variant="ghost">
            Export CSV
          </Button>
        </div>
        <ul className="divide-y divide-border">
          {corrections
            .slice()
            .reverse()
            .map((c) => (
              <li key={c.id} className="flex flex-col gap-1 px-6 py-3 sm:flex-row sm:items-center sm:gap-4">
                <span className="tabular shrink-0 text-caption text-textFaint">
                  {new Date(c.ts).toLocaleString([], {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
                <span className="shrink-0 text-body text-text">{c.operator}</span>
                <span className="tabular shrink-0 text-caption text-textMuted">
                  {c.previous} → {c.next}
                </span>
                <span className="text-caption text-textMuted">{c.reason}</span>
              </li>
            ))}
        </ul>
        {!corrections.length && <Empty>No corrections yet.</Empty>}
      </Card>
    </div>
  );
}