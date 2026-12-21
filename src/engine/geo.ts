import type { Profile, RawPoint } from './types';

const R = 6371008.8;
const rad = Math.PI / 180;

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Fill missing elevations from neighbours so climb maths never sees null. */
function fillElevation(points: RawPoint[]): number[] {
  const ele = points.map((p) => (p.ele == null || Number.isNaN(p.ele) ? NaN : p.ele));
  let last = ele.find((e) => !Number.isNaN(e)) ?? 0;
  for (let i = 0; i < ele.length; i++) {
    if (Number.isNaN(ele[i])) ele[i] = last;
    else last = ele[i];
  }
  return ele;
}

/**
 * Resample a track to evenly spaced points (default 50 m, like Bikepacking.R),
 * then accumulate climb and descent on the resampled elevations.
 */
export function buildProfile(points: RawPoint[], step = 50): Profile {
  if (points.length < 2) throw new Error('The route needs at least two track points.');
  const ele = fillElevation(points);
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + haversine(points[i - 1].lat, points[i - 1].lon, points[i].lat, points[i].lon));
  }
  const total = cum[cum.length - 1];
  if (total < step) throw new Error('The route is too short.');

  const p: Profile = { step, dist: [], lat: [], lon: [], ele: [], climb: [], descent: [] };
  let j = 0;
  const n = Math.floor(total / step);
  const targets: number[] = [];
  for (let k = 0; k <= n; k++) targets.push(k * step);
  if (total - n * step > 1) targets.push(total);

  for (const t of targets) {
    while (j < cum.length - 2 && cum[j + 1] < t) j++;
    const seg = cum[j + 1] - cum[j];
    const f = seg > 0 ? Math.min(1, Math.max(0, (t - cum[j]) / seg)) : 0;
    p.dist.push(round(t, 1));
    p.lat.push(round(points[j].lat + f * (points[j + 1].lat - points[j].lat), 6));
    p.lon.push(round(points[j].lon + f * (points[j + 1].lon - points[j].lon), 6));
    p.ele.push(round(ele[j] + f * (ele[j + 1] - ele[j]), 1));
  }
  // Light 150 m moving average before summing climb: raw GPX elevations
  // overcount climbing by 20-40% against the RideWithGPS numbers in the
  // trip spreadsheets; this brings El Double Stack within a few percent.
  const sm = p.ele.map((_, i) => {
    const a = p.ele[Math.max(0, i - 1)];
    const b = p.ele[Math.min(p.ele.length - 1, i + 1)];
    return (a + p.ele[i] + b) / 3;
  });
  let c = 0;
  let d = 0;
  p.climb.push(0);
  p.descent.push(0);
  for (let i = 1; i < sm.length; i++) {
    const de = sm[i] - sm[i - 1];
    if (de > 0) c += de;
    else d -= de;
    p.climb.push(round(c, 1));
    p.descent.push(round(d, 1));
  }
  return p;
}

function round(v: number, dp: number): number {
  const m = 10 ** dp;
  return Math.round(v * m) / m;
}

/** Index of the profile point at or just before a distance in km. */
export function indexAtKm(p: Profile, km: number): number {
  const m = km * 1000;
  let lo = 0;
  let hi = p.dist.length - 1;
  if (m <= 0) return 0;
  if (m >= p.dist[hi]) return hi;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p.dist[mid] <= m) lo = mid;
    else hi = mid;
  }
  return lo;
}

function interp(p: Profile, arr: number[], km: number): number {
  const i = indexAtKm(p, km);
  if (i >= p.dist.length - 1) return arr[arr.length - 1];
  const seg = p.dist[i + 1] - p.dist[i];
  const f = seg > 0 ? (km * 1000 - p.dist[i]) / seg : 0;
  return arr[i] + Math.max(0, Math.min(1, f)) * (arr[i + 1] - arr[i]);
}

export function totalKm(p: Profile): number {
  return p.dist[p.dist.length - 1] / 1000;
}

export function pointAtKm(p: Profile, km: number) {
  return { lat: interp(p, p.lat, km), lon: interp(p, p.lon, km), ele: interp(p, p.ele, km) };
}

/** Distance, climb and descent between two positions along the route. */
export function between(p: Profile, fromKm: number, toKm: number) {
  return {
    km: toKm - fromKm,
    climb: interp(p, p.climb, toKm) - interp(p, p.climb, fromKm),
    descent: interp(p, p.descent, toKm) - interp(p, p.descent, fromKm),
  };
}

/** Track points between two positions, for per-day GPX and maps. */
export function sliceProfile(p: Profile, fromKm: number, toKm: number) {
  const a = indexAtKm(p, fromKm);
  const b = Math.min(p.dist.length - 1, indexAtKm(p, toKm) + 1);
  const out: { lat: number; lon: number; ele: number }[] = [];
  for (let i = a; i <= b; i++) out.push({ lat: p.lat[i], lon: p.lon[i], ele: p.ele[i] });
  return out;
}
