import { haversine } from './geo';
import type { PlanSettings, RawPoint, SpeedModel } from './types';

/**
 * Fitted on the 1 km bins in "Combined TCX data for model building.csv"
 * (Le Tigre and Tree to Sea rides, 1,341 bins, R² 0.65):
 *   seconds per bin = 127.9·km + 3.44·climb_m − 0.56·descent_m
 * So on these rides 100 m of climbing cost about as much time as 2.7 flat km.
 */
export const DEFAULT_MODEL: SpeedModel = {
  secPerKm: 127.93,
  secPerClimbM: 3.437,
  secPerDescM: -0.556,
  source: 'Your past rides (Le Tigre + Tree to Sea)',
  samples: 1341,
  r2: 0.65,
};

export interface Bin {
  km: number;
  climb: number;
  descent: number; // positive metres
  sec: number;
}

/** Flat-km equivalent of a stretch, using the climbing ability multiplier. */
export function effortKm(km: number, climb: number, descent: number, model: SpeedModel, ability: number): number {
  const climbKm = (climb * model.secPerClimbM * ability) / model.secPerKm;
  const descKm = (descent * model.secPerDescM) / model.secPerKm;
  return Math.max(km * 0.5, km + climbKm + descKm);
}

/** How many vertical metres equal one flat km for this rider. */
export function metresPerFlatKm(model: SpeedModel, ability: number): number {
  return model.secPerKm / (model.secPerClimbM * ability);
}

/** Moving time in seconds, scaled to the rider's flat speed. */
export function rideSeconds(effort: number, settings: PlanSettings): number {
  return (effort / settings.flatSpeedKmh) * 3600;
}

export function defaultFlatSpeed(model: SpeedModel): number {
  return Math.round((3600 / model.secPerKm) * 10) / 10;
}

/** Least-squares fit (no intercept) of seconds on km, climb and descent. */
export function fitModel(bins: Bin[], source: string): SpeedModel {
  const good = bins.filter((b) => b.km > 0.5 && b.sec > 0 && b.km / (b.sec / 3600) > 4 && b.km / (b.sec / 3600) < 70);
  if (good.length < 20) throw new Error(`Only ${good.length} usable 1 km stretches found; need at least 20.`);
  const X = good.map((b) => [b.km, b.climb, b.descent]);
  const y = good.map((b) => b.sec);
  const A = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const v = [0, 0, 0];
  for (let r = 0; r < X.length; r++) {
    for (let i = 0; i < 3; i++) {
      v[i] += X[r][i] * y[r];
      for (let j = 0; j < 3; j++) A[i][j] += X[r][i] * X[r][j];
    }
  }
  const c = solve3(A, v);
  const mean = y.reduce((a, b) => a + b, 0) / y.length;
  let ssr = 0;
  let sst = 0;
  for (let r = 0; r < X.length; r++) {
    const pred = c[0] * X[r][0] + c[1] * X[r][1] + c[2] * X[r][2];
    ssr += (y[r] - pred) ** 2;
    sst += (y[r] - mean) ** 2;
  }
  if (!(c[0] > 0) || !(c[1] > 0)) throw new Error('The rides did not give a sensible fit (climbing did not slow you down).');
  return {
    secPerKm: c[0],
    secPerClimbM: c[1],
    secPerDescM: Math.min(0, c[2]),
    source,
    samples: good.length,
    r2: 1 - ssr / sst,
  };
}

function solve3(A: number[][], b: number[]): number[] {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < 3; i++) {
    let p = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r;
    [M[i], M[p]] = [M[p], M[i]];
    for (let r = 0; r < 3; r++) {
      if (r === i) continue;
      const f = M[r][i] / M[i][i];
      for (let k = i; k < 4; k++) M[r][k] -= f * M[i][k];
    }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}

/** Cut a timed ride (GPX or TCX activity) into 1 km bins, like Speed & Time.R. */
export function binsFromActivity(points: RawPoint[]): Bin[] {
  const pts = points.filter((p) => p.time != null && !Number.isNaN(p.time));
  if (pts.length < 10) return [];
  const bins: Bin[] = [];
  let dist = 0;
  let binStart = 0;
  let binTime = pts[0].time!;
  let climb = 0;
  let desc = 0;
  let lastDev = pts[0].dist ?? null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    let step: number;
    if (b.dist != null && lastDev != null) step = b.dist - lastDev;
    else step = haversine(a.lat, a.lon, b.lat, b.lon);
    lastDev = b.dist ?? null;
    // Ignore long pauses so bins measure moving time.
    const dt = b.time! - a.time!;
    if (dt > 60000 && step < 30) binTime += dt;
    dist += Math.max(0, step);
    if (a.ele != null && b.ele != null) {
      const de = b.ele - a.ele;
      if (de > 0) climb += de;
      else desc -= de;
    }
    if (dist - binStart >= 1000) {
      bins.push({ km: (dist - binStart) / 1000, climb, descent: desc, sec: (b.time! - binTime) / 1000 });
      binStart = dist;
      binTime = b.time!;
      climb = 0;
      desc = 0;
    }
  }
  return bins;
}

/** Bins from the "Combined TCX data for model building.csv" layout. */
export function binsFromCsv(rows: Record<string, string>[]): Bin[] {
  return rows
    .map((r) => ({
      km: Number(r.seg_dist_m) / 1000,
      climb: Number(r.seg_climb_m),
      descent: Math.abs(Number(r.seg_descent_m)),
      sec: Number(r.seg_time_s),
    }))
    .filter((b) => [b.km, b.climb, b.descent, b.sec].every((v) => Number.isFinite(v)));
}
