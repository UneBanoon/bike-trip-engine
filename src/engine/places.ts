import { totalKm } from './geo';
import { newId, snapToRoute, snapWaypoints, sortStops } from './stops';
import { SERVICE_KEYS, noServices, type Profile, type Services, type Stop } from './types';

/**
 * Finds towns, places to stay, campsites and shops along a route using
 * OpenStreetMap (Overpass API), and turns them into stops with services.
 */

export interface OsmElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: { lat: number; lon: number }[];
  tags?: Record<string, string>;
}

const PLACE_RANK: Record<string, number> = { city: 4, town: 3, village: 2, hamlet: 1 };
const LODGING = /^(hotel|motel|guest_house|hostel|chalet|apartment)$/;
const CAMP = /^(camp_site|caravan_site|alpine_hut|wilderness_hut)$/;

export const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

/** Route sample points, roughly every `everyKm`, split into chunks for separate queries. */
export function routeChunks(p: Profile, everyKm = 1.5, chunkKm = 150, fromKm = 0, toKm = Infinity): string[] {
  const out: string[] = [];
  const stride = Math.max(1, Math.round((everyKm * 1000) / p.step));
  const perChunk = Math.max(2, Math.round(chunkKm / everyKm));
  const first = Math.max(0, Math.floor((fromKm * 1000) / p.step));
  const lastIdx = Math.min(p.dist.length - 1, Math.ceil((toKm * 1000) / p.step));
  let cur: string[] = [];
  for (let i = first; i < lastIdx; i += stride) {
    cur.push(`${p.lat[i].toFixed(5)},${p.lon[i].toFixed(5)}`);
    if (cur.length >= perChunk) {
      out.push(cur.join(','));
      cur = [cur[cur.length - 1]];
    }
  }
  const last = lastIdx;
  cur.push(`${p.lat[last].toFixed(5)},${p.lon[last].toFixed(5)}`);
  if (cur.length > 1) out.push(cur.join(','));
  return out;
}

/**
 * "towns" is the light whole-route search (settlements only).
 * "stays" is the detailed search for one area: lodging, campsites and shops.
 */
export type LookupMode = 'towns' | 'stays';

export function overpassQuery(coords: string, mode: LookupMode = 'stays'): string {
  if (mode === 'towns') {
    return `[out:json][timeout:60];
node(around:3000,${coords})[place~"^(city|town|village)$"];
out tags qt;`;
  }
  return `[out:json][timeout:60];
(
  node(around:3000,${coords})[place~"^(city|town|village|hamlet)$"];
  nwr(around:3000,${coords})[tourism~"^(hotel|motel|guest_house|hostel|chalet|apartment|camp_site|caravan_site|alpine_hut|wilderness_hut)$"];
  nwr(around:1500,${coords})[shop~"^(supermarket|convenience|general|grocery)$"];
  node(around:1500,${coords})[amenity~"^(restaurant|fast_food|cafe|pub|drinking_water)$"];
);
out center tags qt;`;
}

/**
 * One request per riding day: places to stay near where the day ends, plus
 * resupply and road surfaces along the whole day.
 */
export function detailQuery(endCoords: string, dayCoords: string): string {
  return `[out:json][timeout:90];
(
  nwr(around:3000,${endCoords})[tourism~"^(hotel|motel|guest_house|hostel|chalet|apartment|camp_site|caravan_site|alpine_hut|wilderness_hut)$"];
  node(around:3000,${endCoords})[place~"^(city|town|village|hamlet)$"];
  nwr(around:1000,${dayCoords})[shop~"^(supermarket|convenience|general|grocery)$"];
  node(around:1000,${dayCoords})[amenity~"^(restaurant|fast_food|cafe|drinking_water)$"];
);
out center tags qt;
way(around:40,${dayCoords})[highway];
out tags geom qt;`;
}

interface Poi {
  name: string;
  lat: number;
  lon: number;
  placeRank: number; // 0 if not a settlement
  services: Services;
  anchor: boolean; // worth a stop on its own
}

