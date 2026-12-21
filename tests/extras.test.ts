import { describe, expect, it } from 'vitest';
import { buildProfile } from '../src/engine/geo';
import { parseTrackFile } from '../src/engine/parse';
import { ensureEnds, snapWaypoints } from '../src/engine/stops';
import { DEFAULT_MODEL } from '../src/engine/model';
import { planTrip } from '../src/engine/planner';
import { clock, dayLight, sunTimes } from '../src/engine/sun';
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
    // Calgary in late June has about 16.6 h of daylight; Bogotá about 11.9 h all year.
    expect(dayLight('2026-06-21', 51.05, -114.07, -6).hours).toBeCloseTo(16.6, 0);
    expect(dayLight('2026-12-21', 4.71, -74.07, -5).hours).toBeCloseTo(11.9, 0);
  });
});

describe('bail-outs', () => {
  const parsed = parseTrackFile(gpx(), 't.gpx');
  const p = buildProfile(parsed.points);
  const stops = ensureEnds(p, snapWaypoints(p, parsed.waypoints).stops);

  it('suggests an earlier place to stay as a bail-out', () => {
    const plan = planTrip(p, stops, { ...settings, dayCount: 1 }, [], DEFAULT_MODEL);
    expect(plan.days[0].bailout?.name).toBe('Midway Lodge');
    expect(plan.days[0].bailout!.savedKm).toBeCloseTo(75, 0);
  });
});
