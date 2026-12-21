import { int, km1 } from '../engine/format';
import type { Segment } from '../engine/stops';
import { SERVICE_ICONS, SERVICE_KEYS, SERVICE_LABELS, type Stop, type Trip } from '../engine/types';

interface Props {
  trip: Trip;
  segments: Segment[];
  onChange: (fn: (t: Trip) => Trip) => void;
  onAddWaypoints: () => void;
}

export default function StopsTable({ trip, segments, onChange, onAddWaypoints }: Props) {
  const edit = (id: string, patch: Partial<Stop>) =>
    onChange((t) => ({ ...t, stops: t.stops.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const remove = (id: string) => onChange((t) => ({ ...t, stops: t.stops.filter((s) => s.id !== id) }));
  const segTo = new Map(segments.map((g) => [g.to.id, g]));
  const lastKm = trip.stops.at(-1)?.km ?? 0;

  return (
    <div className="table-wrap">
      <div className="toolbar">
        <button onClick={onAddWaypoints}>Add stops from GPX or CSV</button>
        <span className="hint">Or click the elevation profile or the route on the map to add a stop there. CSV columns: name, lat, lon (plus optional notes).</span>
      </div>
      <table className="stops">
        <thead>
          <tr>
            <th className="n">km</th>
            <th>Stop</th>
            {SERVICE_KEYS.map((k) => (
              <th key={k} className="c" title={SERVICE_LABELS[k]}>{SERVICE_ICONS[k]}</th>
            ))}
            <th className="n">Segment</th>
            <th className="n">Climb</th>
            <th className="n">Descent</th>
            <th className="n">Grade</th>
            <th className="n">Total climb</th>
            <th>Notes</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {trip.stops.map((s, i) => {
            const g = segTo.get(s.id);
            const isEnd = i === 0 || s.km >= lastKm - 0.01;
            return (
              <tr key={s.id}>
                <td className="n">{km1(s.km)}</td>
                <td>
                  <input value={s.name} onChange={(e) => edit(s.id, { name: e.target.value })} />
                  {s.offRouteKm ? <div className="muted small">{s.offRouteKm} km off route</div> : null}
                </td>
                {SERVICE_KEYS.map((k) => (
                  <td key={k} className="c">
                    <input
                      type="checkbox"
                      title={SERVICE_LABELS[k]}
                      checked={s.services[k]}
                      onChange={(e) => edit(s.id, { services: { ...s.services, [k]: e.target.checked } })}
                    />
                  </td>
                ))}
                <td className="n">{g ? `${km1(g.km)} km` : ''}</td>
                <td className="n">{g ? `${int(g.climb)} m` : ''}</td>
                <td className="n">{g ? `${int(g.descent)} m` : ''}</td>
                <td className="n">{g ? `${g.avgGradePct.toFixed(1)}%` : ''}</td>
                <td className="n">{g ? `${int(g.cumClimb)} m` : ''}</td>
                <td><input value={s.notes} placeholder="Notes" onChange={(e) => edit(s.id, { notes: e.target.value })} /></td>
                <td>{!isEnd && <button className="link danger" onClick={() => remove(s.id)}>Remove</button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
