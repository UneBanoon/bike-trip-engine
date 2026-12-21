import type { DayExtras } from './extras';
import type { Plan } from './planner';
import type { Trip } from './types';

export interface CheckItem {
  id: string;
  section: 'packing' | 'todo';
  category: string;
  name: string;
  qty?: string;
  shared?: boolean; // one per group instead of one per rider
  notes?: string;
  why?: string; // why the app suggested it, for items added from the plan
  done: Record<string, boolean>; // by rider
}

export interface Checklist {
  riders: string[];
  items: CheckItem[];
  autoKeys?: string[]; // plan-based suggestions already offered, so deleting one sticks
  booked?: Record<string, boolean>; // nights marked as booked, by bookingKey()
}

/** A night is the same booking while its date and place stay the same. */
export function bookingKey(date: string, place: string): string {
  return `${date}|${place}`;
}

type Seed = [category: string, name: string, qty?: string, notes?: string];

/** A general bikepacking kit, from the master packing list. */
const PERSONAL: Seed[] = [
  ['Tools and bike', 'Tubes', '2'],
  ['Tools and bike', 'Patch kit', '1'],
  ['Tools and bike', 'Tire boot', '1'],
  ['Tools and bike', 'Tubeless plugs', '3'],
  ['Tools and bike', 'Multitool with chain breaker', '1'],
  ['Tools and bike', 'Bike lights, front and rear', '1'],
  ['Tools and bike', 'Head unit with routes loaded', '1'],
  ['Tools and bike', 'Water bottles', '2'],
  ['Tools and bike', 'Voile straps', '2'],
  ['Gear', 'Phone', '1'],
  ['Gear', 'Wallet and cash', '1'],
  ['Gear', 'USB power pack', '1'],
  ['Gear', 'Charging cables', '1'],
  ['Gear', 'Emergency blanket', '1'],
  ['Gear', 'Sunscreen', '1'],
  ['Cycling clothing', 'Bibs', '2'],
  ['Cycling clothing', 'Cycling socks', '2'],
  ['Cycling clothing', 'Cycling shoes', '1'],
  ['Cycling clothing', 'Jerseys', '2'],
  ['Cycling clothing', 'Arm warmers', '1'],
  ['Cycling clothing', 'Knee warmers', '1'],
  ['Cycling clothing', 'Wind jacket', '1'],
  ['Cycling clothing', 'Gloves', '2', 'One light, one warm'],
  ['Cycling clothing', 'Buff', '1'],
  ['Cycling clothing', 'Helmet', '1'],
  ['Cycling clothing', 'Sunglasses', '1'],
  ['Street clothing', 'Light shoes or sandals', '1'],
  ['Street clothing', 'Socks', '2'],
  ['Street clothing', 'Underwear', '2'],
  ['Street clothing', 'Shorts or pants', '1'],
  ['Street clothing', 'T-shirt', '1'],
  ['Street clothing', 'Warm jacket', '1'],
  ['Toiletries', 'Toothbrush, toothpaste, floss', '1'],
  ['Toiletries', 'Chamois cream', '1'],
  ['Toiletries', 'Meds and first aid basics', '1'],
  ['Toiletries', 'Earplugs', '1'],
  ['Toiletries', 'Hand sanitizer and wipes', '1'],
];

const SHARED: Seed[] = [
  ['Shared tools', 'Pump', '1'],
  ['Shared tools', 'Tire levers', '2'],
  ['Shared tools', 'Chain lube', '1'],
  ['Shared tools', 'Duct tape', '1 small roll'],
  ['Shared tools', 'Cable ties', '10'],
  ['Shared tools', 'Spare derailleur hanger and shift cable', '1'],
  ['Shared tools', 'Knife or Leatherman', '1'],
  ['Shared gear', 'First-aid kit', '1'],
  ['Shared gear', 'Water filter', '1'],
];

const TODO: Seed[] = [
  ['Before the trip', 'Finalize the route'],
  ['Before the trip', 'Load routes and maps into head units and phones'],
  ['Before the trip', 'Book places to stay where there are few options'],
  ['Before the trip', 'Test pack the bike'],
  ['Before the trip', 'Service the bike: tires, brakes, chain'],
  ['Before the trip', 'Share the itinerary with someone at home'],
];

let seq = 0;
const newId = () => `c${Date.now().toString(36)}${(seq++).toString(36)}`;

function item(section: CheckItem['section'], [category, name, qty, notes]: Seed, shared = false, why?: string): CheckItem {
  return { id: newId(), section, category, name, qty, notes, shared, why, done: {} };
}

