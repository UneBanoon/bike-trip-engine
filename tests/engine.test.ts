import { describe, expect, it } from 'vitest';
import { buildProfile, between, totalKm } from '../src/engine/geo';
import { parseTrackFile, parseWaypointCsv } from '../src/engine/parse';
import { guessServices } from '../src/engine/services';
import { buildSegments, ensureEnds, snapWaypoints } from '../src/engine/stops';
import { DEFAULT_MODEL, effortKm, fitModel } from '../src/engine/model';
import { planTrip } from '../src/engine/planner';
import type { PlanSettings } from '../src/engine/types';
import type { OsmElement } from '../src/engine/places';

// A synthetic 200 km route heading north: flat for 100 km, then a 2,000 m
// climb over the next 50 km and a 2,000 m descent over the last 50 km.
function syntheticGpx() {
  const pts: string[] = [];
  for (let km = 0; km <= 200; km += 0.25) {
    const lat = 50 + km / 111.2;
    let ele = 100;
    if (km > 100 && km <= 150) ele = 100 + (km - 100) * 40;
    if (km > 150) ele = 2100 - (km - 150) * 40;
    pts.push(`<trkpt lat="${lat}" lon="-115"><ele>${ele}</ele></trkpt>`);
  }
  const wpts = [
    `<wpt lat="${50 + 60 / 111.2}" lon="-115.001"><name>[s] Townsville</name></wpt>`,
    `<wpt lat="${50 + 120 / 111.2}" lon="-115.001"><name>High Camp</name><desc>Campground with water</desc></wpt>`,
    `<wpt lat="51" lon="-118"><name>Far away</name></wpt>`,
  ];
  return `<?xml version="1.0"?><gpx><metadata><name>Test Route</name></metadata>${wpts.join('')}<trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`;
}

const settings: PlanSettings = {
  startDate: '2027-07-01',
  targetKm: 100,
  dayCount: null,
  climbAbility: 1,
  flatSpeedKmh: 25,
  breakPct: 20,
  endAt: [],
};

