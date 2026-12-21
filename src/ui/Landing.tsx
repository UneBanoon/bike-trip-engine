import LinkLoader from './LinkLoader';
import { useEffect, useMemo, useRef, useState } from 'react';

interface Props {
  onPick: () => void;
  onDrop: (f: FileList | null) => void;
  onLink: (url: string) => void;
  busy?: boolean;
}

/** Seconds since mount, looping every `period`. Frozen near the end for reduced motion. */
function useLoop(period: number) {
  const [t, setT] = useState(period * 0.7);
  const reduce = useRef(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (reduce.current) return;
    let raf = 0;
    let last = 0;
    const start = performance.now();
    const tick = (now: number) => {
      if (now - last > 30) {
        last = now;
        setT(((now - start) / 1000) % period);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [period]);
  return t;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ease = (v: number) => 1 - (1 - clamp01(v)) ** 3;

const W = 800;
const H = 300;
const X0 = 30;
const X1 = 770;
const BASE = 250;
// Flat start, a big mountain day, then rolling hills.
function elev(x: number) {
  const u = (x - X0) / (X1 - X0);
  const big = 135 * Math.exp(-(((u - 0.44) / 0.07) ** 2));
  const mid = 70 * Math.exp(-(((u - 0.68) / 0.07) ** 2)) + 55 * Math.exp(-(((u - 0.87) / 0.06) ** 2));
  const ripple = 9 * Math.sin(u * 40) + 6 * Math.sin(u * 97 + 1);
  return 40 + big + mid + ripple * (0.4 + u);
}
const yOf = (x: number) => BASE - elev(x);

const DAYS = [
  { from: X0, to: 280, color: '#f4a259', label: 'Day 1', km: '112 km', up: '640 m', stay: '🛏️', town: 'Riverton' },
  { from: 280, to: 425, color: '#e76f51', label: 'Day 2', km: '61 km', up: '2,150 m', stay: '⛺', town: 'Summit Camp' },
  { from: 425, to: 590, color: '#2a9d8f', label: 'Day 3', km: '88 km', up: '1,320 m', stay: '🛏️', town: 'Pine Falls' },
  { from: 590, to: X1, color: '#8ab17d', label: 'Day 4', km: '84 km', up: '1,180 m', stay: '🏁', town: 'Finish' },
];

function Hero() {
  const P = 11;
  const t = useLoop(P);
  const pts = useMemo(() => {
    const out: [number, number][] = [];
    for (let x = X0; x <= X1; x += 4) out.push([x, yOf(x)]);
    return out;
  }, []);
  const draw = ease(t / 3); // route draws in 0-3 s
  const drawX = X0 + draw * (X1 - X0);
  const visible = pts.filter(([x]) => x <= drawX);
  const line = visible.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  const fade = t > P - 0.8 ? 1 - (t - (P - 0.8)) / 0.8 : 1;
  const ride = t < 3 ? drawX : X0 + clamp01((t - 4.6) / 5.4) * (X1 - X0);
  const riderOn = t < 3 || t > 4.6;
  const area = (a: number, b: number) =>
    `M${a},${BASE}` + pts.filter(([x]) => x >= a && x <= b).map(([x, y]) => `L${x},${y}`).join('') + `L${b},${BASE}Z`;

  return (
    <svg className="hero-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Animated route being split into four riding days">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#13322b" />
          <stop offset="1" stopColor="#1f4d3f" />
        </linearGradient>
        <linearGradient id="routeGrad" x1="0" x2="1">
          <stop offset="0" stopColor="#f4d35e" />
          <stop offset="1" stopColor="#f4a259" />
        </linearGradient>
        <filter id="glow" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      <rect width={W} height={H} rx="18" fill="url(#sky)" />
      {/* distant ridges */}
      <path d="M0,200 L90,150 L170,185 L260,120 L340,175 L430,110 L520,170 L610,130 L700,165 L800,140 L800,300 L0,300Z" fill="#ffffff" opacity="0.04" />
      <path d="M0,230 L120,190 L210,215 L320,170 L420,210 L540,180 L650,205 L800,185 L800,300 L0,300Z" fill="#ffffff" opacity="0.05" />
      {[...Array(18)].map((_, i) => (
        <circle key={i} cx={(i * 137) % 790} cy={18 + ((i * 53) % 70)} r={i % 3 ? 1 : 1.6} fill="#fff" opacity={0.25 + 0.25 * Math.sin(t * 2 + i)} />
      ))}
      <g opacity={fade}>
        {DAYS.map((d, i) => {
          const s = ease((t - 3.1 - i * 0.35) / 0.6);
          return <path key={d.label} d={area(d.from, d.to)} fill={d.color} opacity={0.32 * s} />;
        })}
        <path d={line} fill="none" stroke="url(#routeGrad)" strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round" filter="url(#glow)" />
        {DAYS.map((d, i) => {
          const s = ease((t - 4.2 - i * 0.3) / 0.5);
          const x = d.to;
          const y = yOf(Math.min(x, X1 - 1));
          const mid = (d.from + d.to) / 2;
          return (
            <g key={d.label} opacity={s}>
              {i < DAYS.length - 1 && <line x1={x} x2={x} y1={y} y2={BASE} stroke="#fff" strokeOpacity="0.35" strokeDasharray="3 4" />}
              <g transform={`translate(${x},${y - 26 - 6 * (1 - s)})`}>
                <circle r="15" fill="#fff" />
                <text textAnchor="middle" dy="5" fontSize="15">{d.stay}</text>
              </g>
              <text x={x} y={y - 48} textAnchor="middle" className="hero-town">{d.town}</text>
              <g transform={`translate(${mid},${BASE + 22})`}>
                <text textAnchor="middle" className="hero-day" fill={d.color}>{d.label}</text>
                <text textAnchor="middle" y="16" className="hero-stat">{d.km} · ↑{d.up}</text>
              </g>
            </g>
          );
        })}
        {/* callout on the mountain day */}
        <g opacity={ease((t - 5.6) / 0.6) * (t < P - 1 ? 1 : 0)} transform="translate(355,36)">
          <rect x="-92" y="-17" width="184" height="30" rx="15" fill="#fff" />
          <text textAnchor="middle" dy="3" className="hero-callout">Big climb → shorter day</text>
        </g>
        {riderOn && (
          <g transform={`translate(${ride},${yOf(Math.min(ride, X1))})`}>
            <circle r="9" fill="#f4d35e" opacity="0.25" />
            <circle r="5" fill="#fff" stroke="#f4a259" strokeWidth="2.5" />
          </g>
        )}
      </g>
    </svg>
  );
}

const STEPS = [
  {
    n: '1',
    title: 'Load your route',
    text: 'Drop in a GPX from RideWithGPS, Komoot or Garmin. Hotels, campsites, stores and restaurants along the way are found for you on Google Maps.',
    art: (
      <div className="art art-upload">
        <div className="art-box" />
        <div className="art-file">GPX</div>
      </div>
    ),
  },
  {
    n: '2',
    title: 'Set your rhythm',
    text: 'Choose how far you like to ride and how strong a climber you are. Climbing counts as extra distance, so hilly days get shorter on their own.',
    art: (
      <div className="art art-slider">
        <div className="art-track"><div className="art-knob" /></div>
        <div className="art-bars">
          <span style={{ background: '#f4a259' }} />
          <span style={{ background: '#e76f51' }} />
          <span style={{ background: '#2a9d8f' }} />
          <span style={{ background: '#8ab17d' }} />
        </div>
      </div>
    ),
  },
  {
    n: '3',
    title: 'Get your plan',
    text: 'Every day ends somewhere you can sleep. Tweak any day, add rest days and lodging notes, then export everything for the road.',
    art: (
      <div className="art art-rows">
        {['Riverton 🛏️', 'Summit Camp ⛺', 'Pine Falls 🛏️', 'Finish 🏁'].map((r, i) => (
          <div key={r} className="art-row" style={{ animationDelay: `${i * 0.45}s` }}>
            <b>Day {i + 1}</b> {r}
          </div>
        ))}
      </div>
    ),
  },
];

const OUTPUTS = [
  ['🗓️', 'Day-by-day itinerary', 'Dates, start and end towns, km, climbing and descent for every day.'],
  ['⏱️', 'Realistic ride times', 'Fitted on your own past rides, with your climbing ability and break time.'],
  ['🛏️', 'Places to stay', 'Each day ends at a hotel, guest house or campsite, with a flag if a gap is too long.'],
  ['💧', 'Resupply warnings', 'Water, grocery and food stops on the way, plus the longest stretch without them.'],
  ['🗺️', 'Map and elevation', 'Interactive map and profile coloured by day. Click to add your own stops.'],
  ['📊', 'Excel itinerary', 'Segments and Days sheets, laid out like your trip spreadsheets.'],
  ['📍', 'GPX for your GPS', 'One file per day, or the full route with every stop, ready for a Garmin or phone.'],
  ['📖', 'Printable route book', 'A stage-by-stage booklet with profiles and stops. Save it as a PDF.'],
];

export default function Landing({ onPick, onDrop, onLink, busy }: Props) {
  const [over, setOver] = useState(false);
  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(false);
      onDrop(e.dataTransfer.files);
    },
  };

  return (
    <div className={`landing ${over ? 'over' : ''}`} {...dropProps}>
      <section className="hero">
        <div className="hero-copy">
          <div className="pill">Bikepacking trip planner</div>
          <h1>
            Turn any route into a <span>day-by-day plan</span>
          </h1>
          <p className="lead">
            Load a GPX and get riding days that fit your legs, end somewhere you can sleep and account for every metre of
            climbing. Then take it on the road as a spreadsheet, GPX files and a route book.
          </p>
          <div className="hero-cta">
            <button className="primary big" onClick={onPick}>Plan a trip from a GPX</button>
            <span className="hint-light">or drop a file anywhere on this page</span>
          </div>
          <div className="or-link">or paste a link</div>
          <LinkLoader onLoad={onLink} busy={busy} />
        </div>
        <div className="hero-art">
          <Hero />
        </div>
      </section>

      <section className="how">
        <h2>How it works</h2>
        <div className="steps-grid">
          {STEPS.map((s) => (
            <div key={s.n} className="step-card">
              {s.art}
              <div className="step-n">{s.n}</div>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="effort">
        <div className="effort-copy">
          <h2>Why hilly days are shorter</h2>
          <p>
            Every route gets an <b>effort distance</b>: the flat-ground km that would take the same time. Fitted on your past
            rides, about <b>37 m of climbing costs as much time as 1 flat km</b>. The planner fills each day up to your
            target effort, not your target km.
          </p>
          <p>The climbing ability slider scales that cost. Below 1.00 you climb better than your past rides, above it you climb slower.</p>
        </div>
        <div className="effort-eq">
          <div className="eq-row">
            <div className="eq-chip flat">80 km</div>
            <span>+</span>
            <div className="eq-chip climb">2,000 m up</div>
            <span>≈</span>
            <div className="eq-chip total">134 effort km</div>
          </div>
          <div className="eq-bar">
            <div className="eq-flat" style={{ width: '60%' }}>riding</div>
            <div className="eq-climb" style={{ width: '40%' }}>climbing</div>
          </div>
          <p className="hint-light">So with a 100 km target, this hilly day would be split, and a flat day can run long.</p>
        </div>
      </section>

      <section className="outputs">
        <h2>What you get</h2>
        <div className="out-grid">
          {OUTPUTS.map(([icon, title, text]) => (
            <div key={title} className="out-card">
              <div className="out-icon">{icon}</div>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="final-cta">
        <div className="drop-big" onClick={onPick}>
          <div className="drop-icon">⤓</div>
          <h2>Ready? Drop your route here</h2>
          <p>GPX files from Ride with GPS, Komoot, Strava or Garmin all work, or paste a public route link.</p>
          <button className="primary big" onClick={(e) => { e.stopPropagation(); onPick(); }}>Choose a GPX file</button>
          <LinkLoader onLoad={onLink} busy={busy} />
        </div>
        <p className="privacy">🔒 Your routes and plans stay in this browser. Only small stretches of the route are sent to Google Maps to look up places to stay and food, and to OpenStreetMap for road surfaces. Pasted Ride with GPS and Komoot links are read straight from those sites.</p>
      </section>
    </div>
  );
}
