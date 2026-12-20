import { useMemo, useState } from 'react';
import type { OccupancyPoint } from '../api/mock';
import type { HeatCell } from '../api/mock';
import { cx } from './primitives';

const RAMP = ['#132B33', '#14524C', '#177E6D', '#2DD4BF', '#B79A2E', '#C4553F'];

export function rampColor(pct: number) {
  const i = Math.min(RAMP.length - 1, Math.max(0, Math.floor((pct / 100) * RAMP.length)));
  return RAMP[i];
}

/**
 * Occupancy curve for one day. Hover/tap a bucket for the exact number; on a
 * tablet the tap target is a full-width band, not a 2px point.
 */
export function OccupancyChart({
  points,
  height = 180,
  showPeak = true,
}: {
  points: OccupancyPoint[];
  height?: number;
  showPeak?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 800;
  const H = height;
  const padT = 12;
  const padB = 22;

  const { path, area, peakIdx, hoverPt } = useMemo(() => {
    if (!points.length) return { path: '', area: '', peakIdx: -1, hoverPt: null as OccupancyPoint | null };
    const n = points.length;
    const x = (i: number) => (i / Math.max(1, n - 1)) * W;
    const y = (p: OccupancyPoint) => padT + (1 - p.pct / 100) * (H - padT - padB);
    const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p).toFixed(1)}`).join(' ');
    const a = `${d} L${W},${H - padB} L0,${H - padB} Z`;
    let pi = 0;
    points.forEach((p, i) => {
      if (p.pct > points[pi].pct) pi = i;
    });
    return {
      path: d,
      area: a,
      peakIdx: pi,
      hoverPt: hover != null ? points[hover] : null,
    };
  }, [points, H, hover]);

  if (!points.length) return null;

  const peak = points[peakIdx];
  const hoverX = hover != null ? (hover / Math.max(1, points.length - 1)) * W : 0;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        style={{ height }}
        preserveAspectRatio="none"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const rel = (e.clientX - r.left) / r.width;
          setHover(Math.round(rel * (points.length - 1)));
        }}
        role="img"
        aria-label={`Occupancy curve, peak ${Math.round(peak.pct)} percent at ${new Date(peak.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`}
      >
        <defs>
          <linearGradient id="occFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2DD4BF" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#2DD4BF" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 25, 50, 75, 100].map((g) => {
          const yy = padT + (1 - g / 100) * (H - padT - padB);
          return (
            <line
              key={g}
              x1={0}
              x2={W}
              y1={yy}
              y2={yy}
              stroke="#27334D"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
        <path d={area} fill="url(#occFill)" />
        <path d={path} fill="none" stroke="#2DD4BF" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        {showPeak && (
          <line
            x1={(peakIdx / Math.max(1, points.length - 1)) * W}
            x2={(peakIdx / Math.max(1, points.length - 1)) * W}
            y1={padT}
            y2={H - padB}
            stroke="#FBBF24"
            strokeDasharray="4 4"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        )}
        {hover != null && (
          <line
            x1={hoverX}
            x2={hoverX}
            y1={padT}
            y2={H - padB}
            stroke="#E8EDF7"
            strokeWidth={1}
            opacity={0.4}
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>

      <div className="mt-1 flex justify-between text-caption text-textFaint">
        {['00', '06', '12', '18'].map((h) => (
          <span key={h}>{h}:00</span>
        ))}
      </div>

      {hoverPt && (
        <div className="pointer-events-none absolute -top-2 right-0 rounded-md border border-border bg-surfaceRaised px-3 py-2 text-caption shadow-2">
          <div className="tabular text-text">
            {new Date(hoverPt.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </div>
          <div className="tabular text-textMuted">
            {Math.round(hoverPt.pct)}% · {hoverPt.free} free
          </div>
        </div>
      )}
    </div>
  );
}

/** Day-of-week x hour heatmap. Tap a cell to see the exact mean. */
export function Heatmap({ cells }: { cells: HeatCell[] }) {
  const [sel, setSel] = useState<HeatCell | null>(null);
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return (
    <div>
      <div className="flex gap-2">
        <div className="flex w-8 shrink-0 flex-col justify-around pt-1 text-caption text-textFaint">
          {days.map((d) => (
            <span key={d} className="h-4 leading-4">
              {d}
            </span>
          ))}
        </div>
        <div className="grid flex-1 gap-[3px]" style={{ gridTemplateRows: 'repeat(7, 1fr)' }}>
          {days.map((_, dow) => (
            <div key={dow} className="grid gap-[3px]" style={{ gridTemplateColumns: 'repeat(24, 1fr)' }}>
              {Array.from({ length: 24 }, (_, hour) => {
                const cell = cells.find((c) => c.dow === dow && c.hour === hour);
                const pct = cell?.pct ?? 0;
                const active = sel?.dow === dow && sel?.hour === hour;
                return (
                  <button
                    key={hour}
                    onClick={() => cell && setSel(cell)}
                    className={cx(
                      'h-5 rounded-sm transition-transform duration-fast',
                      active && 'ring-2 ring-text'
                    )}
                    style={{ backgroundColor: rampColor(pct) }}
                    title={`${days[dow]} ${hour}:00 — ${Math.round(pct)}%`}
                    aria-label={`${days[dow]} ${hour}:00, ${Math.round(pct)} percent full`}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* hour axis: every 3rd hour is labelled so the row stays legible */}
      <div className="mt-1 flex gap-2">
        <div className="w-8 shrink-0" />
        <div className="grid flex-1" style={{ gridTemplateColumns: 'repeat(24, 1fr)' }}>
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h} className="text-center text-[10px] leading-4 text-textFaint">
              {h % 3 === 0 ? String(h).padStart(2, '0') : ''}
            </span>
          ))}
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between">
        <div className="flex items-center gap-1 text-caption text-textFaint">
          <span>Empty</span>
          {RAMP.map((c) => (
            <span key={c} className="h-3 w-5 rounded-sm" style={{ backgroundColor: c }} />
          ))}
          <span>Full</span>
        </div>
        {sel && (
          <span className="tabular text-caption text-textMuted">
            {days[sel.dow]} {String(sel.hour).padStart(2, '0')}:00 — {Math.round(sel.pct)}% mean
          </span>
        )}
      </div>
    </div>
  );
}

/** Horizontal bars for dwell-time buckets. */
export function DwellBars({
  buckets,
}: {
  buckets: { label: string; count: number }[];
}) {
  const max = Math.max(...buckets.map((b) => b.count), 1);
  return (
    <div className="space-y-3">
      {buckets.map((b) => (
        <div key={b.label} className="flex items-center gap-3">
          <span className="w-20 shrink-0 text-caption text-textMuted">{b.label}</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-surfaceRaised">
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: `${(b.count / max) * 100}%` }}
            />
          </div>
          <span className="tabular w-10 shrink-0 text-right text-caption text-textMuted">{b.count}</span>
        </div>
      ))}
    </div>
  );
}
