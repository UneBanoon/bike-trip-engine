export const SERVICE_KEYS = ['water', 'grocery', 'restaurant', 'coffee', 'hotel', 'camp'] as const;
export type ServiceKey = (typeof SERVICE_KEYS)[number];
export type Services = Record<ServiceKey, boolean>;

export const SERVICE_LABELS: Record<ServiceKey, string> = {
  water: 'Water',
  grocery: 'Grocery',
  restaurant: 'Restaurant',
  coffee: 'Coffee',
  hotel: 'Hotel',
  camp: 'Camp',
};

export const SERVICE_ICONS: Record<ServiceKey, string> = {
  water: '💧',
  grocery: '🛒',
  restaurant: '🍴',
  coffee: '☕',
  hotel: '🛏️',
  camp: '⛺',
};

export interface RawPoint {
  lat: number;
  lon: number;
  ele: number | null;
  time?: number | null; // ms since epoch
  dist?: number | null; // device distance in m (TCX)
}

export interface RawWaypoint {
  name: string;
  lat: number;
  lon: number;
  desc?: string;
}

/** Route resampled at a fixed spacing. All arrays share an index. */
export interface Profile {
  step: number; // metres between points
  dist: number[]; // cumulative metres
  lat: number[];
  lon: number[];
  ele: number[];
  climb: number[]; // cumulative metres climbed
  descent: number[]; // cumulative metres descended (positive)
}

export interface Stop {
  id: string;
  name: string;
  km: number;
  lat: number;
  lon: number;
  services: Services;
  notes: string;
  offRouteKm?: number;
  isTown?: boolean; // named after an OpenStreetMap town or village
}

/** Time model: seconds = secPerKm*km + secPerClimbM*climb + secPerDescM*descent */
export interface SpeedModel {
  secPerKm: number;
  secPerClimbM: number;
  secPerDescM: number;
  source: string;
  samples?: number;
  r2?: number;
}

export interface PlanSettings {
  startDate: string; // yyyy-mm-dd
  targetKm: number; // target effort km per riding day
  dayCount: number | null; // null = auto from target
  climbAbility: number; // multiplier on climbing cost; 1 = calibrated average
  flatSpeedKmh: number; // moving speed on the flat
  breakPct: number; // extra % of ride time for stops
  endAt: ServiceKey[]; // a day should end at a stop with any of these
  v?: number; // settings version
  gravelPct?: number; // extra time on unpaved surfaces, % (default 15)
  altitude?: boolean; // slow down above 1,500 m (default on)
  maxHours?: number | null; // longest day you'll accept, incl. breaks
  maxClimb?: number | null; // most climbing you'll accept in a day (m)
  startTime?: string; // when you start riding, HH:MM (default 08:00)
}

export interface DayOverride {
  targetKm?: number;
  endKm?: number; // locked end position
  restAfter?: boolean;
  lodging?: string;
  notes?: string;
}

export interface Trip {
  id: string;
  name: string;
  createdAt: number;
  profile: Profile;
  stops: Stop[];
  settings: PlanSettings;
  days: DayOverride[];
  model: SpeedModel;
  surface?: number[]; // per profile point: 0 unknown, 1 paved, 2 unpaved
  weather?: import("./weather").TripWeather;
  checklist?: import("./checklist").Checklist;
  detailed?: [number, number][]; // km ranges already searched for stays, resupply and surface
}

export function noServices(): Services {
  return { water: false, grocery: false, restaurant: false, coffee: false, hotel: false, camp: false };
}

export function allServices(): Services {
  return { water: true, grocery: true, restaurant: true, coffee: true, hotel: true, camp: false };
}
