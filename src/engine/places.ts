import { totalKm } from './geo';
import { newId, snapToRoute, snapWaypoints, sortStops } from './stops';
import { SERVICE_KEYS, noServices, type PlanSettings, type Profile, type Services, type Stay, type Stop } from './types';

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
  city?: string; // town in the place's address (Google)
  google?: boolean;
  stay?: Stay; // Google place to stay: kept apart from services so the rating filter can hide it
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
  let stay: Stay | undefined;
  if (t.source === 'google' && (s.hotel || s.camp)) {
    stay = { name: t.name || fallback, kind: s.camp ? 'camp' : 'hotel', reviews: Number(t['google:reviews'] ?? 0) };
    if (t['google:rating']) stay.rating = Number(t['google:rating']);
    s.hotel = s.camp = false;
  }
  return { name: t.name || fallback, lat, lon, placeRank: rank, services: s, anchor, city: t['addr:city'], google: t.source === 'google', stay };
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
    const named = town ?? c.find((x) => (x.poi.services.hotel || x.poi.stay?.kind === 'hotel') && x.poi.name) ?? c.find((x) => (x.poi.services.camp || x.poi.stay) && x.poi.name) ?? c.find((x) => x.poi.name) ?? c[0];
    const lodging = c.filter((x) => (x.poi.services.hotel || x.poi.services.camp) && !x.poi.placeRank && x.poi.name).map((x) => x.poi.name);
    const stays = dedupeStays(c.map((x) => x.poi.stay).filter((x): x is Stay => !!x));
    // With no OSM town in the group, name it after the town most of its places give as their address.
    const cities = c.map((x) => x.poi.city).filter((x): x is string => !!x);
    const city = cities.sort((a, b) => cities.filter((y) => y === b).length - cities.filter((y) => y === a).length)[0];
    const sources = [...new Set(c.map((x) => (x.poi.google ? 'Google Maps' : 'OpenStreetMap')))];
    const notes = [
      `From ${sources.join(' and ')}`,
      lodging.length ? `stay: ${[...new Set(lodging)].slice(0, 4).join(', ')}` : '',
    ].filter(Boolean).join(' · ');
    // Name a group after its town only once per few km, so one town spread along the road isn't listed four times.
    const useCity = !!city && c.length > 1 && !out.some((o) => o.name === city && named.km - o.km < 8);
    const name = town ? town.poi.name : useCity ? city! : named.poi.name || city || describe(services);
    out.push(
      snapToRoute(p, {
        id: newId('o'),
        name,
        km: named.km,
        lat: named.poi.lat,
        lon: named.poi.lon,
        services,
        notes,
        isTown: !!town,
        ...(stays.length ? { stays } : {}),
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
      if (f.stays?.length) {
        const before = near.stays?.length ?? 0;
        near.stays = dedupeStays([...(near.stays ?? []), ...f.stays]);
        if (near.stays.length > before) changed = true;
      }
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

function dedupeStays(stays: Stay[]): Stay[] {
  const seen = new Set<string>();
  return stays.filter((s) => !seen.has(s.name) && !!seen.add(s.name));
}

/** Does a place to stay pass the rating filter? Campsites always do. */
export function stayPasses(s: Stay, settings: Pick<PlanSettings, 'minStars' | 'minReviews'>): boolean {
  if (s.kind === 'camp') return true;
  const minStars = settings.minStars ?? 0;
  const minReviews = settings.minReviews ?? 0;
  if (minStars > 0 && (s.rating ?? 0) < minStars) return false;
  if (minReviews > 0 && (s.reviews ?? 0) < minReviews) return false;
  return true;
}

function stayLabel(s: Stay): string {
  return s.rating != null ? `${s.name} (${s.rating.toFixed(1)}★, ${s.reviews ?? 0} reviews)` : s.name;
}

/**
 * Stops as the plan sees them: each Google place to stay that passes the rating
 * filter turns on Hotel or Camp, and a stop left with nothing to offer is hidden.
 */
export function effectiveStops(stops: Stop[], settings: Pick<PlanSettings, 'minStars' | 'minReviews'>): Stop[] {
  const out: Stop[] = [];
  for (const s of stops) {
    if (!s.stays?.length) {
      out.push(s);
      continue;
    }
    const ok = s.stays.filter((x) => stayPasses(x, settings));
    const services = { ...s.services };
    if (ok.some((x) => x.kind === 'hotel')) services.hotel = true;
    if (ok.some((x) => x.kind === 'camp')) services.camp = true;
    if (!SERVICE_KEYS.some((k) => services[k]) && !s.isTown) continue;
    const list = [...ok].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).slice(0, 4).map(stayLabel);
    const hidden = s.stays.length - ok.length;
    const notes = [s.notes, list.length ? `stay: ${list.join(', ')}` : '', hidden ? `${hidden} lower-rated hidden` : ''].filter(Boolean).join(' · ');
    out.push({ ...s, services, notes });
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Pull a readable message out of an Overpass error page (HTML or XML). */
export function overpassErrorText(body: string): string {
  const m = body.match(/<strong[^>]*>\s*Error<\/strong>:?\s*([\s\S]*?)<\/p>/i) ?? body.match(/runtime error:?\s*([^<\n]+)/i);
  const raw = m ? m[1] : body.replace(/<[^>]+>/g, ' ');
  return raw.replace(/\s+/g, ' ').trim().slice(0, 160) || 'empty answer';
}

class OverpassError extends Error {
  constructor(message: string, readonly busy: boolean) {
    super(message);
  }
}

async function queryOnce(url: string, query: string): Promise<OsmElement[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 70000);
  try {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: ctrl.signal,
      });
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new OverpassError('the server took too long', true);
      // Browsers hide the reason, but this is almost always the server turning the
      // request away (too many requests recently) or an ad blocker stopping it.
      throw new OverpassError('the server turned the request away, usually because of too many requests in a short time', true);
    }
    const text = await res.text();
    if (!res.ok) {
      const busy = res.status === 429 || res.status === 504 || res.status === 503;
      throw new OverpassError(`${res.status === 429 ? 'too many requests' : `error ${res.status}`}: ${overpassErrorText(text)}`, busy);
    }
    let json: { elements?: OsmElement[]; remark?: string };
    try {
      json = JSON.parse(text);
    } catch {
      throw new OverpassError(overpassErrorText(text), true);
    }
    if (json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new OverpassError(json.remark, /timed out|memory/i.test(json.remark));
    return json.elements ?? [];
  } finally {
    clearTimeout(timer);
  }
}

/** When each server may be asked again, after it said it was busy. */
const coolUntil = new Map<string, number>();
/** Only one request at a time, from the whole app, so we never pile onto the free servers. */
let lane: Promise<unknown> = Promise.resolve();
let lastSent = 0;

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

/** Road types along one day, for % paved. */
export function surfaceQuery(dayCoords: string): string {
  return `[out:json][timeout:90];
way(around:40,${dayCoords})[highway];
out tags geom qt;`;
}

export async function fetchSurface(p: Profile, fromKm: number, toKm: number): Promise<OsmElement[]> {
  return queryWithRetry(surfaceQuery(rangeCoords(p, fromKm, toKm, 0.25)));
}

/** Live detail about the request in flight, for the status bar. */
let lookupListener: ((detail: string | null) => void) | null = null;
export function setLookupListener(fn: ((detail: string | null) => void) | null) {
  lookupListener = fn;
}
export const say = (d: string | null) => lookupListener?.(d);

function serverName(url: string): string {
  return new URL(url).hostname.replace(/^www\./, '');
}

function queryWithRetry(q: string): Promise<OsmElement[]> {
  const run = lane.then(() => queryQueued(q));
  lane = run.catch(() => undefined);
  return run;
}

async function queryQueued(q: string): Promise<OsmElement[]> {
  let lastErr = 'network error';
  const tries = 8;
  for (let attempt = 0; attempt < tries; attempt++) {
    // Pick the first server that is not cooling down; if all are, wait for the soonest.
    const now = Date.now();
    const ready = OVERPASS_URLS.filter((u) => (coolUntil.get(u) ?? 0) <= now);
    let url = ready[0];
    if (!url) {
      url = [...OVERPASS_URLS].sort((a, b) => (coolUntil.get(a) ?? 0) - (coolUntil.get(b) ?? 0))[0];
      for (let left = Math.ceil(((coolUntil.get(url) ?? 0) - Date.now()) / 1000); left > 0; left--) {
        say(`All OpenStreetMap servers are busy (${lastErr.slice(0, 70)}). Trying again in ${left} s…`);
        await sleep(1000);
      }
    }
    const gap = 1500 - (Date.now() - lastSent);
    if (gap > 0) await sleep(gap);
    lastSent = Date.now();
    say(`Waiting for the OpenStreetMap server (${serverName(url)})${attempt ? `, try ${attempt + 1} of ${tries}` : ''}…`);
    try {
      const els = await queryOnce(url, q);
      say(`Got ${els.length} places back. Placing them on the route…`);
      return els;
    } catch (e) {
      const err = e as OverpassError;
      lastErr = err.message;
      // Busy servers rest longer each time they refuse.
      const rest = err.busy ? Math.min(60000, 15000 * 2 ** Math.floor(attempt / OVERPASS_URLS.length)) : 5000;
      coolUntil.set(url, Date.now() + rest);
      say(`${serverName(url)} didn't answer (${lastErr.slice(0, 70)}). Trying another server…`);
    }
  }
  throw new Error(`Could not reach OpenStreetMap: ${lastErr}. Wait a minute and press "Find places to stay again".`);
}