export function poiFromElement(e: OsmElement): Poi | null {
  const t = e.tags ?? {};
  if (t.highway) return null;
  const lat = e.lat ?? e.center?.lat;
  const lon = e.lon ?? e.center?.lon;
  if (lat == null || lon == null) return null;
  const s = noServices();
  const rank = PLACE_RANK[t.place] ?? 0;
  let anchor = false;
  if (rank >= 3) {
    // Cities and towns almost always have food and a bed even when OSM lacks the detail.
    Object.assign(s, { water: true, grocery: true, restaurant: true, coffee: true, hotel: true });
    anchor = true;
  } else if (rank > 0) anchor = true;
  if (LODGING.test(t.tourism ?? '')) {
    s.hotel = true;
    anchor = true;
  }
  if (CAMP.test(t.tourism ?? '')) {
    s.camp = true;
    if (t.drinking_water === 'yes') s.water = true;
    anchor = true;
  }
  if (t.shop) {
    s.grocery = true;
    s.water = true;
    anchor = true;
  }
  if (/^(restaurant|fast_food|pub)$/.test(t.amenity ?? '')) s.restaurant = anchor = true;
  if (t.amenity === 'cafe') s.coffee = s.restaurant = anchor = true;
  if (t.amenity === 'drinking_water') s.water = anchor = true;
  const fallback = s.camp ? 'Campsite' : s.hotel ? 'Lodging' : s.grocery ? 'Store' : s.restaurant ? 'Food' : s.water ? 'Water' : '';
  return { name: t.name ?? fallback, lat, lon, placeRank: rank, services: s, anchor };
}

function describe(s: Services): string {
  return SERVICE_KEYS.filter((k) => s[k]).join(', ');
}

/** Snap POIs to the route and group everything within ~1.5 km of route distance into one stop. */
export function placesToStops(p: Profile, elements: OsmElement[]): Stop[] {
  const pois = elements.map(poiFromElement).filter((x): x is Poi => !!x);
  const snapped: { poi: Poi; km: number }[] = [];
  // snapWaypoints is per waypoint; keep each POI's own data alongside.
  for (const poi of pois) {
    const r = snapWaypoints(p, [{ name: poi.name || 'POI', lat: poi.lat, lon: poi.lon }], poi.placeRank ? 3 : 2);
    // A place passed twice close together (a wiggly road) is one visit; keep the nearest pass.
    const passes = [...r.stops].sort((x, y) => (x.offRouteKm ?? 0) - (y.offRouteKm ?? 0));
    const kept: number[] = [];
    for (const st of passes) if (kept.every((k) => Math.abs(k - st.km) > 30)) kept.push(st.km);
    for (const km of kept) snapped.push({ poi, km });
  }
  snapped.sort((a, b) => a.km - b.km);

  const clusters: { poi: Poi; km: number }[][] = [];
  for (const s of snapped) {
    const c = clusters[clusters.length - 1];
    if (c && s.km - c[0].km <= 1.5) c.push(s);
    else clusters.push([s]);
  }

  const out: Stop[] = [];
  for (const c of clusters) {
    if (!c.some((x) => x.poi.anchor)) continue; // water fountain or lone café only
    const services = noServices();
    for (const x of c) for (const k of SERVICE_KEYS) services[k] ||= x.poi.services[k];
    const byRank = [...c].sort((a, b) => b.poi.placeRank - a.poi.placeRank);
    const town = byRank[0].poi.placeRank ? byRank[0] : null;
    const named = town ?? c.find((x) => x.poi.services.hotel && x.poi.name) ?? c.find((x) => x.poi.services.camp && x.poi.name) ?? c.find((x) => x.poi.name) ?? c[0];
    const lodging = c.filter((x) => (x.poi.services.hotel || x.poi.services.camp) && !x.poi.placeRank && x.poi.name).map((x) => x.poi.name);
    const notes = [
      'From OpenStreetMap',
      lodging.length ? `stay: ${[...new Set(lodging)].slice(0, 4).join(', ')}` : '',
    ].filter(Boolean).join(' · ');
    out.push(
      snapToRoute(p, {
        id: newId('o'),
        name: named.poi.name || describe(services),
        km: named.km,
        lat: named.poi.lat,
        lon: named.poi.lon,
        services,
        notes,
        isTown: !!town,
      }),
    );
  }
  return out;
}

