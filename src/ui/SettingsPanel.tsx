import { metresPerFlatKm } from '../engine/model';
import { stayPasses } from '../engine/places';
import type { Plan } from '../engine/planner';
import { int, km1 } from '../engine/format';
import { SERVICE_ICONS, SERVICE_KEYS, SERVICE_LABELS, type PlanSettings, type Trip } from '../engine/types';

interface Props {
  trip: Trip;
  plan: Plan;
  onChange: (fn: (t: Trip) => Trip) => void;
  onAddWaypoints: () => void;
  onFindPlaces: () => void;
  onCompletePlan: () => void;
  finding: string | null;
}

const ABILITY_LABELS: [number, string][] = [
  [0.75, 'Strong climber'],
  [0.95, 'A bit better than average'],
  [1.05, 'Average for your group'],
  [1.25, 'A bit slower on climbs'],
  [10, 'Slow climber'],
];

const STAR_OPTIONS: [number, string][] = [
  [0, 'Any rating'],
  [3, '3★ and up'],
  [3.5, '3.5★ and up'],
  [4, '4★ and up'],
  [4.5, '4.5★ and up'],
];
const REVIEW_OPTIONS: [number, string][] = [
  [0, 'Any number of reviews'],
  [10, '10+ reviews'],
  [25, '25+ reviews'],
  [50, '50+ reviews'],
  [100, '100+ reviews'],
  [250, '250+ reviews'],
];

function abilityLabel(v: number) {
  return ABILITY_LABELS.find(([max]) => v < max)![1];
}

export default function SettingsPanel({ trip, plan, onChange, onAddWaypoints, onFindPlaces, onCompletePlan, finding }: Props) {
  const s = trip.settings;
  const set = (patch: Partial<PlanSettings>) => onChange((t) => ({ ...t, settings: { ...t.settings, ...patch } }));
  const mPerKm = metresPerFlatKm(trip.model, s.climbAbility);
  const pinned = trip.days.some((d) => d.endKm != null);
  const hiddenStays = trip.stops.reduce((n, st) => n + (st.stays ?? []).filter((x) => !stayPasses(x, s)).length, 0);

  return (
    <div className="card settings">
      <label className="field">
        <span>Trip name</span>
        <input value={trip.name} onChange={(e) => onChange((t) => ({ ...t, name: e.target.value }))} />
      </label>
      <div className="summary">
        <div><b>{km1(plan.totalKm)}</b> km</div>
        <div><b>{int(plan.totalClimb)}</b> m climb</div>
        <div><b>{int(plan.totalEffort)}</b> effort km</div>
      </div>
      <label className="field">
        <span>Start date</span>
        <input type="date" value={s.startDate} onChange={(e) => set({ startDate: e.target.value })} />
      </label>
      <label className="field">
        <span>Distance per day <small>(effort km)</small></span>
        <div className="row">
          <input type="range" min={30} max={250} step={5} value={s.targetKm} onChange={(e) => set({ targetKm: Number(e.target.value) })} />
          <input className="num" type="number" min={10} max={400} value={s.targetKm} onChange={(e) => set({ targetKm: Number(e.target.value) || 100 })} />
        </div>
        <small className="hint">Your daily distance on flat ground. Climbing adds to it, so a hilly day ends sooner.</small>
      </label>
      <label className="field">
        <span>Number of riding days</span>
        <div className="row">
          <select value={s.dayCount == null ? 'auto' : 'fixed'} onChange={(e) => set({ dayCount: e.target.value === 'auto' ? null : plan.dayCount })}>
            <option value="auto">Work it out from the distance</option>
            <option value="fixed">Fixed number</option>
          </select>
          {s.dayCount != null && (
            <input className="num" type="number" min={1} max={120} value={s.dayCount} onChange={(e) => set({ dayCount: Math.max(1, Number(e.target.value) || 1) })} />
          )}
        </div>
        {s.dayCount == null && <small className="hint">{plan.dayCount} days at about {Math.round(plan.totalEffort / plan.dayCount)} effort km each.</small>}
      </label>
      <label className="field">
        <span>Climbing ability: <b>{s.climbAbility.toFixed(2)}</b> <small>({abilityLabel(s.climbAbility)})</small></span>
        <input type="range" min={0.5} max={1.6} step={0.05} value={s.climbAbility} onChange={(e) => set({ climbAbility: Number(e.target.value) })} />
        <div className="scale"><span>Strong</span><span>Average</span><span>Slow</span></div>
        <small className="hint">
          Right now, every {Math.round(mPerKm)} m climbed counts as 1 extra flat km
          ({km1(100 / mPerKm)} km per 100 m). 1.00 matches your past rides.
        </small>
      </label>
      <div className="field">
        <span>End each day where there is</span>
        <div className="chips">
          {SERVICE_KEYS.map((k) => (
            <label key={k} className={`chip ${s.endAt.includes(k) ? 'on' : ''}`}>
              <input
                type="checkbox"
                checked={s.endAt.includes(k)}
                onChange={(e) => set({ endAt: e.target.checked ? [...s.endAt, k] : s.endAt.filter((x) => x !== k) })}
              />
              {SERVICE_ICONS[k]} {SERVICE_LABELS[k]}
            </label>
          ))}
        </div>
        <small className="hint">
          {s.endAt.length
            ? 'Days only end at stops with any of these. If a gap is too long, the day is flagged in red.'
            : 'Nothing ticked: days end at any named stop.'}
        </small>
      </div>
      <div className="field">
        <span>Only show hotels with</span>
        <div className="row">
          <select value={s.minStars ?? 0} onChange={(e) => set({ minStars: Number(e.target.value) })} aria-label="Minimum Google rating">
            {STAR_OPTIONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
          <select value={s.minReviews ?? 0} onChange={(e) => set({ minReviews: Number(e.target.value) })} aria-label="Minimum number of Google reviews">
            {REVIEW_OPTIONS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </div>
        <small className="hint">
          {hiddenStays
            ? `${hiddenStays} hotel${hiddenStays > 1 ? 's' : ''} hidden. Campsites are always shown. If a day loses its bed, press "Find places to stay again" to search further out.`
            : 'Uses Google review stars and review counts. Campsites are always shown.'}
        </small>
      </div>
      <div className="btn-col">
        <button className="primary" disabled={!!finding} onClick={onFindPlaces}>
          {finding ? 'Working…' : 'Find places to stay again'}
        </button>
        <button disabled={!!finding} onClick={onCompletePlan} title="Looks up shops, water and road surfaces along every day. One request per day, so it takes a while.">
          Add resupply and road surface (slower)
        </button>
        <button onClick={onAddWaypoints}>Add stops from GPX or CSV</button>
        {pinned && (
          <button onClick={() => onChange((t) => ({ ...t, days: t.days.map((d) => ({ ...d, endKm: undefined })) }))}>
            Unpin all days and re-plan
          </button>
        )}
      </div>
    </div>
  );
}