export function defaultChecklist(riders = ['Me']): Checklist {
  return {
    riders,
    items: [
      ...PERSONAL.map((s) => item('packing', s)),
      ...SHARED.map((s) => item('packing', s, true)),
      ...TODO.map((s) => item('todo', s, true)),
    ],
    autoKeys: [],
  };
}

/** Suggestions that follow from the plan: weather, camping nights, altitude, long dry stretches, bookings. */
export function planSuggestions(trip: Trip, plan: Plan, extras: DayExtras[]): { key: string; item: CheckItem }[] {
  const out: { key: string; item: CheckItem }[] = [];
  const add = (key: string, section: CheckItem['section'], seed: Seed, shared: boolean, why: string) =>
    out.push({ key, item: item(section, seed, shared, why) });
  const days = plan.days;
  const last = days.length - 1;

  const campNights = days.filter((d, i) => i < last && d.endServices.camp && !d.endServices.hotel).length;
  if (campNights > 0) {
    const why = `${campNights} night${campNights > 1 ? 's' : ''} where the only listed bed is a campsite`;
    add('camp', 'packing', ['Camping', 'Tent or bivy', '1'], false, why);
    add('camp', 'packing', ['Camping', 'Sleeping bag', '1'], false, why);
    add('camp', 'packing', ['Camping', 'Sleeping pad', '1'], false, why);
    add('camp', 'packing', ['Camping', 'Headlamp', '1'], false, why);
    add('camp-stove', 'packing', ['Shared gear', 'Stove, fuel and pot', '1'], true, why);
  }

  const wx = extras.map((x) => x.weather).filter((w): w is NonNullable<typeof w> => !!w);
  if (wx.length) {
    const cold = Math.min(...wx.map((w) => w.tmin));
    const hot = Math.max(...wx.map((w) => w.tmax));
    const wet = Math.max(...wx.map((w) => w.rainyPct));
    if (cold < 8) {
      const why = `Nights as cold as ${Math.round(cold)}°C on these dates`;
      add('cold', 'packing', ['Cycling clothing', 'Thermal base layer', '1'], false, why);
      add('cold', 'packing', ['Cycling clothing', 'Toque that fits under the helmet', '1'], false, why);
      add('cold', 'packing', ['Cycling clothing', 'Tights or leg warmers', '1'], false, why);
    }
    if (cold < 0) add('freeze', 'packing', ['Cycling clothing', 'Winter gloves and shoe covers', '1'], false, `Below freezing on some nights (${Math.round(cold)}°C)`);
    if (wet >= 0.3) {
      const why = `Rain on up to ${Math.round(wet * 100)}% of years on some days`;
      add('rain', 'packing', ['Cycling clothing', 'Rain jacket', '1'], false, why);
      add('rain', 'packing', ['Gear', 'Dry bags for sleeping kit and electronics', '2'], false, why);
    }
    if (hot >= 30) add('hot', 'packing', ['Tools and bike', 'Extra water bottle or bladder', '1'], false, `Days up to ${Math.round(hot)}°C`);
  }

  const high = Math.max(0, ...extras.map((x) => x.highM));
  if (high >= 2500) {
    add('alt', 'packing', ['Toiletries', 'Altitude sickness meds (ask a doctor)', '1'], false, `The route goes up to ${Math.round(high)} m`);
    add('alt', 'todo', ['Before the trip', 'Plan an easy first day or two to acclimatize'], true, `The route goes up to ${Math.round(high)} m`);
  }

  const gap = Math.max(0, ...days.map((d) => d.longestGapKm));
  if (gap > 60) {
    add('dry', 'packing', ['Tools and bike', 'Extra water capacity (2 L or more)', '1'], false, `${Math.round(gap)} km with no water or food listed`);
    add('dry-food', 'packing', ['Gear', 'Emergency food for a day', '1'], false, `${Math.round(gap)} km with no water or food listed`);
  }

  if (extras.some((x) => x.light.afterDark)) {
    add('dark', 'packing', ['Tools and bike', 'Bright front light with a full charge plan', '1'], false, 'Some days finish after dark');
  }

  return out;
}

/** Add plan suggestions not offered before. Returns the same object when nothing changes. */
export function withSuggestions(list: Checklist, suggestions: { key: string; item: CheckItem }[]): Checklist {
  const seen = new Set(list.autoKeys ?? []);
  const fresh = suggestions.filter((s) => !seen.has(s.key));
  if (!fresh.length) return list;
  const names = new Set(list.items.map((i) => `${i.section}|${i.name.toLowerCase()}`));
  const items = [...list.items];
  for (const s of fresh) {
    const k = `${s.item.section}|${s.item.name.toLowerCase()}`;
    if (!names.has(k)) {
      items.push(s.item);
      names.add(k);
    }
  }
  return { ...list, items, autoKeys: [...seen, ...fresh.map((s) => s.key)] };
}