/** Add found stops, folding their services into any existing stop within 1.5 km. */
export function mergeStops(p: Profile, existing: Stop[], found: Stop[]): { stops: Stop[]; added: number; updated: number } {
  const stops = existing.map((s) => ({ ...s, services: { ...s.services } }));
  let added = 0;
  let updated = 0;
  const end = totalKm(p);
  for (const f of found) {
    const near = stops
      .filter((s) => Math.abs(s.km - f.km) <= 1.5)
      .sort((a, b) => Math.abs(a.km - f.km) - Math.abs(b.km - f.km))[0];
    if (near) {
      let changed = false;
      for (const k of SERVICE_KEYS)
        if (f.services[k] && !near.services[k]) {
          near.services[k] = true;
          changed = true;
        }
      // Generic route ends take the real town name.
      if ((near.name === 'Start' || near.name === 'Finish') && f.isTown) {
        near.name = `${f.name} (${near.km < end / 2 ? 'start' : 'finish'})`;
        changed = true;
      }
      if (changed) updated++;
    } else {
      stops.push(f);
      added++;
    }
  }
  return { stops: sortStops(stops), added, updated };
}

export interface FetchResult {
  elements: OsmElement[];
  failedChunks: number;
  totalChunks: number;
  lastError: string | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Pull a readable message out of an Overpass error page (HTML or XML). */
export function overpassErrorText(body: string): string {
  const m = body.match(/<strong[^>]*>\s*Error<\/strong>:?\s*([\s\S]*?)<\/p>/i) ?? body.match(/runtime error:?\s*([^<\n]+)/i);
  const raw = m ? m[1] : body.replace(/<[^>]+>/g, ' ');
  return raw.replace(/\s+/g, ' ').trim().slice(0, 160) || 'empty answer';
}

async function queryOnce(url: string, query: string): Promise<OsmElement[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 70000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${res.status === 429 ? 'busy (too many requests)' : `error ${res.status}`}: ${overpassErrorText(text)}`);
    let json: { elements?: OsmElement[]; remark?: string };
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(overpassErrorText(text));
    }
    if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error(json.remark);
    return json.elements ?? [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Query Overpass in short sections of route. Each section is retried on the
 * other servers with a pause, and split in half if it still fails, so one
 * slow area does not sink the whole lookup.
 */
export async function fetchPlaces(
  p: Profile,
  onProgress?: (done: number, total: number) => void,
  opts: { mode?: LookupMode; fromKm?: number; toKm?: number } = {},
): Promise<FetchResult> {
  const mode = opts.mode ?? 'stays';
  const chunks = mode === 'towns' ? routeChunks(p, 3, 200, opts.fromKm, opts.toKm) : routeChunks(p, 1, 60, opts.fromKm, opts.toKm);
  const seen = new Map<string, OsmElement>();
  let failed = 0;
  let lastError: string | null = null;

  async function run(coords: string, depth: number): Promise<boolean> {
    for (let attempt = 0; attempt < OVERPASS_URLS.length * 2; attempt++) {
      const url = OVERPASS_URLS[attempt % OVERPASS_URLS.length];
      try {
        for (const e of await queryOnce(url, overpassQuery(coords, mode))) seen.set(`${e.type}${e.id}`, e);
        return true;
      } catch (e) {
        lastError = (e as Error).name === 'AbortError' ? 'the server took too long' : (e as Error).message;
        if (attempt >= OVERPASS_URLS.length - 1) await sleep(2000 * (attempt + 1));
      }
    }
    const pts = coords.split(',');
    if (depth < 2 && pts.length >= 8) {
      const half = Math.floor(pts.length / 4) * 2; // keep lat,lon pairs together
      const a = await run(pts.slice(0, half + 2).join(','), depth + 1);
      const b = await run(pts.slice(half).join(','), depth + 1);
      return a && b;
    }
    return false;
  }

  for (let i = 0; i < chunks.length; i++) {
    onProgress?.(i, chunks.length);
    if (!(await run(chunks[i], 0))) failed++;
  }
  onProgress?.(chunks.length, chunks.length);
  if (failed === chunks.length) {
    throw new Error(`Could not reach OpenStreetMap: ${lastError ?? 'network error'}. Try again in a few minutes.`);
  }
  return { elements: [...seen.values()], failedChunks: failed, totalChunks: chunks.length, lastError };
}

/** Route points between two positions, for one Overpass polyline. */
export function rangeCoords(p: Profile, fromKm: number, toKm: number, everyKm: number): string {
  return routeChunks(p, everyKm, 1e9, Math.max(0, fromKm), toKm)[0] ?? '';
}

/**
 * Places to stay and settlements around several stretches of route at once,
 * one union query: used to search only around where each day is expected to end.
 */
export function endsQuery(windows: string[]): string {
  const parts = windows
    .filter(Boolean)
    .map(
      (c) => `  nwr(around:2500,${c})[tourism~"^(hotel|motel|guest_house|hostel|chalet|apartment|camp_site|caravan_site|alpine_hut|wilderness_hut)$"];
  node(around:2500,${c})[place~"^(city|town|village|hamlet)$"];`,
    )
    .join('\n');
  return `[out:json][timeout:90];
(
${parts}
);
out center tags qt;`;
}

/** Search around each [fromKm, toKm] window in a single request. Point spacing grows with the window so the query stays small. */
export async function fetchNearEnds(p: Profile, windows: [number, number][]): Promise<OsmElement[]> {
  if (!windows.length) return [];
  const coords = windows.map(([a, b]) => rangeCoords(p, a, b, Math.max(1, (b - a) / 25)));
  return queryWithRetry(endsQuery(coords));
}

/** Run the per-day detail query, trying each server with a pause between rounds. */
export async function fetchDetail(p: Profile, dayFromKm: number, endFromKm: number, endToKm: number): Promise<OsmElement[]> {
  const endCoords = rangeCoords(p, endFromKm, endToKm, 1);
  const dayCoords = rangeCoords(p, dayFromKm, endToKm, 0.25);
  return queryWithRetry(detailQuery(endCoords, dayCoords));
}

/** Live detail about the request in flight, for the status bar. */
let lookupListener: ((detail: string | null) => void) | null = null;
export function setLookupListener(fn: ((detail: string | null) => void) | null) {
  lookupListener = fn;
}
const say = (d: string | null) => lookupListener?.(d);

function serverName(url: string): string {
  return new URL(url).hostname.replace(/^www\./, '');
}

async function queryWithRetry(q: string): Promise<OsmElement[]> {
  let lastErr = 'network error';
  const tries = OVERPASS_URLS.length * 2;
  for (let attempt = 0; attempt < tries; attempt++) {
    const url = OVERPASS_URLS[attempt % OVERPASS_URLS.length];
    say(`Waiting for the OpenStreetMap server (${serverName(url)})${attempt ? `, try ${attempt + 1} of ${tries}` : ''}…`);
    try {
      const els = await queryOnce(url, q);
      say(`Got ${els.length} places back. Placing them on the route…`);
      return els;
    } catch (e) {
      lastErr = (e as Error).name === 'AbortError' ? 'the server took too long' : (e as Error).message;
      if (attempt >= OVERPASS_URLS.length - 1) {
        const wait = 2500 * (attempt + 1);
        say(`${serverName(url)} didn't answer (${lastErr.slice(0, 60)}). Trying again in ${Math.round(wait / 1000)} s…`);
        await sleep(wait);
      } else {
        say(`${serverName(url)} is busy. Trying another server…`);
      }
    }
  }
  throw new Error(`Could not reach OpenStreetMap: ${lastErr}`);
}
