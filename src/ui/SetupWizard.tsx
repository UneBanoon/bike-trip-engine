import { useMemo, useState } from 'react';
import { int, km1 } from '../engine/format';
import { totalKm } from '../engine/geo';
import { routeEffort } from '../engine/planner';
import type { ServiceKey, Trip } from '../engine/types';
import ProfileChart from './ProfileChart';

export interface SetupResult {
  name: string;
  startDate: string;
  ridingDays: number;
  restDays: number;
  targetKm: number;
  climbAbility: number;
  endAt: ServiceKey[];
  useWaypoints: boolean;
}

interface Props {
  trip: Trip; // freshly parsed, not yet saved
  waypointCount: number;
  onDone: (r: SetupResult) => void;
  onCancel: () => void;
}

const SLEEP: { key: string; label: string; endAt: ServiceKey[] }[] = [
  { key: 'either', label: '🛏️ ⛺ Hotel or campsite', endAt: ['hotel', 'camp'] },
  { key: 'hotel', label: '🛏️ Hotels only', endAt: ['hotel'] },
  { key: 'camp', label: '⛺ Camping only', endAt: ['camp'] },
];

export default function SetupWizard({ trip, waypointCount, onDone, onCancel }: Props) {
  const [name, setName] = useState(trip.name);
  const [startDate, setStartDate] = useState(trip.settings.startDate);
  const [days, setDays] = useState(7);
  const [rest, setRest] = useState(0);
  const [perDay, setPerDay] = useState(100);
  const [ability, setAbility] = useState(1);
  const [sleep, setSleep] = useState('either');
  const [useWp, setUseWp] = useState(false);
  const [mode, setMode] = useState<'fit' | 'mine'>('fit');

  const km = totalKm(trip.profile);
  const climb = trip.profile.climb.at(-1)!;
  const effort = useMemo(() => routeEffort(trip.profile, trip.model, ability), [trip, ability]);
  const riding = Math.max(1, days - rest);
  const fitPerDay = effort / riding;
  const myDays = Math.max(1, Math.round(effort / Math.max(10, perDay)));
  const ratio = fitPerDay / perDay;
  const verdict =
    ratio > 1.15
      ? { kind: 'warn', text: `To finish in ${riding} riding days you'd average about ${Math.round(fitPerDay)} effort km a day, which is more than your ${perDay}. Add a day or two, or accept longer days.` }
      : ratio < 0.8
        ? { kind: 'ok', text: `You have time to spare. At your ${perDay} km a day you'd finish in about ${myDays} riding days, so you could ride shorter days or keep spare days.` }
        : { kind: 'ok', text: `That fits well: about ${Math.round(fitPerDay)} effort km a day against your ${perDay}.` };

  const ridingDays = mode === 'fit' ? riding : myDays;
  const target = mode === 'fit' ? Math.round(fitPerDay) : perDay;

  return (
    <div className="wizard-backdrop">
      <div className="wizard">
        <div className="wizard-head">
          <div>
            <div className="eyebrow">New trip · step 2 of 2</div>
            <h2>Tell me about the trip</h2>
          </div>
          <button className="link" onClick={onCancel}>Cancel</button>
        </div>

        <div className="wizard-route">
          <div className="route-stats">
            <div><b>{km1(km)}</b><span>km</span></div>
            <div><b>{int(climb)}</b><span>m climbing</span></div>
            <div><b>{int(effort)}</b><span>effort km</span></div>
          </div>
          <ProfileChart trip={trip} plan={{ days: [], totalKm: km, totalClimb: climb, totalEffort: effort, dayCount: 0 }} selectedDay={null} onSelectDay={() => {}} height={90} compact />
        </div>

        <div className="wizard-grid">
          <label className="field">
            <span>Trip name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span>Start date</span>
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <label className="field">
            <span>Days you have for the ride</span>
            <input type="number" min={1} max={120} value={days} onChange={(e) => setDays(Math.max(1, Number(e.target.value) || 1))} />
          </label>
          <label className="field">
            <span>Rest days within that</span>
            <input type="number" min={0} max={Math.max(0, days - 1)} value={rest} onChange={(e) => setRest(Math.min(days - 1, Math.max(0, Number(e.target.value) || 0)))} />
          </label>
          <label className="field">
            <span>Distance you like to ride per day <small>(km on flat ground)</small></span>
            <div className="row">
              <input type="range" min={30} max={250} step={5} value={perDay} onChange={(e) => setPerDay(Number(e.target.value))} />
              <input className="num" type="number" value={perDay} onChange={(e) => setPerDay(Math.max(10, Number(e.target.value) || 100))} />
            </div>
          </label>
          <label className="field">
            <span>Climbing ability: <b>{ability.toFixed(2)}</b></span>
            <input type="range" min={0.5} max={1.6} step={0.05} value={ability} onChange={(e) => setAbility(Number(e.target.value))} />
            <div className="scale"><span>Strong</span><span>Average (your past rides)</span><span>Slow</span></div>
          </label>
        </div>

        <div className="field">
          <span>Where do you want to sleep?</span>
          <div className="chips">
            {SLEEP.map((o) => (
              <label key={o.key} className={`chip ${sleep === o.key ? 'on' : ''}`}>
                <input type="radio" name="sleep" checked={sleep === o.key} onChange={() => setSleep(o.key)} />
                {o.label}
              </label>
            ))}
          </div>
        </div>

        <div className={`verdict ${verdict.kind}`}>{verdict.text}</div>
        <div className="fit-options">
          <label className={`fit ${mode === 'fit' ? 'on' : ''}`}>
            <input type="radio" checked={mode === 'fit'} onChange={() => setMode('fit')} />
            <b>Use my {riding} riding day{riding > 1 ? 's' : ''}</b>
            <span>About {Math.round(fitPerDay)} effort km a day, spread evenly.</span>
          </label>
          <label className={`fit ${mode === 'mine' ? 'on' : ''}`}>
            <input type="radio" checked={mode === 'mine'} onChange={() => setMode('mine')} />
            <b>Ride my {perDay} km a day</b>
            <span>About {myDays} riding day{myDays > 1 ? 's' : ''}{myDays < riding ? `, ${riding - myDays} spare` : myDays > riding ? `, ${myDays - riding} more than you have` : ''}.</span>
          </label>
        </div>

        {waypointCount > 0 && (
          <label className="wp-toggle">
            <input type="checkbox" checked={useWp} onChange={(e) => setUseWp(e.target.checked)} />
            Also use the {waypointCount} waypoint{waypointCount > 1 ? 's' : ''} saved in the GPX as stops
          </label>
        )}

        <div className="wizard-foot">
          <span className="hint">The app estimates where each day ends, then finds the nearest towns, hotels and campsites around those points on OpenStreetMap. You can change any day afterwards.</span>
          <button
            className="primary big"
            onClick={() =>
              onDone({
                name: name.trim() || trip.name,
                startDate,
                ridingDays,
                restDays: rest,
                targetKm: target,
                climbAbility: ability,
                endAt: SLEEP.find((o) => o.key === sleep)!.endAt,
                useWaypoints: useWp,
              })
            }
          >
            Plan my stops →
          </button>
        </div>
      </div>
    </div>
  );
}
