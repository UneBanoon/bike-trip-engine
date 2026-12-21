/** Route links from planning sites: what they point to and where to get a GPX. */
export interface RouteLink {
  site: 'Ride with GPS' | 'Komoot' | 'Strava' | 'Garmin Connect' | 'Plotaroute' | 'Wikiloc' | 'GPX file';
  kind: 'route' | 'trip' | 'tour' | 'course' | 'file';
  id: string;
  url: string; // the link as given, normalised
  downloadUrl: string; // where a signed-in user can download the GPX
  note?: string;
  apiUrl?: string; // where the app can read the route itself
}

export function parseRouteLink(input: string): RouteLink | null {
  const raw = input.trim();
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, '');
  const path = u.pathname;
  let m: RegExpMatchArray | null;

  if (/(^|\.)ridewithgps\.com$/.test(host) && (m = path.match(/^\/(routes|trips)\/(\d+)/))) {
    const kind = m[1] === 'routes' ? 'route' : 'trip';
    const privacy = u.searchParams.get('privacy_code');
    const q = privacy ? `?privacy_code=${encodeURIComponent(privacy)}` : '';
    return {
      site: 'Ride with GPS', kind, id: m[2], url: u.href,
      downloadUrl: `https://ridewithgps.com/${m[1]}/${m[2]}${q}`,
      note: 'On the route page, use Export, then GPX Track.',
      apiUrl: `https://ridewithgps.com/${m[1]}/${m[2]}.json${q}`,
    };
  }
  if (/(^|\.)komoot\.(com|de)$/.test(host) && (m = path.match(/\/(tour|smarttour)\/[^\d]*?(\d+)/))) {
    const share = u.searchParams.get('share_token');
    return {
      site: 'Komoot', kind: 'tour', id: m[2], url: u.href,
      apiUrl: `https://www.komoot.com/api/v007/tours/${m[2]}?_embedded=coordinates${share ? `&share_token=${encodeURIComponent(share)}` : ''}`,
      downloadUrl: `https://www.komoot.com/tour/${m[2]}`,
      note: 'Komoot lets you download a GPX from the tour page while signed in (the ⋯ menu, then Download).',
    };
  }
  if (/(^|\.)strava\.com$/.test(host) && (m = path.match(/^\/routes\/(\d+)/))) {
    return { site: 'Strava', kind: 'route', id: m[1], url: u.href, downloadUrl: `https://www.strava.com/routes/${m[1]}/export_gpx` };
  }
  if (/(^|\.)connect\.garmin\.com$/.test(host) && (m = path.match(/\/course\/(\d+)/))) {
    return {
      site: 'Garmin Connect', kind: 'course', id: m[1], url: u.href, downloadUrl: u.href,
      note: 'On the course page, use the gear menu, then Export to GPX.',
    };
  }
  if (/(^|\.)plotaroute\.com$/.test(host) && (m = path.match(/\/route\/(\d+)/))) {
    return { site: 'Plotaroute', kind: 'route', id: m[1], url: u.href, downloadUrl: u.href, note: 'Use Download on the route page.' };
  }
  if (/(^|\.)wikiloc\.com$/.test(host) && (m = path.match(/-(\d+)\/?$/))) {
    return { site: 'Wikiloc', kind: 'route', id: m[1], url: u.href, downloadUrl: u.href, note: 'Use Download on the trail page (free account needed).' };
  }
  if (/\.(gpx|tcx)$/i.test(path)) {
    return { site: 'GPX file', kind: 'file', id: path.split('/').pop()!, url: u.href, downloadUrl: u.href, apiUrl: u.href };
  }
  return null;
}

export const SUPPORTED_SITES = 'Ride with GPS, Komoot, Strava, Garmin Connect, Plotaroute, Wikiloc or a direct .gpx link';

/**
 * Ride with GPS and Komoot let any web page read public routes directly.
 * A plain .gpx link on another site may not, so that alone falls back to a
 * free public relay, which sees the link.
 */