describe('route engine', () => {
  const parsed = parseTrackFile(syntheticGpx(), 'test.gpx');
  const profile = buildProfile(parsed.points);

  it('parses GPX and resamples at 50 m', () => {
    expect(parsed.name).toBe('Test Route');
    expect(parsed.waypoints).toHaveLength(3);
    expect(totalKm(profile)).toBeCloseTo(200, 0);
    expect(profile.dist[1]).toBe(50);
  });

  it('measures climb and descent', () => {
    const b = between(profile, 100, 150);
    expect(b.climb).toBeCloseTo(2000, -1);
    expect(between(profile, 150, 200).descent).toBeCloseTo(2000, -1);
  });

  it('snaps waypoints, skips far ones and reads services', () => {
    const { stops, skipped } = snapWaypoints(profile, parsed.waypoints);
    expect(skipped.map((s) => s.name)).toEqual(['Far away']);
    expect(stops[0].name).toBe('Townsville');
    expect(stops[0].km).toBeCloseTo(60, 0);
    expect(stops[0].services.hotel).toBe(true);
    expect(stops[1].services.camp).toBe(true);
    expect(stops[1].services.water).toBe(true);
    const all = ensureEnds(profile, stops);
    expect(all).toHaveLength(4);
    const seg = buildSegments(profile, all);
    expect(seg.map((s) => Math.round(s.km))).toEqual([60, 60, 80]);
  });

  it('treats a loop start and finish as two passes', () => {
    const loop = parseTrackFile(
      `<gpx><wpt lat="50" lon="-115"><name>Home</name></wpt><trk><trkseg>${Array.from({ length: 401 }, (_, i) => {
        const a = (i / 400) * 2 * Math.PI;
        return `<trkpt lat="${50 + 0.2 * Math.sin(a)}" lon="${-115 + 0.3 * (1 - Math.cos(a))}"><ele>0</ele></trkpt>`;
      }).join('')}</trkseg></trk></gpx>`,
    );
    const lp = buildProfile(loop.points);
    const { stops } = snapWaypoints(lp, loop.waypoints);
    expect(stops).toHaveLength(2);
    expect(stops[0].km).toBeCloseTo(0, 1);
    expect(stops[1].km).toBeCloseTo(totalKm(lp), 0);
  });

  it('counts climbing as extra effort, scaled by climbing ability', () => {
    const flat = effortKm(50, 0, 0, DEFAULT_MODEL, 1);
    const hilly = effortKm(50, 2000, 0, DEFAULT_MODEL, 1);
    const strong = effortKm(50, 2000, 0, DEFAULT_MODEL, 0.6);
    expect(flat).toBe(50);
    expect(hilly).toBeGreaterThan(100);
    expect(strong).toBeLessThan(hilly);
    expect(strong).toBeGreaterThan(flat);
  });

  it('gives hilly days fewer real km', () => {
    const { stops } = snapWaypoints(profile, parsed.waypoints);
    // ~245 effort km in total, so an 80 km target gives three days.
    const plan = planTrip(profile, ensureEnds(profile, stops), { ...settings, targetKm: 80 }, [], DEFAULT_MODEL);
    expect(plan.dayCount).toBe(3);
    const first = plan.days[0];
    const climbDay = plan.days.find((d) => d.climb > 1000)!;
    expect(climbDay.km / climbDay.effort).toBeLessThan(first.km / first.effort);
    for (const d of plan.days.slice(0, -1)) expect(Math.abs(d.effort - 80) / 80).toBeLessThan(0.3);
    expect(plan.days.at(-1)!.endKm).toBeCloseTo(totalKm(profile), 3);
  });

  it('keeps pinned day ends and honours fixed day count', () => {
    const plan = planTrip(profile, ensureEnds(profile, []), { ...settings, dayCount: 3 }, [{ endKm: 80 }], DEFAULT_MODEL);
    expect(plan.days).toHaveLength(3);
    expect(plan.days[0].endKm).toBeCloseTo(80, 3);
    expect(plan.days[0].locked).toBe(true);
  });

  it('prefers ending where the requested services are', () => {
    const { stops } = snapWaypoints(profile, parsed.waypoints);
    const plan = planTrip(profile, ensureEnds(profile, stops), { ...settings, targetKm: 65, endAt: ['hotel'] }, [], DEFAULT_MODEL);
    expect(plan.days[0].endName).toBe('Townsville');
  });

  it('adds rest days to the calendar', () => {
    const plan = planTrip(profile, ensureEnds(profile, []), { ...settings, dayCount: 3 }, [{ restAfter: true }], DEFAULT_MODEL);
    expect(plan.days.map((d) => d.date)).toEqual(['2027-07-01', '2027-07-03', '2027-07-04']);
  });

  it('recovers a known speed model from synthetic bins', () => {
    const bins = Array.from({ length: 200 }, (_, i) => {
      const climb = (i % 10) * 15;
      const descent = ((i * 7) % 10) * 12;
      return { km: 1, climb, descent, sec: 130 + 3.5 * climb - 0.5 * descent };
    });
    const m = fitModel(bins, 'test');
    expect(m.secPerKm).toBeCloseTo(130, 3);
    expect(m.secPerClimbM).toBeCloseTo(3.5, 3);
  });

  it('reads waypoint CSVs like Tree_to_Sea_Waypoints.csv', () => {
    const w = parseWaypointCsv('\uFEFFWaypoint,lat,lon\n[s] Comox Ferry (northbound),49.74,-124.92\nAtluck Lake,50.22,-126.92\n');
    expect(w).toHaveLength(2);
    expect(guessServices(w[0].name).grocery).toBe(true);
  });
});

describe('OpenStreetMap places', () => {
  const profile = buildProfile(parseTrackFile(syntheticGpx()).points);
  const at = (km: number, off = 0.004) => ({ lat: 50 + km / 111.2, lon: -115 + off });

  it('turns towns, lodging and campsites into stops with services', async () => {
    const { placesToStops, mergeStops } = await import('../src/engine/places');
    const els: OsmElement[] = [
      { type: 'node', id: 1, ...at(40), tags: { place: 'town', name: 'Hilltown' } },
      { type: 'node', id: 2, ...at(40.5), tags: { tourism: 'hotel', name: 'Hilltown Inn' } },
      { type: 'way', id: 3, center: at(120), tags: { tourism: 'camp_site', name: 'Summit Camp', drinking_water: 'yes' } },
      { type: 'node', id: 4, ...at(170), tags: { place: 'hamlet', name: 'Nowhere' } },
      { type: 'node', id: 5, ...at(90), tags: { amenity: 'drinking_water' } },
      { type: 'node', id: 6, ...at(40, 0.5), tags: { tourism: 'hotel', name: 'Too far' } },
    ];
    const stops = placesToStops(profile, els);
    expect(stops.map((s) => s.name)).toEqual(['Hilltown', 'Water', 'Summit Camp', 'Nowhere']);
    expect(stops[0].services.hotel).toBe(true);
    expect(stops[0].notes).toContain('Hilltown Inn');
    expect(stops[1].services.water).toBe(true);
    expect(stops[2].services.camp && stops[2].services.water).toBe(true);
    expect(stops[3].services.hotel || stops[3].services.camp).toBe(false);

    const merged = mergeStops(profile, ensureEnds(profile, []), stops);
    expect(merged.added).toBe(4);
    const plan = planTrip(profile, merged.stops, { ...settings, dayCount: 3, endAt: ['hotel', 'camp'] }, [], DEFAULT_MODEL);
    for (const d of plan.days) expect(d.sleepOk).toBe(true);
    expect(plan.days.slice(0, -1).map((d) => d.endName)).toEqual(['Hilltown', 'Summit Camp']);
  });

  it('splits long routes into query chunks', async () => {
    const { routeChunks, overpassQuery } = await import('../src/engine/places');
    const chunks = routeChunks(profile, 1.5, 50);
    expect(chunks.length).toBeGreaterThanOrEqual(4);
    expect(chunks.length).toBeLessThanOrEqual(5);
    expect(overpassQuery(chunks[0])).toContain('around:3000,');
    expect(overpassQuery(chunks[0], 'towns')).not.toContain('tourism');
    expect(routeChunks(profile, 1, 60, 50, 80)).toHaveLength(1);
  });
});

