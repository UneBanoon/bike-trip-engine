import { totalKm } from './geo';
import { newId, snapWaypoints, sortStops } from './stops';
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
  tags?: Record<string, string>;
}

const PLACE_RANK: Record<string, number> = { city: 4, town: 3, village: 2, hamlet: 1 };
const LODGING = /^(hotel|motel|guest_house|hostel|chalet|apartment)$/;
const CAMP = /^(camp_site|caravan_site|alpine_hut|wilderness_hut)$/;

export const OVERPASS_URLS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

/** Route sample points, roughly every `everyKm`, split into chunks for separate queries. */
export function routeChunks(p: Profile, everyKm = 1.5, chunkKm = 150): string[] {
  const out: string[] = [];
  const stride = Math.max(1, Math.round((everyKm * 1000) / p.step));
  const perChunk = Math.max(2, Math.round(chunkKm / everyKm));
  let cur: string[] = [];
  for (let i = 0; i < p.dist.length; i += stride) {
    cur.push(`${p.lat[i].toFixed(5)},${p.lon[i].toFixed(5)}`);
    if (cur.length >= perChunk) {
      out.push(cur.join(','));
      cur = [cur[cur.length - 1]];
    }
  }
  const last = p.dist.length - 1;
  cur.push(`${p.lat[last].toFixed(5)},${p.lon[last].toFixed(5)}`);
  if (cur.length > 1) out.push(cur.join(','));
  return out;
}

export function overpassQuery(coords: string): string {
  return `[out:json][timeout:90];
(
  node(around:3000,${coords})[place~"^(city|town|village|hamlet)$"];
  nwr(around:2000,${coords})[tourism~"^(hotel|motel|guest_house|hostel|chalet|apartment|camp_site|caravan_site|alpine_hut|wilderness_hut)$"];
  nwr(around:1500,${coords})[shop~"^(supermarket|convenience|general|grocery)$"];
  node(around:1500,${coords})[amenity~"^(restaurant|fast_food|cafe|pub|drinking_water)$"];
);
out center tags;`;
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
  if (/^(restaurant|fast_food|pub)$/.test(t.amenity ?? '')) s.restaurant = true;
  if (t.amenity === 'cafe') s.coffee = s.restaurant = true;
  if (t.amenity === 'drinking_water') s.water = true;
  const fallback = s.camp ? 'Campsite' : s.hotel ? 'Lodging' : s.grocery ? 'Store' : '';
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
    for (const st of r.stops) snapped.push({ poi, km: st.km });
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
    out.push({
      id: newId('o'),
      name: named.poi.name || describe(services),
      km: named.km,
      lat: named.poi.lat,
      lon: named.poi.lon,
      services,
      notes,
      isTown: !!town,
    });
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

/** Query Overpass chunk by chunk, trying a second server if the first fails. */
export async function fetchPlaces(p: Profile, onProgress?: (done: number, total: number) => void): Promise<OsmElement[]> {
  const chunks = routeChunks(p);
  const seen = new Map<string, OsmElement>();
  for (let i = 0; i < chunks.length; i++) {
    onProgress?.(i, chunks.length);
    let lastErr: unknown = null;
    let ok = false;
    for (const url of OVERPASS_URLS) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(overpassQuery(chunks[i]))}`,
        });
        if (!res.ok) throw new Error(`OpenStreetMap server answered ${res.status}`);
        const json = (await res.json()) as { elements: OsmElement[] };
        for (const e of json.elements) seen.set(`${e.type}${e.id}`, e);
        ok = true;
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (!ok) throw new Error(`Could not reach OpenStreetMap (${(lastErr as Error)?.message ?? 'network error'}). Try again in a minute.`);
  }
  onProgress?.(chunks.length, chunks.length);
  return [...seen.values()];
}
