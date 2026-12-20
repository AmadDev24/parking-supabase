import { useMemo, useState } from 'react';
import { cx } from './primitives';

export interface HistBucket {
  /** hour of day, 0-23 */
  hour: number;
  entries: number;
  exits: number;
}

/**
 * Entries vs exits per hour, as paired vertical bars on a shared baseline.
 *
 * Deliberately not a line chart: entries and exits are discrete counts, and the
 * question the operator asks is "how many arrived and left in this hour", which
 * bars answer directly. Side-by-side rather than stacked, so the two series are
 * never confused for a total.
 *
 * Blue = in, red = out, matching the direction colours used elsewhere.
 */
export function TrafficHistogram({
  buckets,
  height = 220,
  showNow = true,
  nowHour,
}: {
  buckets: HistBucket[];
  height?: number;
  showNow?: boolean;
  nowHour?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);

  /*
   * For today, only render up to the current hour. Showing 17 hours of empty
   * future would squash the real bars into a third of the width — the axis
   * should describe the day so far, not the whole clock.
   */
  const visible = useMemo(() => {
    if (nowHour == null) return buckets;
    const last = Math.max(nowHour, 2);
    return buckets.slice(0, last + 1);
  }, [buckets, nowHour]);

  const max = useMemo(
    () => Math.max(1, ...visible.map((b) => Math.max(b.entries, b.exits))),
    [visible]
  );
  const totals = useMemo(
    () =>
      buckets.reduce(
        (acc, b) => ({ entries: acc.entries + b.entries, exits: acc.exits + b.exits }),
        { entries: 0, exits: 0 }
      ),
    [buckets]
  );

  // A rounded axis maximum keeps the gridlines at readable numbers.
  const axisMax = useMemo(() => {
    const step = max <= 5 ? 1 : max <= 12 ? 2 : max <= 30 ? 5 : 10;
    return Math.ceil(max / step) * step;
  }, [max]);

  const ticks = useMemo(() => {
    const out: number[] = [];
    const step = axisMax <= 5 ? 1 : axisMax <= 12 ? 3 : axisMax <= 30 ? 5 : 10;
    for (let v = 0; v <= axisMax; v += step) out.push(v);
    return out;
  }, [axisMax]);

  const hovered = hover != null ? buckets[hover] : null;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-1">
        <span className="flex items-center gap-2 text-caption text-textMuted">
          <span className="h-2.5 w-2.5 rounded-sm bg-info" />
          Entries <span className="tabular text-text">{totals.entries}</span>
        </span>
        <span className="flex items-center gap-2 text-caption text-textMuted">
          <span className="h-2.5 w-2.5 rounded-sm bg-danger" />
          Exits <span className="tabular text-text">{totals.exits}</span>
        </span>
        {hovered && (
          <span className="tabular ml-auto rounded border border-border bg-surfaceRaised px-2 py-0.5 text-caption text-textMuted">
            {String(hovered.hour).padStart(2, '0')}:00 —{' '}
            <span className="text-info">{hovered.entries} in</span> ·{' '}
            <span className="text-danger">{hovered.exits} out</span>
          </span>
        )}
      </div>

      <div className="flex gap-2">
        {/* Y axis */}
        <div
          className="flex w-6 shrink-0 flex-col justify-between text-right"
          style={{ height }}
          aria-hidden
        >
          {ticks
            .slice()
            .reverse()
            .map((t) => (
              <span key={t} className="tabular text-[10px] leading-none text-textFaint">
                {t}
              </span>
            ))}
        </div>

        <div className="relative min-w-0 flex-1">
          {/* Gridlines */}
          <div className="absolute inset-0 flex flex-col justify-between" aria-hidden>
            {ticks
              .slice()
              .reverse()
              .map((t) => (
                <div key={t} className="h-px w-full bg-border" />
              ))}
          </div>

          {/* Bars */}
          <div
            className="relative flex items-end justify-between gap-[2px]"
            style={{ height }}
            onMouseLeave={() => setHover(null)}
            role="img"
            aria-label={`Entries and exits per hour. ${totals.entries} entries, ${totals.exits} exits.`}
          >
            {visible.map((b, i) => {
              const isNow = showNow && nowHour === b.hour;
              const dim = hover != null && hover !== i;
              return (
                <div
                  key={b.hour}
                  className="group relative flex h-full flex-1 items-end justify-center gap-[2px]"
                  onMouseEnter={() => setHover(i)}
                >
                  {isNow && (
                    <span className="absolute -top-0.5 left-1/2 h-full w-px -translate-x-1/2 bg-textFaint/40" />
                  )}
                  <div
                    className={cx(
                      'w-full max-w-[10px] rounded-t-sm bg-info transition-opacity duration-fast',
                      dim ? 'opacity-40' : 'opacity-100',
                      b.entries === 0 && 'opacity-0'
                    )}
                    style={{ height: `${(b.entries / axisMax) * 100}%` }}
                    title={`${b.hour}:00 — ${b.entries} entries`}
                  />
                  <div
                    className={cx(
                      'w-full max-w-[10px] rounded-t-sm bg-danger transition-opacity duration-fast',
                      dim ? 'opacity-40' : 'opacity-100',
                      b.exits === 0 && 'opacity-0'
                    )}
                    style={{ height: `${(b.exits / axisMax) * 100}%` }}
                    title={`${b.hour}:00 — ${b.exits} exits`}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* X axis: label every 3rd hour so it stays legible */}
      <div className="mt-1 flex gap-2">
        <div className="w-6 shrink-0" />
        <div className="flex flex-1 justify-between">
          {visible.map((b) => (
            <span
              key={b.hour}
              className={cx(
                'flex-1 text-center text-[10px] leading-4',
                nowHour === b.hour ? 'font-semibold text-textMuted' : 'text-textFaint'
              )}
            >
              {b.hour % 3 === 0 ? String(b.hour).padStart(2, '0') : ''}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
