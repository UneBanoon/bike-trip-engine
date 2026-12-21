import { between, pointAtKm, totalKm } from './geo';
import { effortKm, rideSeconds } from './model';
import { surfaceShare } from './surface';
import { SERVICE_KEYS, noServices, type DayOverride, type PlanSettings, type Profile, type Services, type SpeedModel, type Stop } from './types';

interface Candidate {
  km: number;
  stop?: Stop;
  effort: number; // cumulative effort km from the start
}

export interface PlannedDay {
  index: number; // riding day number, from 1
  date: string;
  startKm: number;
  endKm: number;
  startName: string;
  endName: string;
  endStop?: Stop;
  km: number;
  climb: number;
  descent: number;
  effort: number;
  targetKm: number;
  rideSec: number;
  daySec: number;
  tripKm: number;
  tripClimb: number;
  endServices: Services;
  enRoute: Services;
  longestGapKm: number; // longest stretch with no water or grocery stop
  pavedPct: number | null; // share of known surface that is paved
  unpavedPct: number | null;
  surfaceKnownPct: number;
  locked: boolean;
  sleepOk: boolean; // ends at a stop with somewhere to stay (or the finish)
  restAfter: boolean;
  lodging: string;
  notes: string;
}

export interface Plan {
  days: PlannedDay[];
  totalKm: number;
  totalClimb: number;
  totalEffort: number;
  dayCount: number;
}

/** Total effort km of a route for a given climbing ability. */
export function routeEffort(p: Profile, model: SpeedModel, ability: number, surface?: number[], gravelPct = 0): number {
  const c = cumulativeEffort(p, model, ability, surface, gravelPct);
  return c[c.length - 1];
}

function cumulativeEffort(p: Profile, model: SpeedModel, ability: number, surface?: number[], gravelPct = 0) {
  // Effort at every profile point, so any position can be looked up quickly.
  const out: number[] = [0];
  for (let i = 1; i < p.dist.length; i++) {
    const km = (p.dist[i] - p.dist[i - 1]) / 1000;
    const c = p.climb[i] - p.climb[i - 1];
    const d = p.descent[i] - p.descent[i - 1];
    const rough = surface && surface[i - 1] === 2 ? km * (gravelPct / 100) : 0;
    out.push(out[i - 1] + effortKm(km, c, d, model, ability) + rough);
  }
  return out;
}

function effortAt(p: Profile, cum: number[], km: number): number {
  const m = km * 1000;
  let lo = 0;
  let hi = p.dist.length - 1;
  if (m >= p.dist[hi]) return cum[hi];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (p.dist[mid] <= m) lo = mid;
    else hi = mid;
  }
  const f = (m - p.dist[lo]) / (p.dist[hi] - p.dist[lo] || 1);
  return cum[lo] + f * (cum[hi] - cum[lo]);
}

