import { useMemo, useState } from 'react';
import { dayColor, km1 } from '../engine/format';
import { pointAtKm } from '../engine/geo';
import type { Plan } from '../engine/planner';
import type { Trip } from '../engine/types';
import { useWidth } from './useWidth';

interface Props {
  trip: Trip;
  plan: Plan;
  selectedDay: number | null;
  onSelectDay: (d: number | null) => void;
  onAddStop?: (km: number, name: string) => void;
  /** Limit to one day (used in the route book). */
  range?: [number, number];
  height?: number;
  compact?: boolean;
  /** Tells the map where the pointer is along the route (km), or null when it leaves. */
  onHoverKm?: (km: number | null) => void;
}

export default function ProfileChart({ trip, plan, selectedDay, onSelectDay, onAddStop, range, height = 170, compact, onHoverKm }: Props) {
  const p = trip.profile;
  const [from, to] = range ?? [0, plan.totalKm];
  const [wrapRef, W] = useWidth<HTMLDivElement>(1000);
  const [hover, setHover] = useState<number | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [name, setName] = useState('');
  const H = height;
  const padL = 44;
  const padB = 20;
  const padT = compact ? 6 : 18;

  const { path, area, minE, maxE } = useMemo(() => {
    const a = Math.max(0, Math.floor((from * 1000) / p.step));
    const b = Math.min(p.dist.length - 1, Math.ceil((to * 1000) / p.step));
    const every = Math.max(1, Math.floor((b - a) / 1500));
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = a; i <= b; i++) {
      lo = Math.min(lo, p.ele[i]);
      hi = Math.max(hi, p.ele[i]);
    }
    const span = Math.max(50, hi - lo);
    lo = Math.floor((lo - span * 0.05) / 50) * 50;
    hi = Math.ceil((hi + span * 0.05) / 50) * 50;
    const pts: string[] = [];
    for (let i = a; i <= b; i += every) pts.push(`${x(p.dist[i] / 1000)},${y(p.ele[i], lo, hi)}`);
    pts.push(`${x(p.dist[b] / 1000)},${y(p.ele[b], lo, hi)}`);
    const line = `M${pts.join('L')}`;
    return { path: line, area: `${line}L${x(to)},${H - padB}L${x(from)},${H - padB}Z`, minE: lo, maxE: hi };
  }, [p, from, to, H, W]);

  function x(km: number) {
    return padL + ((km - from) / Math.max(0.001, to - from)) * (W - padL - 4);
  }
  function y(e: number, lo = minE, hi = maxE) {
    return padT + (1 - (e - lo) / Math.max(1, hi - lo)) * (H - padT - padB);
  }
  function kmFromEvent(e: React.MouseEvent<SVGSVGElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const vx = e.clientX - r.left;
    return Math.min(to, Math.max(from, from + ((vx - padL) / (W - padL - 4)) * (to - from)));
  }

  const ticks = niceTicks(from, to, compact ? 5 : 10);
  const eTicks = [minE, (minE + maxE) / 2, maxE];
  const hoverPt = hover != null ? pointAtKm(p, hover) : null;
  const days = plan.days.filter((d) => d.endKm > from && d.startKm < to);

  return (
    <div className="profile" ref={wrapRef}>
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        onMouseMove={(e) => {
          const km = kmFromEvent(e);
          setHover(km);
          onHoverKm?.(km);
        }}
        onMouseLeave={() => {
          setHover(null);
          onHoverKm?.(null);
        }}
        onClick={(e) => {
          if (!onAddStop) return;
          const km = kmFromEvent(e);
          const d = plan.days.findIndex((dd) => km >= dd.startKm && km <= dd.endKm);
          onSelectDay(d >= 0 ? d : null);
          setPending(km);
          setName('');
        }}
      >
        {!compact &&
          days.map((d) => (
            <rect
              key={d.index}
              x={x(Math.max(from, d.startKm))}
              y={padT}
              width={Math.max(0, x(Math.min(to, d.endKm)) - x(Math.max(from, d.startKm)))}
              height={H - padT - padB}
              fill={dayColor(d.index - 1)}
              opacity={selectedDay === d.index - 1 ? 0.22 : 0.07}
            />
          ))}
        <path d={area} fill={compact ? '#d8e8d0' : '#cfe3c4'} />
        <path d={path} fill="none" stroke="#3b5b2e" strokeWidth={1.4} />
        {eTicks.map((e) => (
          <g key={e}>
            <line x1={padL} x2={W} y1={y(e)} y2={y(e)} stroke="#0001" />
            <text x={padL - 4} y={y(e) + 4} textAnchor="end" className="axis">{Math.round(e)}</text>
          </g>
        ))}
        {ticks.map((t) => (
          <text key={t} x={x(t)} y={H - 5} textAnchor="middle" className="axis">{t}</text>
        ))}
        {trip.stops
          .filter((s) => s.km >= from && s.km <= to)
          .map((s) => (
            <circle key={s.id} cx={x(s.km)} cy={H - padB} r={2.5} fill="#555">
              <title>{s.name} · km {km1(s.km)}</title>
            </circle>
          ))}
        {!compact &&
          days.slice(0, -1).map((d) => (
            <g key={`e${d.index}`}>
              <line x1={x(d.endKm)} x2={x(d.endKm)} y1={padT} y2={H - padB} stroke={dayColor(d.index - 1)} strokeWidth={2} />
            </g>
          ))}
        {!compact &&
          days.map((d) => (
            <text key={`l${d.index}`} x={(x(Math.max(from, d.startKm)) + x(Math.min(to, d.endKm))) / 2} y={12} textAnchor="middle" className="daylabel" fill={dayColor(d.index - 1)}>
              {d.index}
            </text>
          ))}
        {hover != null && hoverPt && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={padT} y2={H - padB} stroke="#000" strokeDasharray="3 3" />
          </g>
        )}
        {pending != null && <line x1={x(pending)} x2={x(pending)} y1={padT} y2={H - padB} stroke="#000" strokeWidth={2} />}
      </svg>
      <div className="profile-foot">
        {hover != null && hoverPt ? (
          <span>km {km1(hover)} · {Math.round(hoverPt.ele)} m</span>
        ) : (
          <span className="muted">{onAddStop ? 'Hover for elevation, click to add a stop' : `Elevation (m) by km`}</span>
        )}
        {pending != null && onAddStop && (
          <form
            className="addstop"
            onSubmit={(e) => {
              e.preventDefault();
              onAddStop(pending, name.trim() || `Stop at km ${km1(pending)}`);
              setPending(null);
            }}
          >
            <span>New stop at km {km1(pending)}:</span>
            <input autoFocus placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="primary" type="submit">Add</button>
            <button type="button" onClick={() => setPending(null)}>Cancel</button>
          </form>
        )}
      </div>
    </div>
  );
}

function niceTicks(a: number, b: number, n: number): number[] {
  const span = b - a;
  const raw = span / n;
  const mag = 10 ** Math.floor(Math.log10(Math.max(raw, 0.001)));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? mag * 10;
  const out: number[] = [];
  for (let t = Math.ceil(a / step) * step; t <= b + 1e-9; t += step) out.push(Math.round(t * 10) / 10);
  return out;
}
