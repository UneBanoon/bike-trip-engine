import { metresPerFlatKm } from '../engine/model';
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
  onWeather: () => void;
  weatherMissing: boolean;
  finding: string | null;
}

const ABILITY_LABELS: [number, string][] = [
  [0.75, 'Strong climber'],
  [0.95, 'A bit better than average'],
  [1.05, 'Average for your group'],
  [1.25, 'A bit slower on climbs'],
  [10, 'Slow climber'],
];

function abilityLabel(v: number) {
  return ABILITY_LABELS.find(([max]) => v < max)![1];
}

export default function SettingsPanel({ trip, plan, onChange, onAddWaypoints, onFindPlaces, onCompletePlan, onWeather, weatherMissing, finding }: Props) {
  const s = trip.settings;
  const set = (patch: Partial<PlanSettings>) => onChange((t) => ({ ...t, settings: { ...t.settings, ...patch } }));
  const mPerKm = metresPerFlatKm(trip.model, s.climbAbility);
  const pinned = trip.days.some((d) => d.endKm != null);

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
      <div className="row two">
        <label className="field">
          <span>Flat speed <small>(km/h)</small></span>
          <input type="number" step={0.5} min={5} max={45} value={s.flatSpeedKmh} onChange={(e) => set({ flatSpeedKmh: Number(e.target.value) || 20 })} />
        </label>
        <label className="field">
          <span>Breaks <small>(% of ride)</small></span>
          <input type="number" step={5} min={0} max={200} value={s.breakPct} onChange={(e) => set({ breakPct: Number(e.target.value) || 0 })} />
        </label>
      </div>
      <label className="field">
        <span>Gravel slows me by <small>(% extra time on unpaved roads)</small></span>
        <input type="number" min={0} max={100} step={5} value={s.gravelPct ?? 15} onChange={(e) => set({ gravelPct: Math.max(0, Number(e.target.value) || 0) })} />
        {trip.surface ? null : <small className="hint">Road surfaces are filled in when you complete the plan.</small>}
      </label>
      <div className="field">
        <span>Daily limits <small>(leave blank for none)</small></span>
        <div className="limits">
          <label>
            Set off at
            <input type="time" value={s.startTime ?? '08:00'} onChange={(e) => set({ startTime: e.target.value || '08:00' })} />
          </label>
          <label>
            Max hours a day
            <input type="number" min={2} max={16} step={0.5} placeholder="none" value={s.maxHours ?? ''} onChange={(e) => set({ maxHours: Number(e.target.value) || undefined })} />
          </label>
          <label>
            Max climb a day (m)
            <input type="number" min={200} step={100} placeholder="none" value={s.maxClimb ?? ''} onChange={(e) => set({ maxClimb: Number(e.target.value) || undefined })} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={s.altitude ?? true} onChange={(e) => set({ altitude: e.target.checked })} />
          Slow down at altitude <small>(about 7% more effort per 1,000 m above 1,500 m)</small>
        </label>
        <small className="hint">Hours include breaks. Days that finish after sunset are flagged.</small>
      </div>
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
      <div className="btn-col">
        <button className="primary" disabled={!!finding} onClick={onCompletePlan}>
          {finding ?? 'Complete the plan: stays, resupply, surface'}
        </button>
        <button disabled={!!finding} onClick={onWeather}>
          {weatherMissing ? 'Look up typical weather' : 'Refresh typical weather'}
        </button>
        <button disabled={!!finding} onClick={onFindPlaces}>Find towns along the route again</button>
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
