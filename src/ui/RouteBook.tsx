import { dayColor, hm, icons, int, km1, niceDate } from '../engine/format';
import type { Plan } from '../engine/planner';
import type { Trip } from '../engine/types';
import ProfileChart from './ProfileChart';
import { dayExtras } from '../engine/extras';
import { clock } from '../engine/sun';

export default function RouteBook({ trip, plan }: { trip: Trip; plan: Plan }) {
  const first = plan.days[0];
  const lastDay = plan.days.at(-1)!;
  const high = Math.max(...trip.profile.ele);
  const extras = dayExtras(trip, plan);
  return (
    <div className="routebook">
      <div className="toolbar no-print">
        <button className="primary" onClick={() => window.print()}>Print or save as PDF</button>
        <span className="hint">Prints only the route book.</span>
      </div>
      <section className="cover">
        <div className="eyebrow">Route book</div>
        <h1>{trip.name}</h1>
        <p>
          {niceDate(first.date)} to {niceDate(lastDay.date)} · {plan.days.length} riding days
        </p>
        <div className="bigstats">
          <div><b>{km1(plan.totalKm)}</b><span>km</span></div>
          <div><b>{int(plan.totalClimb)}</b><span>m climbing</span></div>
          <div><b>{int(high)}</b><span>m high point</span></div>
          <div><b>{hm(plan.days.reduce((a, d) => a + d.rideSec, 0))}</b><span>ride time</span></div>
        </div>
        <ProfileChart trip={trip} plan={plan} selectedDay={null} onSelectDay={() => {}} height={150} />
        <ul className="glance">
          {(() => {
            const wx = extras.map((x) => x.weather).filter((w): w is NonNullable<typeof w> => !!w);
            const camp = plan.days.slice(0, -1).filter((d) => d.endServices.camp && !d.endServices.hotel).length;
            const dark = extras.filter((x) => x.light.afterDark).length;
            const gap = Math.max(0, ...plan.days.map((d) => d.longestGapKm));
            const paved = plan.days.filter((d) => d.pavedPct != null);
            const out: string[] = [];
            if (wx.length) out.push(`Typical temperatures ${Math.round(Math.min(...wx.map((w) => w.tmin)))} to ${Math.round(Math.max(...wx.map((w) => w.tmax)))}°C, rain likely on ${wx.filter((w) => w.rainyPct >= 0.5).length} of ${wx.length} days.`);
            if (paved.length) out.push(`About ${Math.round((paved.reduce((a, d) => a + (d.pavedPct ?? 0) * d.km, 0) / paved.reduce((a, d) => a + d.km, 0)) * 100)}% paved.`);
            if (camp) out.push(`${camp} night${camp > 1 ? 's' : ''} where the only listed bed is a campsite.`);
            if (dark) out.push(`${dark} day${dark > 1 ? 's finish' : ' finishes'} after dark at your set-off time.`);
            if (gap > 60) out.push(`Longest stretch with no water or food listed: ${Math.round(gap)} km.`);
            return out.map((t) => <li key={t}>{t}</li>);
          })()}
        </ul>
        <table className="book-summary">
          <thead>
            <tr><th>Day</th><th>Date</th><th>Route</th><th className="n">km</th><th className="n">Climb</th><th className="n">Ride time</th><th>Sleep</th></tr>
          </thead>
          <tbody>
            {plan.days.map((d, i) => (
              <tr key={d.index}>
                <td><span className="dot" style={{ background: dayColor(i) }} />{d.index}</td>
                <td>{niceDate(d.date)}</td>
                <td>{d.startName} → {d.endName}</td>
                <td className="n">{km1(d.km)}</td>
                <td className="n">{int(d.climb)} m</td>
                <td className="n">{hm(d.rideSec)}</td>
                <td>{d.lodging || icons(d.endServices)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {plan.days.map((d, i) => {
        const passed = trip.stops.filter((s) => s.km > d.startKm + 0.05 && s.km < d.endKm + 0.05);
        return (
          <section key={d.index} className="stage">
            <div className="stage-head" style={{ borderColor: dayColor(i) }}>
              <div className="eyebrow">Day {d.index} · {niceDate(d.date)}</div>
              <h2>{d.startName} → {d.endName}</h2>
              <div className="stage-stats">
                <span><b>{km1(d.km)}</b> km</span>
                <span><b>{int(d.climb)}</b> m up</span>
                <span><b>{int(d.descent)}</b> m down</span>
                <span><b>{hm(d.rideSec)}</b> riding, about {hm(d.daySec)} with stops</span>
                <span>Effort {Math.round(d.effort)} km</span>
                {d.pavedPct != null && <span><b>{Math.round(d.pavedPct * 100)}%</b> paved</span>}
              </div>
              <div className="stage-stats">
                <span>☀️ Sunrise {clock(extras[i].light.sunrise)}, sunset {clock(extras[i].light.sunset)}</span>
                <span className={extras[i].light.afterDark ? 'warn' : ''}>
                  🏁 Finish about {clock(extras[i].light.finishMin)} leaving at {clock(extras[i].light.startMin)}
                  {extras[i].light.afterDark ? ', after dark' : ''}
                </span>
                {extras[i].weather && (
                  <span>
                    🌡️ Usually {Math.round(extras[i].weather!.tmin)}–{Math.round(extras[i].weather!.tmax)}°C, rain on {Math.round(extras[i].weather!.rainyPct * 100)}% of years
                  </span>
                )}
                {extras[i].highM >= 2500 && <span>⛰️ High point {int(extras[i].highM)} m</span>}
              </div>
            </div>
            <ProfileChart trip={trip} plan={plan} selectedDay={null} onSelectDay={() => {}} range={[d.startKm, d.endKm]} height={130} compact />
            <table className="waypoints">
              <thead>
                <tr><th className="n">km</th><th className="n">Trip km</th><th>Stop</th><th>Services</th><th>Notes</th></tr>
              </thead>
              <tbody>
                {passed.map((s) => (
                  <tr key={s.id}>
                    <td className="n">{km1(s.km - d.startKm)}</td>
                    <td className="n">{km1(s.km)}</td>
                    <td>{s.name}</td>
                    <td>{icons(s.services)}</td>
                    <td>{s.notes}</td>
                  </tr>
                ))}
                {!passed.length && (
                  <tr><td colSpan={5} className="muted">No stops listed on this day. Carry everything you need.</td></tr>
                )}
              </tbody>
            </table>
            {d.longestGapKm > 60 && <p className="warn">Longest stretch with no water or food listed: {Math.round(d.longestGapKm)} km.</p>}
            {(d.lodging || d.notes) && (
              <p>
                {d.lodging && <><b>Sleep:</b> {d.lodging}. </>}
                {d.notes}
              </p>
            )}
            {d.bailout && <p><b>Bail-out:</b> {d.bailout.name}, {km1(d.bailout.savedKm)} km before the end of the day.</p>}
            {d.overLimit.length > 0 && <p className="warn">This day is over your {d.overLimit.join(' and ')} limit.</p>}
            {d.restAfter && <p><b>Rest day</b> in {d.endName} after this stage.</p>}
          </section>
        );
      })}
    </div>
  );
}