describe('Overpass error pages', () => {
  it('pulls the message out of an HTML error page', async () => {
    const { overpassErrorText } = await import('../src/engine/places');
    const html = '<?xml version="1.0"?><html><body><p><strong style="color:#FF0000">Error</strong>: runtime error: Query timed out in "query" at line 3 after 61 seconds.</p></body></html>';
    expect(overpassErrorText(html)).toContain('Query timed out');
  });
});

describe('road surface', () => {
  it('classifies OSM ways and matches them to the route', async () => {
    const { classifyWay, matchSurface, surfaceShare } = await import('../src/engine/surface');
    expect(classifyWay({ highway: 'track' })).toBe(2);
    expect(classifyWay({ highway: 'primary' })).toBe(1);
    expect(classifyWay({ highway: 'unclassified', surface: 'gravel' })).toBe(2);
    expect(classifyWay({ highway: 'unclassified' })).toBe(0);
    const profile = buildProfile(parseTrackFile(syntheticGpx()).points);
    const lat = (km: number) => 50 + km / 111.2;
    const ways = [
      { cls: 1 as const, pts: [{ lat: lat(0), lon: -115.0001 }, { lat: lat(100), lon: -115.0001 }] },
      { cls: 2 as const, pts: [{ lat: lat(100), lon: -115.0001 }, { lat: lat(200), lon: -115.0001 }] },
    ];
    const surf = matchSurface(profile, ways, 0, 200);
    const sh = surfaceShare(profile, surf, 0, 200);
    expect(sh.paved).toBeCloseTo(0.5, 1);
    expect(sh.unpaved).toBeCloseTo(0.5, 1);
    // Gravel makes the unpaved half count for more effort.
    const flat = planTrip(profile, ensureEnds(profile, []), { ...settings, dayCount: 1 }, [], DEFAULT_MODEL);
    const rough = planTrip(profile, ensureEnds(profile, []), { ...settings, dayCount: 1, gravelPct: 20 }, [], DEFAULT_MODEL, surf);
    expect(rough.totalEffort - flat.totalEffort).toBeCloseTo(20, 0);
    expect(rough.days[0].pavedPct).toBeCloseTo(0.5, 1);
  });
});

describe('day-end search', () => {
  it('builds one query covering every window', async () => {
    const { endsQuery } = await import('../src/engine/places');
    const q = endsQuery(['50,-115,50.1,-115', '51,-115,51.1,-115']);
    expect(q.match(/tourism~/g)).toHaveLength(2);
    expect(q.match(/place~/g)).toHaveLength(2);
    expect(q).not.toContain('highway');
  });
});

describe('stops on the route', () => {
  it('puts OpenStreetMap places on the line and notes how far off they are', async () => {
    const { placesToStops } = await import('../src/engine/places');
    const { haversine, pointAtKm } = await import('../src/engine/geo');
    const parsed = parseTrackFile(syntheticGpx(), 'test.gpx');
    const p = buildProfile(parsed.points);
    const lat = 50 + 40 / 111.2;
    const stops = placesToStops(p, [{ type: 'node', id: 1, lat, lon: -115.02, tags: { tourism: 'hotel', name: 'Off Hotel' } }]);
    expect(stops).toHaveLength(1);
    const pt = pointAtKm(p, stops[0].km);
    expect(haversine(stops[0].lat, stops[0].lon, pt.lat, pt.lon)).toBeLessThan(1);
    expect(stops[0].offRouteKm).toBeCloseTo(1.4, 0);
    const wp = snapWaypoints(p, parsed.waypoints).stops[0];
    expect(wp.lon).toBeCloseTo(-115, 6);
  });
});
