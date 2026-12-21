import { useMemo } from 'react';
import { dayGpx, download, safeName } from '../engine/export';
import { dayExtras } from '../engine/extras';
import { clock } from '../engine/sun';
import { dayColor, hm, icons, int, km1, niceDate } from '../engine/format';
import type { Plan } from '../engine/planner';
import type { DayOverride, Trip } from '../engine/types';

interface Props {
  trip: Trip;
  plan: Plan;
  selectedDay: number | null;
  onSelectDay: (d: number | null) => void;
  onChange: (fn: (t: Trip) => Trip) => void;
  onFindStays: (dayIndex: number) => void;
  findingDay: number | null;
}

export function setOverride(t: Trip, d: number, patch: Partial<DayOverride>): Trip {
  const days = [...t.days];
  while (days.length <= d) days.push({});
  days[d] = { ...days[d], ...patch };
  return { ...t, days };
}

export default function DaysTable({ trip, plan, selectedDay, onSelectDay, onChange, onFindStays, findingDay }: Props) {
  const ov = (d: number, patch: Partial<DayOverride>) => onChange((t) => setOverride(t, d, patch));
  const last = plan.days.length - 1;
  const extras = useMemo(() => dayExtras(trip, plan), [trip, plan]);

  return (
    <div className="table-wrap">
      <table className="days">
        <thead>
          <tr>
            <th>Day</th>
            <th>Date</th>
            <th>Route</th>
            <th className="n">km</th>
            <th className="n">Climb</th>
            <th className="n">Descent</th>
            <th className="n" title="Share of the day on paved roads, from OpenStreetMap">Paved</th>
            <th className="n" title="Real km plus climbing, scaled by your climbing ability">Effort / target</th>
            <th className="n" title="Moving time, then with breaks">Ride / day</th>
            <th title="Sunset at the day's end, when you'd finish, and typical weather for that date">Daylight and weather</th>
            <th>At the end</th>
            <th>On the way</th>
            <th>Lodging and notes</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {plan.days.map((d, i) => {
            const lo = d.startKm + 0.5;
            const hi = (plan.days[i + 1]?.endKm ?? plan.totalKm) - 0.5;
            const choices = trip.stops.filter((s) => s.km > lo && s.km < hi);
            const over = d.effort / d.targetKm;
            return [
              <tr key={`d${i}`} className={selectedDay === i ? 'selected' : ''} onClick={() => onSelectDay(selectedDay === i ? null : i)}>
                <td><span className="dot" style={{ background: dayColor(i) }} />{d.index}</td>
                <td className="nowrap">{niceDate(d.date)}</td>
                <td className="route" onClick={(e) => e.stopPropagation()}>
                  <div className="from">{d.startName}</div>
                  {i === last ? (
                    <div className="to">→ {d.endName}</div>
                  ) : (
                    <div className="to">
                      →{' '}
                      <select
                        value={d.endStop?.id ?? 'auto'}
                        onChange={(e) => {
                          const s = trip.stops.find((x) => x.id === e.target.value);
                          if (s) ov(i, { endKm: s.km });
                        }}
                      >
                        {!d.endStop && <option value="auto">{d.endName} (no stop here)</option>}
                        {choices.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} · km {km1(s.km)} {icons(s.services)}
                          </option>
                        ))}
                      </select>
                      <button
                        className={`pin ${d.locked ? 'on' : ''}`}
                        title={d.locked ? 'Pinned. Click to let the planner move it.' : 'Pin this end point so re-planning keeps it'}
                        onClick={() => ov(i, { endKm: d.locked ? undefined : d.endKm })}
                      >
                        📌
                      </button>
                      <span className="nudge">
                        <button title="End 5 km sooner" onClick={() => ov(i, { endKm: Math.max(lo, d.endKm - 5) })}>−5</button>
                        <button title="End 5 km later" onClick={() => ov(i, { endKm: Math.min(hi, d.endKm + 5) })}>+5</button>
                      </span>
                    </div>
                  )}
                </td>
                <td className="n">{km1(d.km)}</td>
                <td className="n">{int(d.climb)} m</td>
                <td className="n">{int(d.descent)} m</td>
                <td className="n">
                  {d.pavedPct == null ? <span className="muted">?</span> : `${Math.round(d.pavedPct * 100)}%`}
                  {d.pavedPct != null && (
                    <div className="surfbar" title={`${Math.round(d.surfaceKnownPct * 100)}% of the day has a known surface`}>
                      <span style={{ width: `${d.pavedPct * 100}%` }} />
                    </div>
                  )}
                </td>
                <td className="n" onClick={(e) => e.stopPropagation()}>
                  <span className={over > 1.2 ? 'warn' : over < 0.8 ? 'low' : ''}>{Math.round(d.effort)}</span> /{' '}
                  <input
                    className="tiny"
                    type="number"
                    value={d.targetKm}
                    title="Target for this day only"
                    onChange={(e) => ov(i, { targetKm: Number(e.target.value) || undefined })}
                  />
                </td>
                <td className="n nowrap">
                  {hm(d.rideSec)} / {hm(d.daySec)}
                  {d.overLimit.includes('hours') && <div className="warn small">Over your hours limit</div>}
                  {d.overLimit.includes('climb') && <div className="warn small">Over your climb limit</div>}
                </td>
                <td className="small nowrap">
                  {(() => {
                    const x = extras[i];
                    const l = x.light;
                    return (
                      <>
                        <div title="Sunrise and sunset at the end of the day">☀️ {clock(l.sunrise)}–{clock(l.sunset)}</div>
                        <div className={l.afterDark ? 'warn' : l.spareMin != null && l.spareMin < 60 ? 'low' : ''}>
                          🏁 {clock(l.finishMin)}
                          {l.afterDark ? ' after dark' : l.spareMin != null ? ` (${hm(l.spareMin * 60)} spare)` : ''}
                        </div>
                        {x.weather ? (
                          <div title={`Average of the same date in the last ${x.weather.years} years`}>
                            🌡️ {Math.round(x.weather.tmin)}–{Math.round(x.weather.tmax)}°C · 💧 {Math.round(x.weather.rainyPct * 100)}% rainy
                          </div>
                        ) : (
                          <div className="muted">Weather not looked up</div>
                        )}
                        {x.highM >= 2500 && <div title="Highest point of the day">⛰️ up to {int(x.highM)} m</div>}
                      </>
                    );
                  })()}
                </td>
                <td className="icons">
                  {d.endStop ? icons(d.endServices) || 'No services' : null}
                  {!d.sleepOk && <div className="warn small">No place to stay listed here</div>}
                  {d.bailout && (
                    <div className="small muted" title="An earlier place to stay if the day goes badly">
                      Bail-out: {d.bailout.name} ({km1(d.bailout.savedKm)} km short)
                    </div>
                  )}
                  {i !== last && (
                    <button
                      className="find-stay"
                      disabled={findingDay != null}
                      onClick={(e) => { e.stopPropagation(); onFindStays(i); }}
                      title="Look up hotels, guest houses and campsites near the end of this day on OpenStreetMap"
                    >
                      {findingDay === i ? 'Searching…' : '🛏️ Find places to stay'}
                    </button>
                  )}
                </td>
                <td className="icons">
                  {icons(d.enRoute) || <span className="muted">None listed</span>}
                  {d.longestGapKm > 60 && <div className="warn small">{Math.round(d.longestGapKm)} km with no water or food listed</div>}
                </td>
                <td className="notes" onClick={(e) => e.stopPropagation()}>
                  <input placeholder="Lodging" value={d.lodging} onChange={(e) => ov(i, { lodging: e.target.value })} />
                  <input placeholder="Notes" value={d.notes} onChange={(e) => ov(i, { notes: e.target.value })} />
                </td>
                <td className="actions" onClick={(e) => e.stopPropagation()}>
                  <button title="Download this day's GPX" onClick={() => download(`${safeName(trip.name)}_Day_${d.index}.gpx`, dayGpx(trip, plan, i), 'application/gpx+xml')}>GPX</button>
                  {i !== last && (
                    <label className="rest" title="Add a rest day after this day">
                      <input type="checkbox" checked={d.restAfter} onChange={(e) => ov(i, { restAfter: e.target.checked })} /> Rest after
                    </label>
                  )}
                </td>
              </tr>,
              d.restAfter ? (
                <tr key={`r${i}`} className="rest-row">
                  <td></td>
                  <td colSpan={12}>Rest day in {d.endName}</td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={3}>Total, {plan.days.length} riding days{plan.days.some((d) => d.restAfter) ? ` + ${plan.days.filter((d) => d.restAfter).length} rest` : ''}</td>
            <td className="n">{km1(plan.totalKm)}</td>
            <td className="n">{int(plan.totalClimb)} m</td>
            <td></td>
            <td></td>
            <td className="n">{int(plan.totalEffort)}</td>
            <td className="n">{hm(plan.days.reduce((a, d) => a + d.rideSec, 0))}</td>
            <td colSpan={4}></td>
          </tr>
        </tfoot>
      </table>
      <p className="hint">
        Change a day's end with the dropdown or the −5/+5 buttons, and the days after it re-plan around it. Effort over 120% of
        the target shows in red.
      </p>
    </div>
  );
}
