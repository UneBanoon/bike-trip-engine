import type { RawPoint, RawWaypoint } from './types';

export interface ParsedFile {
  name: string;
  points: RawPoint[];
  waypoints: RawWaypoint[];
}

function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/g, '&')
    .trim();
}

function tag(body: string, name: string): string | undefined {
  const m = body.match(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i'));
  return m ? decode(m[1]) : undefined;
}

function attr(head: string, name: string): number {
  const m = head.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`));
  return m ? Number(m[1]) : NaN;
}

/** Parse GPX (tracks, routes, waypoints) or TCX (Garmin activities). */
export function parseTrackFile(text: string, fileName = 'Route'): ParsedFile {
  if (/<TrainingCenterDatabase/i.test(text)) return parseTcx(text, fileName);
  if (!/<gpx/i.test(text)) throw new Error('This does not look like a GPX or TCX file.');

  const points: RawPoint[] = [];
  const ptRe = /<(trkpt|rtept)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/g;
  let m: RegExpExecArray | null;
  while ((m = ptRe.exec(text))) {
    const lat = attr(m[2], 'lat');
    const lon = attr(m[2], 'lon');
    if (Number.isNaN(lat) || Number.isNaN(lon)) continue;
    const body = m[4] ?? '';
    const ele = tag(body, 'ele');
    const time = tag(body, 'time');
    points.push({
      lat,
      lon,
      ele: ele != null ? Number(ele) : null,
      time: time ? Date.parse(time) : null,
    });
  }
  // If a file has both a track and a route, keep the track only.
  if (/<trkpt/.test(text) && /<rtept/.test(text)) {
    const trk: RawPoint[] = [];
    const re = /<trkpt\b([^>]*?)(\/>|>([\s\S]*?)<\/trkpt>)/g;
    while ((m = re.exec(text))) {
      const body = m[3] ?? '';
      const ele = tag(body, 'ele');
      trk.push({ lat: attr(m[1], 'lat'), lon: attr(m[1], 'lon'), ele: ele != null ? Number(ele) : null });
    }
    points.length = 0;
    points.push(...trk);
  }

  const waypoints: RawWaypoint[] = [];
  const wRe = /<wpt\b([^>]*?)(\/>|>([\s\S]*?)<\/wpt>)/g;
  while ((m = wRe.exec(text))) {
    const body = m[3] ?? '';
    const lat = attr(m[1], 'lat');
    const lon = attr(m[1], 'lon');
    if (Number.isNaN(lat) || Number.isNaN(lon)) continue;
    const desc = [tag(body, 'desc'), tag(body, 'cmt') !== 'generic' ? tag(body, 'cmt') : undefined]
      .filter(Boolean)
      .join(' · ');
    waypoints.push({ name: tag(body, 'name') ?? 'Waypoint', lat, lon, desc });
  }

  const meta = text.match(/<metadata>([\s\S]*?)<\/metadata>/);
  const trkName = text.match(/<(trk|rte)>\s*<name>([\s\S]*?)<\/name>/);
  const name =
    (meta && tag(meta[1], 'name')) || (trkName && decode(trkName[2])) || fileName.replace(/\.(gpx|tcx)$/i, '');
  return { name, points, waypoints };
}

function parseTcx(text: string, fileName: string): ParsedFile {
  const points: RawPoint[] = [];
  const re = /<Trackpoint>([\s\S]*?)<\/Trackpoint>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const b = m[1];
    const lat = Number(tag(b, 'LatitudeDegrees'));
    const lon = Number(tag(b, 'LongitudeDegrees'));
    const ele = tag(b, 'AltitudeMeters');
    const time = tag(b, 'Time');
    const dist = tag(b, 'DistanceMeters');
    points.push({
      lat,
      lon,
      ele: ele != null ? Number(ele) : null,
      time: time ? Date.parse(time) : null,
      dist: dist != null ? Number(dist) : null,
    });
  }
  const name = tag(text, 'Id') ?? fileName.replace(/\.tcx$/i, '');
  return { name, points, waypoints: [] };
}

/** Split one CSV line, honouring quotes. */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

export function parseCsv(text: string): Record<string, string>[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() !== '');
  if (!lines.length) return [];
  const head = splitCsvLine(lines[0]);
  return lines.slice(1).map((l) => {
    const cells = splitCsvLine(l);
    const row: Record<string, string> = {};
    head.forEach((h, i) => (row[h] = cells[i] ?? ''));
    return row;
  });
}

/** Waypoint CSV: needs a name column and lat/lon columns (any common spelling). */
export function parseWaypointCsv(text: string): RawWaypoint[] {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const keys = Object.keys(rows[0]);
  const find = (...opts: RegExp[]) => keys.find((k) => opts.some((o) => o.test(k)));
  const kName = find(/^(waypoint|name|stop|point|end ?point)/i, /name/i);
  const kLat = find(/^lat/i);
  const kLon = find(/^(lon|lng|long)/i);
  const kDesc = find(/desc|note|service/i);
  if (!kName || !kLat || !kLon) throw new Error('The CSV needs columns for name, lat and lon.');
  return rows
    .map((r) => ({ name: r[kName], lat: Number(r[kLat]), lon: Number(r[kLon]), desc: kDesc ? r[kDesc] : '' }))
    .filter((w) => w.name && !Number.isNaN(w.lat) && !Number.isNaN(w.lon) && !(w.lat === 0 && w.lon === 0));
}
