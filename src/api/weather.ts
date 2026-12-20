/**
 * Weather forecast — a demand input, not decoration.
 *
 * Only a few weather variables plausibly change hostel parking: heavy rain makes
 * people drive instead of walk, and an evening downpour shifts arrival times
 * earlier. So the model exposes a *rain factor* rather than a full weather panel,
 * which is the only part the forecast actually consumes.
 *
 * In the prototype the series is generated; a real build calls a forecast API
 * (Open-Meteo, MET Malaysia) and stores the response alongside the event log so
 * predictions can be re-scored later against what was actually forecast at the
 * time. Storing *forecast-at-time-of-prediction* rather than observed weather is
 * the detail people usually get wrong — you cannot audit a forecast without it.
 */

export type Condition = 'clear' | 'cloudy' | 'rain' | 'storm';

export interface WeatherHour {
  ts: number;
  tempC: number;
  /** mm of rain expected in the hour */
  rainMm: number;
  /** 0–100 */
  rainChance: number;
  condition: Condition;
}

export const CONDITION_LABEL: Record<Condition, string> = {
  clear: 'Clear',
  cloudy: 'Cloudy',
  rain: 'Rain',
  storm: 'Thunderstorm',
};

/*
 * Symbols stay in the plain-BMP range and avoid emoji presentation, which
 * otherwise renders as tofu (or a colour emoji that breaks the dark palette) in
 * some system fonts.
 */
export const CONDITION_ICON: Record<Condition, string> = {
  clear: '○',
  cloudy: '◍',
  rain: '☂',
  storm: '☔',
};

export const CONDITION_TONE: Record<Condition, string> = {
  clear: 'text-warn',
  cloudy: 'text-textMuted',
  rain: 'text-info',
  storm: 'text-danger',
};

/** How much extra demand rain is expected to add, as a multiplier on arrivals. */
export function rainFactor(hour: WeatherHour): number {
  if (hour.condition === 'storm') return 1.35;
  if (hour.condition === 'rain') return hour.rainMm > 4 ? 1.25 : 1.12;
  return 1;
}

/**
 * A plausible 48-hour forecast starting at the current hour.
 * Deterministic per run so screenshots are stable.
 */
export function forecast(now = new Date()): WeatherHour[] {
  const start = new Date(now);
  start.setMinutes(0, 0, 0);
  const base = start.getTime();

  // A tropical pattern: warm days, afternoon convection, evening showers.
  const out: WeatherHour[] = [];
  let seed = 20261104;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  for (let i = 0; i < 48; i++) {
    const ts = base + i * 3600_000;
    const d = new Date(ts);
    const h = d.getHours();

    // Diurnal temperature: minimum ~05:00, maximum ~14:00.
    const tempC = Math.round(24 + 5 * Math.sin(((h - 9) / 24) * 2 * Math.PI) + rnd() * 1.5);

    // Afternoon/evening convective rain most likely 15:00–21:00.
    const stormy = h >= 15 && h <= 21;
    const roll = rnd();
    let condition: Condition = 'clear';
    if (stormy && roll > 0.72) condition = roll > 0.9 ? 'storm' : 'rain';
    else if (roll > 0.62) condition = 'cloudy';

    const rainMm =
      condition === 'storm'
        ? Math.round((6 + rnd() * 14) * 10) / 10
        : condition === 'rain'
          ? Math.round((0.5 + rnd() * 4) * 10) / 10
          : 0;
    const rainChance =
      condition === 'storm' ? 90 + Math.round(rnd() * 10)
      : condition === 'rain' ? 65 + Math.round(rnd() * 25)
      : condition === 'cloudy' ? 15 + Math.round(rnd() * 25)
      : Math.round(rnd() * 10);

    out.push({ ts, tempC, rainMm, rainChance, condition });
  }
  return out;
}

/** Rainy hours in the next 24h, for the one-line summary above the chart. */
export function rainyWindow(hours: WeatherHour[]): { label: string; peak: WeatherHour } | null {
  const ahead = hours.slice(0, 24);
  const wet = ahead.filter((h) => h.condition === 'rain' || h.condition === 'storm');
  if (!wet.length) return null;
  const peak = wet.reduce((a, b) => (b.rainMm > a.rainMm ? b : a), wet[0]);
  const first = wet[0];
  const last = wet[wet.length - 1];
  const fmt = (t: number) =>
    new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  return {
    label: first.ts === last.ts ? `${fmt(first.ts)}` : `${fmt(first.ts)} – ${fmt(last.ts)}`,
    peak,
  };
}
