import type { OsmElement } from './places';
import type { Profile } from './types';

/**
 * Finds places to stay, campsites, groceries and food along a route with
 * Google Places (Text Search, New). Results come back as OSM-shaped elements
 * so the same code snaps and groups them into stops.
 *
 * The key is a browser key, locked in Google Cloud to this site's address and
 * to the Maps APIs, so it is safe to ship in the page. Set VITE_GOOGLE_MAPS_KEY
 * to use another one.
 */
export const GOOGLE_MAPS_KEY: string = import.meta.env.VITE_GOOGLE_MAPS_KEY ?? 'AIzaSyCuulPRK1BcAvzIU-f1lgVphvEKmCKcTQ4';

const SEARCH_URL = 'https://places.googleapis.com/v1/places:searchText';
const FIELDS = 'places.id,places.displayName,places.location,places.types,places.addressComponents,nextPageToken';
/** Ratings cost more per search (Google's Enterprise tier), so only places-to-stay searches ask for them. */
const STAY_FIELDS = `${FIELDS},places.rating,places.userRatingCount`;

export interface GooglePlace {
  id: string;
  displayName?: { text: string };
  location?: { latitude: number; longitude: number };
  types?: string[];
  addressComponents?: { longText?: string; types?: string[] }[];
  rating?: number;
  userRatingCount?: number;
}

export interface Rect {
  low: { latitude: number; longitude: number };
  high: { latitude: number; longitude: number };
}

/** What to look for. Each query becomes one search per stretch of route. */
export const STAY_QUERIES = ['lodging', 'campground'];
export const RESUPPLY_QUERIES = ['grocery store', 'restaurant'];

const CAMP_T = /^(campground|rv_park|camping_cabin)$/;
const LODGING_T = /^(lodging|hotel|motel|hostel|bed_and_breakfast|guest_house|inn|resort_hotel|extended_stay_hotel|cottage|farmstay|private_guest_room|japanese_inn|budget_japanese_inn|mobile_home_park)$/;
const GROCERY_T = /^(grocery_store|supermarket|convenience_store|food_store|market|asian_grocery_store|gas_station|warehouse_store|general_store)$/;
const FOOD_T = /restaurant|^(meal_takeaway|meal_delivery|bar|pub|diner|brewery|sandwich_shop|pizza_shop|food_court|bar_and_grill|bakery|cafe|coffee_shop|deli|bagel_shop|donut_shop|ice_cream_shop)$/;
const COFFEE_T = /^(cafe|coffee_shop|bakery|donut_shop|bagel_shop)$/;

/** Turn one Google place into an OSM-shaped element, or null if it offers nothing a rider needs. */
export function googleToElement(g: GooglePlace): OsmElement | null {
  const types = g.types ?? [];
  if (!g.location) return null;
  const tags: Record<string, string> = { name: g.displayName?.text ?? '', source: 'google' };
  const has = (re: RegExp) => types.some((t) => re.test(t));
  if (has(CAMP_T)) tags.tourism = 'camp_site';
  else if (has(LODGING_T)) tags.tourism = 'hotel';
  if (has(GROCERY_T)) tags.shop = 'convenience';
  if (has(COFFEE_T)) tags.amenity = 'cafe';
  else if (has(FOOD_T)) tags.amenity = 'restaurant';
  if (!tags.tourism && !tags.shop && !tags.amenity) return null;
  const city = g.addressComponents?.find((c) => c.types?.includes('locality'))?.longText;
  if (city) tags['addr:city'] = city;
  if (g.rating != null) tags['google:rating'] = String(g.rating);
  tags['google:reviews'] = String(g.userRatingCount ?? 0);
  return { type: 'node', id: hashId(g.id), lat: g.location.latitude, lon: g.location.longitude, tags };
}

