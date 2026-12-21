import { between, haversine, pointAtKm, totalKm } from './geo';
import { guessServices, cleanName } from './services';
import { noServices, type Profile, type RawWaypoint, type Stop } from './types';

let counter = 0;
export function newId(prefix = 's'): string {
  counter++;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Place waypoints on the route. A waypoint the route passes more than once
 * (a loop's start and finish, an out-and-back) gets one stop per pass.
 */
export function snapWaypoints(p: Profile, wps: RawWaypoint[], maxOffKm = 1.5) {
  const stops: Stop[] = [];
  const skipped: RawWaypoint[] = [];
  const passGapM = 3000; // separate passes must be this far apart along the route
  for (const w of wps) {
    // Flat-earth distance is accurate to well under 1% at these few-km ranges and much faster.
    const ky = 111195;
    const kx = ky * Math.cos((w.lat * Math.PI) / 180);
    const nearM = maxOffKm * 1000;
    const d = new Float64Array(p.lat.length);
    for (let i = 0; i < d.length; i++) {
      const dy = (p.lat[i] - w.lat) * ky;
      if (dy > nearM || dy < -nearM) {
        d[i] = Infinity;
        continue;
      }
      d[i] = Math.hypot(dy, (p.lon[i] - w.lon) * kx);
    }
    const passes: number[] = [];
    let i = 0;
    while (i < d.length) {
      if (d[i] > nearM) {
        i++;
        continue;
      }
      let best = i;
      while (i < d.length && d[i] <= nearM) {
        if (d[i] < d[best]) best = i;
        i++;
      }
      const prev = passes[passes.length - 1];
      if (prev != null && p.dist[best] - p.dist[prev] < passGapM) {
        if (d[best] < d[prev]) passes[passes.length - 1] = best;
      } else passes.push(best);
    }
    if (!passes.length) {
      skipped.push(w);
      continue;
    }
    for (const idx of passes) {
      stops.push({
        id: newId(),
        name: cleanName(w.name) || 'Waypoint',
        km: p.dist[idx] / 1000,
        lat: p.lat[idx],
        lon: p.lon[idx],
        services: guessServices(w.name, w.desc),
        notes: w.desc ?? '',
        offRouteKm: d[idx] > 100 ? Math.round(d[idx] / 100) / 10 : undefined,
      });
    }
  }
  return { stops: sortStops(stops), skipped };
}

export function sortStops(stops: Stop[]): Stop[] {
  return [...stops].sort((a, b) => a.km - b.km);
}

export function makeStopAtKm(p: Profile, km: number, name: string): Stop {
  const pt = pointAtKm(p, km);
  return { id: newId(), name, km, lat: pt.lat, lon: pt.lon, services: noServices(), notes: '' };
}

/** Make sure the list has a stop at the very start and very end. */
export function ensureEnds(p: Profile, stops: Stop[], startName = 'Start', endName = 'Finish'): Stop[] {
  const out = sortStops(stops);
  const end = totalKm(p);
  if (!out.length || out[0].km > 0.5) out.unshift(makeStopAtKm(p, 0, startName));
  else out[0] = { ...out[0], km: 0 };
  if (out[out.length - 1].km < end - 0.5) out.push(makeStopAtKm(p, end, endName));
  else out[out.length - 1] = { ...out[out.length - 1], km: end };
  return out;
}

export interface Segment {
  index: number;
  from: Stop;
  to: Stop;
  km: number;
  climb: number;
  descent: number;
  startKm: number;
  endKm: number;
  cumClimb: number;
  cumDescent: number;
  avgGradePct: number;
}

/** The "Segments" sheet: one row per stop-to-stop stretch. */
export function buildSegments(p: Profile, stops: Stop[]): Segment[] {
  const s = sortStops(stops);
  const out: Segment[] = [];
  let cc = 0;
  let cd = 0;
  for (let i = 1; i < s.length; i++) {
    const b = between(p, s[i - 1].km, s[i].km);
    cc += b.climb;
    cd += b.descent;
    out.push({
      index: i,
      from: s[i - 1],
      to: s[i],
      km: b.km,
      climb: b.climb,
      descent: b.descent,
      startKm: s[i - 1].km,
      endKm: s[i].km,
      cumClimb: cc,
      cumDescent: cd,
      avgGradePct: b.km > 0 ? ((b.climb - b.descent) / (b.km * 1000)) * 100 : 0,
    });
  }
  return out;
}

/**
 * Put a stop exactly on the route at its km, so map markers and exported
 * coordinates sit on the line. How far the real place is from the route is
 * kept in offRouteKm when it is more than 100 m.
 */
export function snapToRoute(p: Profile, s: Stop): Stop {
  const pt = pointAtKm(p, s.km);
  const off = haversine(s.lat, s.lon, pt.lat, pt.lon);
  const offRouteKm = off > 100 ? Math.max(s.offRouteKm ?? 0, Math.round(off / 100) / 10) : s.offRouteKm;
  return { ...s, lat: pt.lat, lon: pt.lon, offRouteKm };
}