function stopLabel(km: number, stop?: Stop) {
  return stop ? stop.name : `km ${km.toFixed(1)}`;
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// A day ending mid-route or at a stop with nowhere to sleep is only used when
// there is no other way to split the route (a day ~2.5x the target costs the same).
const PENALTY_NO_STOP = 6;
const PENALTY_NO_SLEEP = 3;

export function canSleep(stop: Stop | undefined, endAt: PlanSettings['endAt']): boolean {
  if (!stop) return false;
  return !endAt.length || endAt.some((k) => stop.services[k]);
}

/** How unattractive it is to finish a day at this candidate. */
function endPenalty(c: Candidate, endAt: PlanSettings['endAt'], searched?: [number, number][]): number {
  if (c.stop && canSleep(c.stop, endAt)) return 0;
  // Where nobody has looked for lodging yet, a village may well have a bed:
  // only areas already searched count as definitely having nowhere to stay.
  const known = !searched || searched.some(([a, b]) => c.km >= a - 0.5 && c.km <= b + 0.5);
  if (!c.stop) return known ? PENALTY_NO_STOP : 2;
  return known ? PENALTY_NO_SLEEP : 0.3;
}

/**
 * Split the route into riding days. Every day aims at its target effort km
 * (real km plus climbing, scaled by climbing ability) and tries to end at a
 * stop with the services you asked for. Days you have pinned stay put.
 */
export function planTrip(
  p: Profile,
  stops: Stop[],
  settings: PlanSettings,
  overrides: DayOverride[],
  model: SpeedModel,
  surface?: number[],
  searched?: [number, number][],
): Plan {
  const total = totalKm(p);
  const cum = cumulativeEffort(p, model, settings.climbAbility, surface, settings.gravelPct ?? 15);
  const totalEffort = cum[cum.length - 1];

  const n =
    settings.dayCount && settings.dayCount > 0
      ? Math.round(settings.dayCount)
      : Math.max(1, Math.round(totalEffort / Math.max(10, settings.targetKm)));
  const targets = Array.from({ length: n }, (_, d) => overrides[d]?.targetKm ?? settings.targetKm);

  // Candidates: every stop, plus a marker every 2 km so days can end anywhere.
  const cands: Candidate[] = [];
  const sorted = [...stops].sort((a, b) => a.km - b.km);
  for (const s of sorted) cands.push({ km: s.km, stop: s, effort: 0 });
  for (let k = 2; k < total - 1; k += 2) {
    if (!sorted.some((s) => Math.abs(s.km - k) < 1)) cands.push({ km: k, effort: 0 });
  }
  for (let d = 0; d < n - 1; d++) {
    const lk = overrides[d]?.endKm;
    if (lk != null && !cands.some((c) => Math.abs(c.km - lk) < 0.05)) cands.push({ km: lk, effort: 0 });
  }
  if (!cands.some((c) => c.km < 0.05)) cands.push({ km: 0, effort: 0 });
  if (!cands.some((c) => c.km > total - 0.05)) cands.push({ km: total, effort: 0 });
  cands.sort((a, b) => a.km - b.km);
  for (const c of cands) c.effort = effortAt(p, cum, c.km);
  const K = cands.length;
  const startIdx = 0;
  const endIdx = K - 1;

  // Dynamic programme over days × end candidate.
  const INF = 1e18;
  const cost: number[][] = Array.from({ length: n + 1 }, () => new Array(K).fill(INF));
  const from: number[][] = Array.from({ length: n + 1 }, () => new Array(K).fill(-1));
  cost[0][startIdx] = 0;
  for (let d = 1; d <= n; d++) {
    const target = Math.max(1, targets[d - 1]);
    const lockKm = d < n ? overrides[d - 1]?.endKm : undefined;
    for (let j = 1; j < K; j++) {
      if (d === n && j !== endIdx) continue;
      if (d < n && j === endIdx) continue;
      if (lockKm != null && Math.abs(cands[j].km - lockKm) > 0.05) continue;
      const pen = d === n ? 0 : endPenalty(cands[j], settings.endAt, searched);
      for (let i = j - 1; i >= 0; i--) {
        if (cost[d - 1][i] >= INF) continue;
        const e = cands[j].effort - cands[i].effort;
        if (e > target * 3.5 && d !== n) break;
        const dev = (e - target) / target;
        const c = cost[d - 1][i] + dev * dev + pen;
        if (c < cost[d][j]) {
          cost[d][j] = c;
          from[d][j] = i;
        }
      }
    }
  }

  // Walk back the cheapest path.
  const ends: number[] = [];
  let j = endIdx;
  if (cost[n][endIdx] >= INF) {
    // Fallback (e.g. contradictory pins): even split by effort.
    for (let d = 1; d <= n; d++) {
      const goal = (totalEffort * d) / n;
      let best = 0;
      for (let k = 0; k < K; k++) if (Math.abs(cands[k].effort - goal) < Math.abs(cands[best].effort - goal)) best = k;
      ends.push(d === n ? endIdx : best);
    }
  } else {
    for (let d = n; d >= 1; d--) {
      ends.unshift(j);
      j = from[d][j];
    }
  }

  const days: PlannedDay[] = [];
  let prev = cands[startIdx];
  let tripKm = 0;
  let tripClimb = 0;
  let restOffset = 0;
  for (let d = 0; d < n; d++) {
    const end = cands[ends[d]];
    const b = between(p, prev.km, end.km);
    const e = end.effort - prev.effort;
    tripKm += b.km;
    tripClimb += b.climb;
    const ride = rideSeconds(e, settings);
    const inside = sorted.filter((s) => s.km > prev.km + 0.05 && s.km < end.km - 0.05);
    const enRoute = noServices();
    for (const s of inside) for (const k of SERVICE_KEYS) enRoute[k] ||= s.services[k];
    const supply = [prev.km, ...inside.filter((s) => s.services.water || s.services.grocery).map((s) => s.km), end.km];
    let gap = 0;
    for (let k = 1; k < supply.length; k++) gap = Math.max(gap, supply[k] - supply[k - 1]);
    const ov = overrides[d] ?? {};
    days.push({
      index: d + 1,
      date: addDays(settings.startDate, d + restOffset),
      startKm: prev.km,
      endKm: end.km,
      startName: stopLabel(prev.km, prev.stop),
      endName: stopLabel(end.km, end.stop),
      endStop: end.stop,
      km: b.km,
      climb: b.climb,
      descent: b.descent,
      effort: e,
      targetKm: targets[d],
      rideSec: ride,
      daySec: ride * (1 + settings.breakPct / 100),
      tripKm,
      tripClimb,
      endServices: end.stop ? end.stop.services : noServices(),
      enRoute,
      longestGapKm: gap,
      ...surfaceFields(p, surface, prev.km, end.km),
      locked: d < n - 1 && ov.endKm != null,
      sleepOk: d === n - 1 || canSleep(end.stop, settings.endAt),
      restAfter: !!ov.restAfter,
      lodging: ov.lodging ?? '',
      notes: ov.notes ?? '',
    });
    if (ov.restAfter) restOffset++;
    prev = end;
  }
  return { days, totalKm: total, totalClimb: p.climb[p.climb.length - 1], totalEffort, dayCount: n };
}

export function dayPoint(p: Profile, km: number) {
  return pointAtKm(p, km);
}

function surfaceFields(p: Profile, surface: number[] | undefined, a: number, b: number) {
  const sh = surfaceShare(p, surface, a, b);
  return {
    pavedPct: sh.known > 0.05 ? sh.paved / sh.known : null,
    unpavedPct: sh.known > 0.05 ? sh.unpaved / sh.known : null,
    surfaceKnownPct: sh.known,
  };
}
