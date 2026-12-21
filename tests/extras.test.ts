import { describe, expect, it } from 'vitest';
import { buildProfile } from '../src/engine/geo';
import { parseTrackFile } from '../src/engine/parse';
import { ensureEnds, snapWaypoints } from '../src/engine/stops';
import { DEFAULT_MODEL } from '../src/engine/model';
import { planTrip, routeEffort } from '../src/engine/planner';
import { clock, sunTimes } from '../src/engine/sun';
import { fetchTripWeather, pointKey, sampleYears } from '../src/engine/weather';
import type { PlanSettings } from '../src/engine/types';

function gpx(highEle = 2100) {
  const pts: string[] = [];
  for (let km = 0; km <= 200; km += 0.25) {
    let ele = 100;
    if (km > 100 && km <= 150) ele = 100 + ((km - 100) * (highEle - 100)) / 50;
    if (km > 150) ele = highEle - ((km - 150) * (highEle - 100)) / 50;
    pts.push(`<trkpt lat="${50 + km / 111.2}" lon="-115"><ele>${ele}</ele></trkpt>`);
  }
  const w = [
    `<wpt lat="${50 + 60 / 111.2}" lon="-115.001"><name>[s] Townsville</name></wpt>`,
    `<wpt lat="${50 + 125 / 111.2}" lon="-115.001"><name>[s] Midway Lodge</name></wpt>`,
  ];
  return `<?xml version="1.0"?><gpx>${w.join('')}<trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`;
}

const settings: PlanSettings = { startDate: '2027-07-01', targetKm: 100, dayCount: null, climbAbility: 1, flatSpeedKmh: 25, breakPct: 20, endAt: [] };

describe('daylight', () => {
  it('matches published sunrise and sunset times', () => {
    // Bogotá, 21 Dec: about 5:57 and 17:52 (UTC-5)
    const b = sunTimes('2026-12-21', 4.71, -74.07, -5);
    expect(Math.abs(b.sunrise! - (5 * 60 + 57))).toBeLessThan(6);
    expect(Math.abs(b.sunset! - (17 * 60 + 52))).toBeLessThan(6);
    // Calgary, 21 Jun: about 5:20 and 21:58 (UTC-6)
    const c = sunTimes('2026-06-21', 51.05, -114.07, -6);
    expect(Math.abs(c.sunrise! - (5 * 60 + 20))).toBeLessThan(6);
    expect(Math.abs(c.sunset! - (21 * 60 + 58))).toBeLessThan(6);
    expect(clock(c.sunset)).toMatch(/^21:5\d$/);
  });
});

describe('limits, bail-outs and altitude', () => {
  const parsed = parseTrackFile(gpx(), 't.gpx');
  const p = buildProfile(parsed.points);
  const stops = ensureEnds(p, snapWaypoints(p, parsed.waypoints).stops);

  it('keeps days under a climb limit', () => {
    const free = planTrip(p, stops, { ...settings, targetKm: 150 }, [], DEFAULT_MODEL);
    const capped = planTrip(p, stops, { ...settings, targetKm: 150, maxClimb: 700 }, [], DEFAULT_MODEL);
    expect(Math.max(...free.days.map((d) => d.climb))).toBeGreaterThan(700);
    expect(capped.days.every((d) => d.overLimit.length === 0)).toBe(true);
    expect(Math.max(...capped.days.map((d) => d.climb))).toBeLessThanOrEqual(750);
  });

  it('flags a day that cannot meet the hours limit', () => {
    const plan = planTrip(p, stops, { ...settings, dayCount: 1, maxHours: 4 }, [], DEFAULT_MODEL);
    expect(plan.days[0].overLimit).toContain('hours');
  });

  it('suggests an earlier place to stay as a bail-out', () => {
    const plan = planTrip(p, stops, { ...settings, dayCount: 1 }, [], DEFAULT_MODEL);
    expect(plan.days[0].bailout?.name).toBe('Midway Lodge');
    expect(plan.days[0].bailout!.savedKm).toBeCloseTo(75, 0);
  });

  it('makes climbing at altitude cost more', () => {
    const lowP = buildProfile(parseTrackFile(gpx(1400), 'l.gpx').points);
    const highParsed = parseTrackFile(gpx(1400).replace(/<ele>([\d.]+)<\/ele>/g, (_, e) => `<ele>${Number(e) + 2500}</ele>`), 'h.gpx');
    const highP = buildProfile(highParsed.points);
    const low = routeEffort(lowP, DEFAULT_MODEL, 1);
    const high = routeEffort(highP, DEFAULT_MODEL, 1);
    expect(high).toBeGreaterThan(low * 1.1);
    expect(routeEffort(highP, DEFAULT_MODEL, 1, undefined, 0, false)).toBeCloseTo(low, 0);
  });
});

describe('weather', () => {
  it('averages the same dates over recent years', async () => {
    const points = [
      { date: '2027-07-01', lat: 50, lon: -115 },
      { date: '2027-07-02', lat: 50.5, lon: -115 },
    ];
    const years = sampleYears(points, new Date('2027-01-10'));
    expect(years).toEqual([-1, -2, -3]);
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(url);
      const y = /start_date=(\d{4})/.exec(url)![1];
      const loc = (rain: number) => ({
        utc_offset_seconds: -21600,
        daily: { time: [`${y}-07-01`, `${y}-07-02`], temperature_2m_max: [24, 26], temperature_2m_min: [8, 10], precipitation_sum: [rain, 0] },
      });
      return new Response(JSON.stringify([loc(y === '2026' ? 5 : 0), loc(0)]), { status: 200 });
    }) as typeof fetch;
    const w = await fetchTripWeather(points, fake);
    expect(urls).toHaveLength(3);
    expect(w.utcOffsetH).toBe(-6);
    const d1 = w.byKey[pointKey(points[0])];
    expect(d1.tmax).toBe(24);
    expect(d1.rainyPct).toBeCloseTo(1 / 3);
    expect(w.byKey[pointKey(points[1])].tmin).toBe(10);
  });
});
