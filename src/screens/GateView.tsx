import { useEffect, useState } from 'react';
import { useStore } from '../api/store';
import { StatusPill } from '../ui/primitives';
import { RingGauge } from '../ui/RingGauge';

/**
 * Kiosk screen for the guard booth: one glanceable state and nothing else.
 * Guard controls and the activity feed live on Live lot — this page exists to be
 * readable from a few metres away, and every extra control competes with that.
 *
 * No sensor-freshness line and no colour legend: at kiosk distance they read as
 * clutter, and the ring's colour is self-evident once you have seen it twice.
 */
export function GateView() {
  const { snapshot, lotName, aiForecast } = useStore();
  const [clock, setClock] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="flex min-h-[calc(100vh-13rem)] flex-col items-center justify-center gap-7 py-6">
      <div className="text-center">
        <p className="text-caption text-textMuted">{lotName}</p>
        <time
          className="tabular mt-2 block text-[40px] font-semibold leading-none tracking-[-0.02em] text-text"
          dateTime={clock.toISOString()}
        >
          {clock.toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          })}
        </time>
        <p className="mt-2 text-caption text-textFaint">
          {clock.toLocaleDateString([], {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          })}
        </p>
      </div>

      <RingGauge
        occupancy={snapshot.occupancy}
        capacity={snapshot.capacity}
        status={snapshot.status}
        size={320}
        stroke={26}
      />

      <div className="flex flex-col items-center gap-3">
        <p className="tabular text-h2 font-semibold text-text">
          {snapshot.status === 'FULL' ? 'No bays free' : `${snapshot.free} bays free`}
        </p>
        <StatusPill status={snapshot.status} size="lg" />
        {aiForecast && (
          <p className="tabular text-caption text-textMuted">
            Forecast: ~{aiForecast.predictedFreeBays} bays free in {aiForecast.horizonMinutes} min
          </p>
        )}
      </div>
    </div>
  );
}
