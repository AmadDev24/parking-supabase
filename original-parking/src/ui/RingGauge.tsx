import { useEffect, useState } from 'react';
import type { LotStatus } from '../api/types';

/**
 * Colour bands, as specified:
 *   green  — more empty than half      (free > 50%)
 *   yellow — more than half unavailable (free <= 50%)
 *   red    — almost full / full        (free <= 15%, or 0)
 *   grey   — no signal, last value dimmed
 *
 * The arc length represents occupancy, not free space: a fuller ring reads as
 * a fuller lot, which matches the colour going green → yellow → red.
 */
export const RING_COLORS: Record<LotStatus, { stroke: string; text: string; glow: string }> = {
  OPEN: { stroke: '#34D399', text: 'text-success', glow: 'rgba(52,211,153,0.35)' },
  TIGHT: { stroke: '#FBBF24', text: 'text-warn', glow: 'rgba(251,191,36,0.35)' },
  ALMOST_FULL: { stroke: '#F87171', text: 'text-danger', glow: 'rgba(248,113,113,0.35)' },
  FULL: { stroke: '#F87171', text: 'text-danger', glow: 'rgba(248,113,113,0.45)' },
  STALE: { stroke: '#5B6883', text: 'text-textFaint', glow: 'rgba(91,104,131,0.2)' },
};

const STATUS_LABEL: Record<LotStatus, string> = {
  OPEN: 'AVAILABLE',
  TIGHT: 'MORE THAN HALF FULL',
  ALMOST_FULL: 'ALMOST FULL',
  FULL: 'FULL',
  STALE: 'NO SIGNAL',
};

/**
 * Ring gauge with the percentage in the middle.
 *
 * The arc is drawn as two round-capped segments — a coloured progress arc over
 * a muted track — which is exactly the mockup. Rotation starts at 12 o'clock.
 * A 3° gap is left at each end so round caps do not overlap at 0% and 100%.
 */
export function RingGauge({
  occupancy,
  capacity,
  status,
  size = 240,
  stroke = 18,
  label,
  sublabel,
  animate = true,
}: {
  occupancy: number;
  capacity: number;
  status: LotStatus;
  size?: number;
  stroke?: number;
  label?: string;
  sublabel?: string;
  animate?: boolean;
}) {
  const pct = capacity > 0 ? Math.min(100, Math.max(0, (occupancy / capacity) * 100)) : 0;
  const [shown, setShown] = useState(animate ? 0 : pct);

  // Ease the arc on mount and whenever the value moves, so a 1-car change is visible.
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(pct));
    return () => cancelAnimationFrame(id);
  }, [pct]);

  const color = RING_COLORS[status];
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;

  /*
   * Round caps extend the visible arc by stroke/2 at each end, i.e. by
   * `stroke` worth of circumference in total. Subtracting that keeps the
   * *visible* sweep equal to the true percentage — otherwise a 26% reading
   * looks like 28% and the gauge quietly overstates occupancy.
   */
  const arcLen = Math.max(0, (shown / 100) * c - stroke);
  const trackLen = Math.max(0, c - stroke);
  const startOffset = stroke / 2;
  const hasArc = arcLen > 0.5;

  return (
    <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={`${Math.round(pct)} percent occupied — ${STATUS_LABEL[status]}`}
        className="-rotate-90"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#1B2740"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${trackLen} ${c}`}
          strokeDashoffset={-startOffset}
        />
        {hasArc && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color.stroke}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${arcLen} ${c}`}
            strokeDashoffset={-startOffset}
            style={{
              transition: 'stroke-dasharray 700ms cubic-bezier(0.2,0,0,1), stroke 300ms linear',
              filter: `drop-shadow(0 0 10px ${color.glow})`,
            }}
          />
        )}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span
          className={`tabular font-bold leading-none tracking-[-0.03em] ${color.text}`}
          style={{ fontSize: size * 0.26 }}
        >
          {Math.round(pct)}
          <span style={{ fontSize: size * 0.11 }} className="ml-0.5 align-super text-textFaint">
            %
          </span>
        </span>
        <span className="mt-2 text-label text-textMuted">{label ?? 'OCCUPIED'}</span>
        <span className="mt-0.5 tabular text-caption text-textFaint">
          {sublabel ?? `${occupancy} of ${capacity} bays`}
        </span>
      </div>
    </div>
  );
}

/** Compact version for stat cards. */
export function MiniRing({
  occupancy,
  capacity,
  status,
  size = 72,
  stroke = 8,
}: {
  occupancy: number;
  capacity: number;
  status: LotStatus;
  size?: number;
  stroke?: number;
}) {
  const pct = capacity > 0 ? Math.min(100, Math.max(0, (occupancy / capacity) * 100)) : 0;
  const color = RING_COLORS[status];
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const arcLen = Math.max(0, (pct / 100) * c - stroke);
  return (
    <div className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#1B2740" strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${Math.max(0, c - stroke)} ${c}`} strokeDashoffset={-stroke / 2} />
        {arcLen > 0.5 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={color.stroke}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={`${arcLen} ${c}`}
            strokeDashoffset={-stroke / 2}
            style={{ transition: 'stroke-dasharray 700ms cubic-bezier(0.2,0,0,1)' }}
          />
        )}
      </svg>
      <span className={`tabular absolute text-caption font-semibold ${color.text}`}>{Math.round(pct)}%</span>
    </div>
  );
}
