import { buildProfile } from './engine/geo';
import { DEFAULT_MODEL, defaultFlatSpeed } from './engine/model';
import type { ParsedFile } from './engine/parse';
import { ensureEnds, newId, snapToRoute, snapWaypoints } from './engine/stops';
import type { PlanSettings, Trip } from './engine/types';

const KEY = 'bike-trip-engine.trips.v1';

export function loadTrips(): Trip[] {
  try {
    const raw = localStorage.getItem(KEY);
    const trips = raw ? (JSON.parse(raw) as Trip[]) : [];
    // Trips from the first version ended days anywhere; default them to places to stay.
    for (const t of trips) {
      const s = t.settings as typeof t.settings & { v?: number };
      if (!s.v) {
        if (!s.endAt.length) s.endAt = ['hotel', 'camp'];
        s.v = 2;
      }
      // Older trips drew stops at the real place, up to a few km off the line.
      if ((s.v ?? 0) < 3) {
        t.stops = t.stops.map((st) => snapToRoute(t.profile, st));
        s.v = 3;
      }
    }
    return trips;
  } catch {
    return [];
  }
}

/** Returns an error message if the browser refused to save. */
export function saveTrips(trips: Trip[]): string | null {
  try {
    localStorage.setItem(KEY, JSON.stringify(trips));
    return null;
  } catch {
    return 'Your browser storage is full, so the latest changes were not saved. Export the trip file to keep them, or delete an old trip.';
  }
}

export function defaultSettings(): PlanSettings {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return {
    startDate: d.toISOString().slice(0, 10),
    targetKm: 100,
    dayCount: null,
    climbAbility: 1,
    flatSpeedKmh: defaultFlatSpeed(DEFAULT_MODEL),
    breakPct: 25,
    endAt: ['hotel', 'camp'],
    v: 3,
  };
}

export function tripFromFile(parsed: ParsedFile): { trip: Trip; skipped: number } {
  // Very long routes use 100 m spacing to keep browser storage small.
  const rough = parsed.points.length > 1 ? parsed.points.length : 2;
  const profile = buildProfile(parsed.points, rough > 120000 ? 100 : 50);
  const step = profile.dist.at(-1)! > 2500000 ? 100 : 50;
  const p = step === profile.step ? profile : buildProfile(parsed.points, step);
  const { stops, skipped } = snapWaypoints(p, parsed.waypoints);
  return {
    trip: {
      id: newId('t'),
      name: parsed.name || 'New trip',
      createdAt: Date.now(),
      profile: p,
      stops: ensureEnds(p, stops),
      settings: defaultSettings(),
      days: [],
      model: DEFAULT_MODEL,
    },
    skipped: skipped.length,
  };
}
