import type { Profile } from './types';

/** Surface class per profile point: 0 unknown, 1 paved, 2 unpaved. */
export type SurfaceClass = 0 | 1 | 2;

const PAVED = /^(asphalt|paved|concrete|concrete:plates|concrete:lanes|paving_stones|sett|cobblestone|metal|wood|chipseal)$/;
const UNPAVED = /^(unpaved|gravel|fine_gravel|compacted|dirt|earth|ground|grass|sand|mud|pebblestone|rock|woodchips|grass_paver)$/;

export function classifyWay(tags: Record<string, string>): SurfaceClass {
  const s = tags.surface;
  if (s && PAVED.test(s)) return 1;
  if (s && UNPAVED.test(s)) return 2;
  const h = tags.highway ?? '';
  if (/^(track|path|bridleway)$/.test(h)) return 2;
  if (tags.tracktype && /^grade[2-5]$/.test(tags.tracktype)) return 2;
  if (/^(motorway|trunk|primary|secondary|tertiary)(_link)?$/.test(h) || /^(residential|living_street)$/.test(h)) return 1;
  return 0;
}

export interface WayGeom {
  cls: SurfaceClass;
  pts: { lat: number; lon: number }[];
}

/**
 * Give each profile point between two positions the surface of the nearest
 * OSM way within `maxM` metres. Known surfaces win over unknown ones nearby.
 */
export function matchSurface(p: Profile, ways: WayGeom[], fromKm: number, toKm: number, prev?: number[], maxM = 30): number[] {
  const out = prev && prev.length === p.dist.length ? [...prev] : new Array(p.dist.length).fill(0);
  if (!ways.length) return out;
  const CELL = 0.001; // ~110 m
  const grid = new Map<string, { a: { lat: number; lon: number }; b: { lat: number; lon: number }; cls: SurfaceClass }[]>();
  for (const w of ways) {
    for (let i = 1; i < w.pts.length; i++) {
      const a = w.pts[i - 1];
      const b = w.pts[i];
      const seg = { a, b, cls: w.cls };
      const x0 = Math.floor(Math.min(a.lon, b.lon) / CELL);
      const x1 = Math.floor(Math.max(a.lon, b.lon) / CELL);
      const y0 = Math.floor(Math.min(a.lat, b.lat) / CELL);
      const y1 = Math.floor(Math.max(a.lat, b.lat) / CELL);
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const k = `${x},${y}`;
          const arr = grid.get(k);
          if (arr) arr.push(seg);
          else grid.set(k, [seg]);
        }
    }
  }
  const i0 = Math.max(0, Math.floor((fromKm * 1000) / p.step));
  const i1 = Math.min(p.dist.length - 1, Math.ceil((toKm * 1000) / p.step));
  for (let i = i0; i <= i1; i++) {
    const lat = p.lat[i];
    const lon = p.lon[i];
    const ky = 111195;
    const kx = ky * Math.cos((lat * Math.PI) / 180);
    const cx = Math.floor(lon / CELL);
    const cy = Math.floor(lat / CELL);
    let bestKnown = Infinity;
    let bestKnownCls: SurfaceClass = 0;
    let bestAny = Infinity;
    for (let x = cx - 1; x <= cx + 1; x++)
      for (let y = cy - 1; y <= cy + 1; y++) {
        const segs = grid.get(`${x},${y}`);
        if (!segs) continue;
        for (const s of segs) {
          const ax = (s.a.lon - lon) * kx;
          const ay = (s.a.lat - lat) * ky;
          const bx = (s.b.lon - lon) * kx;
          const by = (s.b.lat - lat) * ky;
          const dx = bx - ax;
          const dy = by - ay;
          const len2 = dx * dx + dy * dy;
          const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
          const d = Math.hypot(ax + t * dx, ay + t * dy);
          if (d < bestAny) bestAny = d;
          if (s.cls && d < bestKnown) {
            bestKnown = d;
            bestKnownCls = s.cls;
          }
        }
      }
    if (bestKnown <= maxM) out[i] = bestKnownCls;
  }
  return out;
}

/** Share of known-surface distance that is paved / unpaved between two positions. */
export function surfaceShare(p: Profile, surface: number[] | undefined, fromKm: number, toKm: number) {
  if (!surface) return { paved: 0, unpaved: 0, known: 0 };
  const i0 = Math.max(0, Math.floor((fromKm * 1000) / p.step));
  const i1 = Math.min(p.dist.length - 1, Math.ceil((toKm * 1000) / p.step));
  let paved = 0;
  let unpaved = 0;
  for (let i = i0; i < i1; i++) {
    if (surface[i] === 1) paved++;
    else if (surface[i] === 2) unpaved++;
  }
  const n = Math.max(1, i1 - i0);
  return { paved: paved / n, unpaved: unpaved / n, known: (paved + unpaved) / n };
}
