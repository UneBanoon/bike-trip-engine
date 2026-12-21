/**
 * Sunrise and sunset from the NOAA solar position equations.
 * Times are minutes after local midnight, using a fixed UTC offset in hours.
 */
const rad = Math.PI / 180;

export interface SunTimes {
  sunrise: number | null; // null when the sun never rises or never sets that day
  sunset: number | null;
}

export function sunTimes(dateIso: string, lat: number, lon: number, utcOffsetH: number): SunTimes {
  const d = new Date(dateIso + 'T12:00:00Z');
  const start = Date.UTC(d.getUTCFullYear(), 0, 0);
  const doy = Math.floor((d.getTime() - start) / 86400000);
  const g = ((2 * Math.PI) / 365) * (doy - 1);
  const eqTime =
    229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl =
    0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const cosH = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl);
  if (cosH > 1 || cosH < -1) return { sunrise: null, sunset: null };
  const ha = Math.acos(cosH) / rad;
  const noon = 720 - 4 * lon - eqTime + utcOffsetH * 60;
  return { sunrise: noon - 4 * ha, sunset: noon + 4 * ha };
}

/** A rough UTC offset from longitude (time zones roughly follow 15° bands). */
export function offsetFromLon(lon: number): number {
  return Math.round(lon / 15);
}

export function parseClock(t: string | undefined, fallback = 8 * 60): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(t ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
}

export function clock(min: number | null): string {
  if (min == null) return '–';
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
}

export interface DayLight {
  sunrise: number | null;
  sunset: number | null;
  hours: number | null; // daylight hours; null in polar day or night
}

/** Sunrise, sunset and hours of daylight at a place on a date. */
export function dayLight(dateIso: string, lat: number, lon: number, utcOffsetH: number): DayLight {
  const { sunrise, sunset } = sunTimes(dateIso, lat, lon, utcOffsetH);
  return { sunrise, sunset, hours: sunrise == null || sunset == null ? null : (sunset - sunrise) / 60 };
}

/** "11 h 52 min" */
export function hoursText(hours: number | null): string {
  if (hours == null) return '–';
  let h = Math.floor(hours);
  let m = Math.round((hours - h) * 60);
  if (m === 60) {
    h++;
    m = 0;
  }
  return `${h} h ${String(m).padStart(2, '0')} min`;
}
