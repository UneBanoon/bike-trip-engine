import { describe, expect, it } from 'vitest';
import { defaultChecklist, planSuggestions, withSuggestions } from '../src/engine/checklist';
import type { DayExtras } from '../src/engine/extras';
import type { Plan, PlannedDay } from '../src/engine/planner';
import type { Trip } from '../src/engine/types';

const day = (i: number, camp: boolean): PlannedDay =>
  ({
    index: i + 1, date: `2027-07-0${i + 1}`, endName: `Town ${i}`, longestGapKm: i === 1 ? 80 : 20,
    endServices: { water: true, grocery: true, restaurant: false, coffee: false, hotel: !camp, camp },
  }) as unknown as PlannedDay;
const plan = { days: [day(0, true), day(1, false), day(2, false)] } as unknown as Plan;
const extras: DayExtras[] = [0, 1, 2].map((i) => ({
  light: { sunrise: 300, sunset: 1200, startMin: 480, finishMin: 1000, afterDark: false, spareMin: 200 },
  weather: { tmax: 25, tmin: i === 2 ? 3 : 12, rainMm: 1, rainyPct: 0.1, years: 3 },
  highM: i === 1 ? 3100 : 800,
}));

describe('checklists', () => {
  it('suggests gear from the plan, and only once', () => {
    const s = planSuggestions({} as Trip, plan, extras);
    const names = s.map((x) => x.item.name);
    expect(names).toContain('Sleeping bag');
    expect(names).toContain('Thermal base layer');
    expect(names.some((n) => n.startsWith('Altitude'))).toBe(true);
    expect(names.some((n) => n.startsWith('Extra water'))).toBe(true);
    expect(names).not.toContain('Rain jacket');
    const base = defaultChecklist(['DR', 'CB']);
    const once = withSuggestions(base, s);
    expect(once.items.length).toBeGreaterThan(base.items.length);
    const removed = { ...once, items: once.items.filter((i) => i.name !== 'Sleeping bag') };
    expect(withSuggestions(removed, planSuggestions({} as Trip, plan, extras))).toBe(removed);
  });
});
