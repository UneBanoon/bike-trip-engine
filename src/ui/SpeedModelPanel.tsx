import { useState } from 'react';
import { DEFAULT_MODEL, binsFromActivity, binsFromCsv, defaultFlatSpeed, fitModel, metresPerFlatKm, type Bin } from '../engine/model';
import { parseCsv, parseTrackFile } from '../engine/parse';
import type { Trip } from '../engine/types';

export default function SpeedModelPanel({ trip, onChange }: { trip: Trip; onChange: (fn: (t: Trip) => Trip) => void }) {
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const m = trip.model;
  const flat = defaultFlatSpeed(m);

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    try {
      const bins: Bin[] = [];
      const names: string[] = [];
      for (const f of Array.from(files)) {
        const text = await f.text();
        if (/\.csv$/i.test(f.name)) bins.push(...binsFromCsv(parseCsv(text)));
        else bins.push(...binsFromActivity(parseTrackFile(text, f.name).points));
        names.push(f.name);
      }
      const fitted = fitModel(bins, `${names.length} uploaded file${names.length > 1 ? 's' : ''}`);
      onChange((t) => ({ ...t, model: fitted, settings: { ...t.settings, flatSpeedKmh: defaultFlatSpeed(fitted) } }));
      setMsg({ kind: 'info', text: `Refit on ${fitted.samples} one-km stretches from ${names.join(', ')}.` });
    } catch (e) {
      setMsg({ kind: 'error', text: (e as Error).message });
    }
  }

  return (
    <div className="card model">
      <h3>How ride time and effort are worked out</h3>
      <p>
        Each km of route takes <b>{m.secPerKm.toFixed(0)} s</b> on the flat, plus <b>{m.secPerClimbM.toFixed(2)} s</b> for every metre
        climbed, minus <b>{Math.abs(m.secPerDescM).toFixed(2)} s</b> for every metre descended. Climbing time is multiplied by your
        climbing ability ({trip.settings.climbAbility.toFixed(2)}).
      </p>
      <p>
        So <b>{Math.round(metresPerFlatKm(m, 1))} m of climbing counts as one extra flat km</b> at ability 1.00. Effort km is the
        flat-ground distance that would take the same time, and the planner fills each day up to your target effort.
      </p>
      <p className="muted">
        Fitted on: {m.source}
        {m.samples ? `, ${m.samples} one-km stretches` : ''}
        {m.r2 != null ? `, R² ${m.r2.toFixed(2)}` : ''}. That gives a flat moving speed of {flat} km/h. Your trip setting is{' '}
        {trip.settings.flatSpeedKmh} km/h.
      </p>
      <h3>Refit on your own rides</h3>
      <p>
        Upload GPX or TCX files of rides with timestamps (Garmin, Strava or RideWithGPS exports), or a CSV in the layout of{' '}
        <i>Combined TCX data for model building.csv</i>. Loaded bikepacking days give the best fit.
      </p>
      <div className="row">
        <label className="button primary">
          Upload rides
          <input type="file" multiple accept=".gpx,.tcx,.csv" style={{ display: 'none' }} onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
        </label>
        <button onClick={() => onChange((t) => ({ ...t, model: DEFAULT_MODEL, settings: { ...t.settings, flatSpeedKmh: defaultFlatSpeed(DEFAULT_MODEL) } }))}>
          Reset to your past rides
        </button>
      </div>
      {msg && <p className={msg.kind === 'error' ? 'warn' : ''}>{msg.text}</p>}
    </div>
  );
}