function hashId(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/**
 * Boxes that cover the route between two distances, one per `segKm` of route,
 * padded by `padKm` on every side.
 */
export function routeRects(p: Profile, fromKm: number, toKm: number, segKm = 10, padKm = 2): Rect[] {
  const out: Rect[] = [];
  const last = p.dist.length - 1;
  const idx = (km: number) => Math.max(0, Math.min(last, Math.round((km * 1000) / p.step)));
  for (let a = Math.max(0, fromKm); a < toKm - 0.01; a += segKm) {
    const i0 = idx(a);
    const i1 = idx(Math.min(toKm, a + segKm));
    let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
    for (let i = i0; i <= i1; i++) {
      s = Math.min(s, p.lat[i]);
      n = Math.max(n, p.lat[i]);
      w = Math.min(w, p.lon[i]);
      e = Math.max(e, p.lon[i]);
    }
    if (!isFinite(s)) continue;
    const dLat = padKm / 111.2;
    const dLon = padKm / (111.2 * Math.max(0.1, Math.cos((((s + n) / 2) * Math.PI) / 180)));
    out.push({ low: { latitude: s - dLat, longitude: w - dLon }, high: { latitude: n + dLat, longitude: e + dLon } });
  }
  return out;
}

export class GoogleError extends Error {}

async function searchOnce(query: string, rect: Rect, fields: string, pageToken?: string): Promise<{ places: GooglePlace[]; next?: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    let res: Response;
    try {
      res = await fetch(SEARCH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': GOOGLE_MAPS_KEY, 'X-Goog-FieldMask': fields },
        body: JSON.stringify({ textQuery: query, locationRestriction: { rectangle: rect }, pageSize: 20, ...(pageToken ? { pageToken } : {}) }),
        signal: ctrl.signal,
      });
    } catch (e) {
      throw new GoogleError((e as Error).name === 'AbortError' ? 'Google Maps took too long to answer' : 'could not reach Google Maps');
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg: string = json?.error?.message ?? `error ${res.status}`;
      if (res.status === 429) throw new GoogleError("Google Maps' daily search limit for this app has been reached");
      if (res.status === 403) throw new GoogleError(`Google Maps refused the request (${msg}). The key only works on the app's own website`);
      throw new GoogleError(`Google Maps: ${msg}`);
    }
    return { places: json.places ?? [], next: json.nextPageToken };
  } finally {
    clearTimeout(timer);
  }
}

/** One query in one box, following up to `maxPages` pages when a box is full. */
async function searchBox(query: string, rect: Rect, fields: string, maxPages = 2): Promise<GooglePlace[]> {
  const out: GooglePlace[] = [];
  let token: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const r = await searchOnce(query, rect, fields, token);
    out.push(...r.places);
    if (!r.next || r.places.length < 20) break;
    token = r.next;
  }
  return out;
}

/** Run tasks a few at a time. */
async function pool<T>(tasks: (() => Promise<T>)[], size: number, onDone?: (done: number) => void): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < tasks.length) {
      const i = next++;
      out[i] = await tasks[i]();
      onDone?.(++done);
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, tasks.length) }, worker));
  return out;
}

/**
 * Search every box with every query and return the riding-relevant places,
 * each once. `report` gets a line for the status bar.
 */
export async function googleSearch(rects: Rect[], queries: string[], report?: (line: string) => void): Promise<OsmElement[]> {
  const fields = queries === STAY_QUERIES ? STAY_FIELDS : FIELDS;
  const tasks = rects.flatMap((r) => queries.map((q) => () => searchBox(q, r, fields)));
  report?.(`Asking Google Maps (${tasks.length} searches)…`);
  const results = await pool(tasks, 4, (d) => report?.(`Asking Google Maps: ${d} of ${tasks.length} searches done…`));
  const seen = new Set<string>();
  const out: OsmElement[] = [];
  for (const g of results.flat()) {
    if (seen.has(g.id)) continue;
    seen.add(g.id);
    const el = googleToElement(g);
    if (el) out.push(el);
  }
  report?.(`Got ${out.length} places from Google Maps. Placing them on the route…`);
  return out;
}

/** Places to stay around each [fromKm, toKm] window. */
export function googleNearEnds(p: Profile, windows: [number, number][], report?: (line: string) => void): Promise<OsmElement[]> {
  const rects = windows.flatMap(([a, b]) => routeRects(p, a, b, 10, 2));
  return googleSearch(rects, STAY_QUERIES, report);
}

/** Places to stay near a day's end, plus groceries and food along the whole day. */
export async function googleDay(p: Profile, dayFromKm: number, endFromKm: number, endToKm: number, report?: (line: string) => void): Promise<OsmElement[]> {
  const stays = routeRects(p, endFromKm, endToKm, 10, 2);
  const along = routeRects(p, dayFromKm, endToKm, 15, 1.5);
  const [a, b] = await Promise.all([googleSearch(stays, STAY_QUERIES, report), googleSearch(along, RESUPPLY_QUERIES, report)]);
  const ids = new Set(a.map((e) => e.id));
  return [...a, ...b.filter((e) => !ids.has(e.id))];
}