export const CORS_PROXIES: ((url: string) => string)[] = [(u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`];

/** The address that returns the route itself, as GPX or JSON. */
export function sourceUrl(link: RouteLink): string | null {
  return link.apiUrl ?? null; // Strava, Garmin and others need you to be signed in
}

function esc(s: string) {
  return s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
}

/** Komoot's tour JSON to a GPX the rest of the app understands. */
export function komootToGpx(json: unknown): string {
  const j = json as { name?: string; _embedded?: { coordinates?: { items?: { lat: number; lng: number; alt?: number }[] } } };
  const pts = j._embedded?.coordinates?.items ?? [];
  if (pts.length < 2) throw new Error('Komoot sent no track for this tour. Is it public?');
  const trk = pts.map((p) => `<trkpt lat="${p.lat}" lon="${p.lng}">${p.alt != null ? `<ele>${p.alt}</ele>` : ''}</trkpt>`).join('');
  return `<?xml version="1.0"?><gpx version="1.1" creator="bike-trip-engine"><metadata><name>${esc(j.name ?? 'Komoot tour')}</name></metadata><trk><name>${esc(j.name ?? 'Komoot tour')}</name><trkseg>${trk}</trkseg></trk></gpx>`;
}

interface RwgpsPoint { x: number; y: number; e?: number }
interface RwgpsPoi { lat: number; lng: number; name?: string; description?: string }

/** Ride with GPS route or trip JSON to GPX, with its points of interest as waypoints. */
export function rwgpsToGpx(json: unknown): string {
  const j = json as { name?: string; track_points?: RwgpsPoint[]; points_of_interest?: RwgpsPoi[]; route?: unknown; trip?: unknown };
  const r = (j.track_points ? j : (j.route ?? j.trip ?? j)) as { name?: string; track_points?: RwgpsPoint[]; points_of_interest?: RwgpsPoi[] };
  const pts = (r.track_points ?? []).filter((p) => p.x != null && p.y != null);
  if (pts.length < 2) throw new Error('Ride with GPS sent no track for this route. Is it public?');
  const name = esc(r.name ?? 'Ride with GPS route');
  const wpts = (r.points_of_interest ?? [])
    .filter((p) => p.lat != null && p.lng != null)
    .map((p) => `<wpt lat="${p.lat}" lon="${p.lng}"><name>${esc(p.name ?? 'POI')}</name>${p.description ? `<desc>${esc(p.description)}</desc>` : ''}</wpt>`)
    .join('');
  const trk = pts.map((p) => `<trkpt lat="${p.y}" lon="${p.x}">${p.e != null ? `<ele>${p.e}</ele>` : ''}</trkpt>`).join('');
  return `<?xml version="1.0"?><gpx version="1.1" creator="bike-trip-engine"><metadata><name>${name}</name></metadata>${wpts}<trk><name>${name}</name><trkseg>${trk}</trkseg></trk></gpx>`;
}

/** Turn whatever came back into GPX text, or explain what went wrong. */
export function toGpxText(link: RouteLink, body: string): string {
  const t = body.trimStart();
  if (link.site === 'Komoot' || link.site === 'Ride with GPS') {
    let json: unknown;
    try {
      json = JSON.parse(t);
    } catch {
      throw new Error(`${link.site} did not send the route. It may be private; make it public, or download the GPX instead.`);
    }
    return link.site === 'Komoot' ? komootToGpx(json) : rwgpsToGpx(json);
  }
  if (/^<\?xml|^<gpx|^<TrainingCenterDatabase/i.test(t) && /<trkpt|<rtept|<Trackpoint/i.test(t)) return t;
  if (/<html/i.test(t.slice(0, 500))) throw new Error(`${link.site} sent a web page instead of the route. It is probably private or needs you to sign in.`);
  throw new Error(`${link.site} did not send a route file.`);
}

export async function fetchRouteText(
  link: RouteLink,
  onStatus?: (s: string) => void,
  fetcher: typeof fetch = (...a) => fetch(...a),
): Promise<string> {
  const src = sourceUrl(link);
  if (!src) throw new Error(`${link.site} only shares routes with signed-in users, so they can't be loaded from a link.`);
  const attempts: [string, string][] = [['', src]];
  if (link.site === 'GPX file') CORS_PROXIES.forEach((p) => attempts.push(['through a public relay', p(src)]));
  let lastErr = 'no answer';
  for (const [how, url] of attempts) {
    onStatus?.(`Downloading the route from ${link.site}${how ? ` ${how}` : ''}…`);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 45000);
    try {
      const res = await fetcher(url, { signal: ctrl.signal });
      const body = await res.text();
      if (!res.ok) {
        lastErr =
          res.status === 401 || res.status === 403 ? 'the route is private; make it public or share its privacy link' : res.status === 404 ? "that route doesn't exist" : `error ${res.status}`;
        continue;
      }
      return toGpxText(link, body);
    } catch (e) {
      lastErr = (e as Error).name === 'AbortError' ? 'took too long' : (e as Error).message;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(lastErr);
}
