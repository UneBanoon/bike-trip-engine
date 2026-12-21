import { pointAtKm } from './geo';
import type { Plan, PlannedDay } from './planner';
import { dayLight, offsetFromLon, type DayLight } from './sun';
import type { Trip } from './types';
import { pointKey, type DayWeather, type WeatherPoint } from './weather';

export interface DayExtras {
  light: DayLight;
  weather: DayWeather | null;
  highM: number; // highest point of the day
}

/** Where each riding day ends and on what date: the places the weather lookup needs. */
export function weatherPoints(trip: Trip, plan: Plan): WeatherPoint[] {
  return plan.days.map((d) => {
    const pt = pointAtKm(trip.profile, d.endKm);
    return { date: d.date, lat: pt.lat, lon: pt.lon };
  });
}

export function utcOffset(trip: Trip): number {
  return trip.weather?.utcOffsetH ?? offsetFromLon(trip.profile.lon[0]);
}

export function dayExtras(trip: Trip, plan: Plan): DayExtras[] {
  const pts = weatherPoints(trip, plan);
  const off = utcOffset(trip);
  const p = trip.profile;
  return plan.days.map((d: PlannedDay, i) => {
    let high = -Infinity;
    for (let k = 0; k < p.dist.length; k++) { const km = p.dist[k] / 1000; if (km >= d.startKm && km <= d.endKm && p.ele[k] > high) high = p.ele[k]; }
    return {
      light: dayLight(d.date, pts[i].lat, pts[i].lon, off, trip.settings.startTime, d.daySec),
      weather: trip.weather?.byKey[pointKey(pts[i])] ?? null,
      highM: Number.isFinite(high) ? high : 0,
    };
  });
}

/** True when some day has no weather yet (new dates or moved day ends). */
export function weatherMissing(trip: Trip, plan: Plan): boolean {
  return weatherPoints(trip, plan).some((pt) => !trip.weather?.byKey[pointKey(pt)]);
}
