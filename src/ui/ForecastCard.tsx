import { useStore, statusFor } from '../api/store';
import { Card, SectionTitle, cx } from './primitives';

function hhmm(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function ago(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  return `${Math.round(mins / 60)} h ago`;
}

const BAR: Record<string, string> = {
  OPEN: 'bg-success',
  TIGHT: 'bg-warn',
  ALMOST_FULL: 'bg-danger',
  FULL: 'bg-danger',
  STALE: 'bg-textFaint',
};

/**
 * What the model server predicts. Reads ai_forecast (next hour) and
 * forecast_hourly (next 24 h), both written by model-server/ into Supabase.
 * Renders an explanatory empty state until the model server has run once.
 */
export function ForecastCard() {
  const { aiForecast, forecastHourly, capacity } = useStore();
  const upcoming = forecastHourly.filter((h) => h.ts >= Date.now() - 60 * 60 * 1000).slice(0, 24);

  if (!aiForecast && upcoming.length === 0) {
    return (
      <Card>
        <SectionTitle>Forecast</SectionTitle>
        <p className="text-caption text-textMuted">
          No forecast yet. Start the model server (see SETUP.md) and it will write the next-hour
          and 24-hour predictions here.
        </p>
      </Card>
    );
  }

  const stale = aiForecast ? Date.now() - new Date(aiForecast.updatedAt).getTime() > 30 * 60 * 1000 : true;

  return (
    <Card>
      <SectionTitle
        right={
          aiForecast && (
            <span className={cx('text-caption', stale ? 'text-warn' : 'text-textFaint')}>
              {aiForecast.modelName || 'model'} · updated {ago(aiForecast.updatedAt)}
            </span>
          )
        }
      >
        Forecast
      </SectionTitle>

      {aiForecast && (
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="text-label text-textMuted">Free in {aiForecast.horizonMinutes} min</p>
            <p className="mt-1 tabular text-h1 text-text">~{aiForecast.predictedFreeBays}</p>
            <p className="mt-1 text-caption text-textMuted">{aiForecast.dayContext}</p>
          </div>
          <div>
            <p className="text-label text-textMuted">Typical error</p>
            <p className="mt-1 tabular text-h1 text-text">±{Math.round(aiForecast.mae)}</p>
            <p className="mt-1 text-caption text-textMuted">bays (test-set MAE, scaled to this lot)</p>
          </div>
          <div>
            <p className="text-label text-textMuted">Model score</p>
            <p className="mt-1 tabular text-h1 text-text">{Math.round(aiForecast.modelAccuracy * 100)}%</p>
            <p className="mt-1 text-caption text-textMuted">R² on held-out data</p>
          </div>
        </div>
      )}

      {upcoming.length > 0 && (
        <div className="mt-6">
          <p className="mb-2 text-label text-textMuted">Predicted occupancy, next {upcoming.length} h</p>
          <div className="flex h-28 items-end gap-[3px]" role="img" aria-label="Predicted occupancy by hour">
            {upcoming.map((h) => {
              const status = statusFor(h.free, capacity, 0);
              return (
                <div
                  key={h.ts}
                  className="flex min-w-0 flex-1 flex-col items-center justify-end"
                  title={`${hhmm(h.ts)} · ~${h.free} free (${Math.round(h.rate * 100)}% full)`}
                >
                  <div
                    className={cx('w-full rounded-sm', BAR[status])}
                    style={{ height: `${Math.max(2, Math.min(100, h.rate * 100))}%` }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-1 flex justify-between text-caption tabular text-textFaint">
            <span>{hhmm(upcoming[0].ts)}</span>
            <span>{hhmm(upcoming[upcoming.length - 1].ts)}</span>
          </div>
        </div>
      )}
    </Card>
  );
}
