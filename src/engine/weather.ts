/**
 * Typical weather for each day of a trip, from the Open-Meteo historical archive:
 * the same calendar dates in the last few years, at each day's end point.
 */
export interface DayWeather {
  tmax: number;
  tmin: number;
  rainMm: number; // average daily rain
  rainyPct: number; // share of years with 1 mm or more that day
  years: number;
}

export interface TripWeather {
  utcOffsetH: number | null;
  byKey: Record<string, DayWeather>; // keyed by pointKey()
}

export interface WeatherPoint {
  date: string;
  lat: number;
  lon: number;
}

const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';

/** Same date and within about 1 km counts as the same place. */
export function pointKey(p: WeatherPoint): string {
  return `${p.date}@${p.lat.toFixed(2)},${p.lon.toFixed(2)}`;
}

function shiftYear(iso: string, years: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const day = m === 2 && d === 29 ? 28 : d;
  return `${y + years}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Which earlier years to sample: the most recent ones that are fully in the archive. */
export function sampleYears(points: WeatherPoint[], today = new Date(), count = 3): number[] {
  const last = points.map((p) => p.date).sort().at(-1)!;
  const cutoff = new Date(today.getTime() - 7 * 86400000).toISOString().slice(0, 10);
  const out: number[] = [];
  for (let back = 1; out.length < count && back < 12; back++) if (shiftYear(last, -back) <= cutoff) out.push(-back);
  return out;
}

export async function fetchTripWeather(points: WeatherPoint[], fetcher: typeof fetch = fetch): Promise<TripWeather> {
  if (!points.length) return { utcOffsetH: null, byKey: {} };
  const dates = points.map((p) => p.date).sort();
  const years = sampleYears(points);
  const lat = points.map((p) => p.lat.toFixed(3)).join(',');
  const lon = points.map((p) => p.lon.toFixed(3)).join(',');
  const acc = points.map(() => ({ tmax: 0, tmin: 0, rain: 0, rainy: 0, n: 0 }));
  let utcOffsetH: number | null = null;
  for (const y of years) {
    const url =
      `${ARCHIVE}?latitude=${lat}&longitude=${lon}&start_date=${shiftYear(dates[0], y)}&end_date=${shiftYear(dates.at(-1)!, y)}` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto`;
    const res = await fetcher(url);
    const text = await res.text();
    if (!res.ok) throw new Error(`weather lookup failed (${res.status}): ${text.slice(0, 120)}`);
    const json = JSON.parse(text);
    const list = Array.isArray(json) ? json : [json];
    points.forEach((p, i) => {
      const loc = list[i] ?? list[0];
      if (!loc?.daily) return;
      if (utcOffsetH == null && typeof loc.utc_offset_seconds === 'number') utcOffsetH = loc.utc_offset_seconds / 3600;
      const k = loc.daily.time.indexOf(shiftYear(p.date, y));
      if (k < 0) return;
      const tx = loc.daily.temperature_2m_max[k];
      const tn = loc.daily.temperature_2m_min[k];
      const pr = loc.daily.precipitation_sum[k];
      if (tx == null || tn == null) return;
      const a = acc[i];
      a.tmax += tx;
      a.tmin += tn;
      a.rain += pr ?? 0;
      a.rainy += (pr ?? 0) >= 1 ? 1 : 0;
      a.n++;
    });
  }
  const byKey: Record<string, DayWeather> = {};
  acc.forEach((a, i) => {
    if (a.n) byKey[pointKey(points[i])] = { tmax: a.tmax / a.n, tmin: a.tmin / a.n, rainMm: a.rain / a.n, rainyPct: a.rainy / a.n, years: a.n };
  });
  return { utcOffsetH, byKey };
}
