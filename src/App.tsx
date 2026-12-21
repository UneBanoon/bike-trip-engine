import { useEffect, useMemo, useRef, useState } from 'react';
import { parseTrackFile, parseWaypointCsv } from './engine/parse';
import { planTrip } from './engine/planner';
import { buildSegments, ensureEnds, snapWaypoints, sortStops, makeStopAtKm } from './engine/stops';
import { fetchPlaces, mergeStops, placesToStops } from './engine/places';
import { download, fullGpx, safeName, workbook } from './engine/export';
import { km1 } from './engine/format';
import type { Trip } from './engine/types';
import { loadTrips, saveTrips, tripFromFile } from './store';
import MapView from './ui/MapView';
import ProfileChart from './ui/ProfileChart';
import SettingsPanel from './ui/SettingsPanel';
import DaysTable from './ui/DaysTable';
import StopsTable from './ui/StopsTable';
import RouteBook from './ui/RouteBook';
import SpeedModelPanel from './ui/SpeedModelPanel';
import Landing from './ui/Landing';
import SetupWizard, { type SetupResult } from './ui/SetupWizard';

type Tab = 'days' | 'stops' | 'book' | 'model';

export default function App() {
  const [trips, setTrips] = useState<Trip[]>(() => loadTrips());
  const [currentId, setCurrentId] = useState<string | null>(() => loadTrips()[0]?.id ?? null);
  const [tab, setTab] = useState<Tab>('days');
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [finding, setFinding] = useState<string | null>(null);
  const [findingDay, setFindingDay] = useState<number | null>(null);
  const [pending, setPending] = useState<{ trip: Trip; waypointCount: number } | null>(null);
  const newTripInput = useRef<HTMLInputElement>(null);
  const waypointInput = useRef<HTMLInputElement>(null);
  const tripJsonInput = useRef<HTMLInputElement>(null);

  useEffect(() => setSaveError(saveTrips(trips)), [trips]);

  const trip = trips.find((t) => t.id === currentId) ?? null;
  const plan = useMemo(
    () => (trip ? planTrip(trip.profile, trip.stops, trip.settings, trip.days, trip.model) : null),
    [trip],
  );
  const segments = useMemo(() => (trip ? buildSegments(trip.profile, trip.stops) : []), [trip]);

  function update(fn: (t: Trip) => Trip) {
    setTrips((ts) => ts.map((t) => (t.id === currentId ? fn(t) : t)));
  }

  async function onNewTrip(files: FileList | null) {
    if (!files?.length) return;
    try {
      const f = files[0];
      const parsed = parseTrackFile(await f.text(), f.name);
      const { trip: t } = tripFromFile(parsed);
      setPending({ trip: t, waypointCount: Math.max(0, t.stops.length - 2) });
      setNotice(null);
    } catch (e) {
      setNotice({ kind: 'error', text: (e as Error).message });
    }
  }

  function finishSetup(r: SetupResult) {
    if (!pending) return;
    const base = pending.trip;
    const days: Trip['days'] = [];
    // Spread rest days evenly through the trip; they can be moved in the Days table.
    for (let k = 1; k <= r.restDays && r.ridingDays > 1; k++) {
      const idx = Math.min(r.ridingDays - 2, Math.max(0, Math.round((k * r.ridingDays) / (r.restDays + 1)) - 1));
      while (days.length <= idx) days.push({});
      days[idx] = { ...days[idx], restAfter: true };
    }
    const t: Trip = {
      ...base,
      name: r.name,
      stops: r.useWaypoints ? base.stops : ensureEnds(base.profile, []),
      settings: {
        ...base.settings,
        startDate: r.startDate,
        targetKm: r.targetKm,
        dayCount: r.ridingDays,
        climbAbility: r.climbAbility,
        endAt: r.endAt,
      },
      days,
    };
    setPending(null);
    setTrips((ts) => [t, ...ts]);
    setCurrentId(t.id);
    setSelectedDay(null);
    setTab('days');
    setNotice({ kind: 'info', text: `Planning ${t.name}: looking up the towns along the route…` });
    findPlaces(t);
  }

  async function findPlaces(t: Trip) {
    setFinding('Searching OpenStreetMap…');
    try {
      const res = await fetchPlaces(t.profile, (done, total) => setFinding(`Finding towns… ${done}/${total}`), { mode: 'towns' });
      const els = res.elements;
      setFinding('Placing stops on the route…');
      await new Promise((r) => setTimeout(r, 0));
      const found = placesToStops(t.profile, els);
      const result = mergeStops(t.profile, t.stops, found);
      setTrips((ts) =>
        ts.map((x) => (x.id === t.id ? { ...x, stops: mergeStops(x.profile, x.stops, found).stops, days: x.days.map((d) => ({ ...d, endKm: undefined })) } : x)),
      );
      const towns = found.filter((s) => s.services.hotel).length;
      setNotice({
        kind: 'info',
        text: `Found ${found.length} towns and villages along the route (${towns} big enough to count on a bed): ${result.added} new stops, ${result.updated} existing stops updated. Days now end in towns. Use "Find places to stay" on any day to look up hotels and campsites near where it ends.${res.failedChunks ? ` ${res.failedChunks} of ${res.totalChunks} sections of the route could not be searched (${res.lastError}); press the search button again to retry.` : ''}`,
      });
    } catch (e) {
      setNotice({ kind: 'error', text: (e as Error).message });
    } finally {
      setFinding(null);
    }
  }


  /** Detailed lookup (hotels, campsites, shops) around where one day ends. */
  async function findStays(dayIndex: number) {
    if (!trip || !plan) return;
    const t = trip;
    const d = plan.days[dayIndex];
    const next = plan.days[dayIndex + 1];
    const fromKm = Math.max(d.startKm + (d.endKm - d.startKm) * 0.5, d.endKm - 25);
    const toKm = Math.min(next ? next.endKm - 5 : plan.totalKm, d.endKm + 15);
    setFindingDay(dayIndex);
    try {
      const res = await fetchPlaces(t.profile, undefined, { mode: 'stays', fromKm, toKm });
      const found = placesToStops(t.profile, res.elements).filter((s) => s.km >= fromKm - 1 && s.km <= toKm + 1);
      const merged = mergeStops(t.profile, t.stops, found);
      const beds = merged.stops
        .filter((s) => s.km >= fromKm && s.km <= toKm && (s.services.hotel || s.services.camp))
        .sort((a, b) => Math.abs(a.km - d.endKm) - Math.abs(b.km - d.endKm));
      const best = beds[0];
      setTrips((ts) =>
        ts.map((x) => {
          if (x.id !== t.id) return x;
          const stops = mergeStops(x.profile, x.stops, found).stops;
          if (!best) return { ...x, stops };
          const days = [...x.days];
          while (days.length <= dayIndex) days.push({});
          days[dayIndex] = { ...days[dayIndex], endKm: best.km };
          return { ...x, stops, days };
        }),
      );
      const names = beds.slice(0, 4).map((s) => `${s.name} (km ${km1(s.km)})`).join(', ');
      setNotice({
        kind: best ? 'info' : 'error',
        text: best
          ? `Day ${d.index}: found ${beds.length} place${beds.length > 1 ? 's' : ''} to stay between km ${Math.round(fromKm)} and ${Math.round(toKm)}: ${names}. The day now ends at ${best.name}; change it in the dropdown if you prefer another.`
          : `Day ${d.index}: OpenStreetMap lists no hotels or campsites between km ${Math.round(fromKm)} and ${Math.round(toKm)}. Try nudging the day's end, or add a stop by hand if you know a place.${res.failedChunks ? ` (Part of the search failed: ${res.lastError})` : ''}`,
      });
    } catch (e) {
      setNotice({ kind: 'error', text: (e as Error).message });
    } finally {
      setFindingDay(null);
    }
  }

  async function onAddWaypoints(files: FileList | null) {
    if (!files?.length || !trip) return;
    try {
      let added = 0;
      let skipped = 0;
      const all = [...trip.stops];
      for (const f of Array.from(files)) {
        const text = await f.text();
        const wps = /\.csv$/i.test(f.name) ? parseWaypointCsv(text) : parseTrackFile(text, f.name).waypoints;
        const r = snapWaypoints(trip.profile, wps);
        added += r.stops.length;
        skipped += r.skipped.length;
        all.push(...r.stops);
      }
      update((t) => ({ ...t, stops: ensureEnds(t.profile, sortStops(all)) }));
      setNotice({ kind: 'info', text: `Added ${added} stops${skipped ? `; ${skipped} waypoints were more than 1.5 km off the route and were skipped` : ''}.` });
    } catch (e) {
      setNotice({ kind: 'error', text: (e as Error).message });
    }
  }

  async function onLoadTripJson(files: FileList | null) {
    if (!files?.length) return;
    try {
      const t = JSON.parse(await files[0].text()) as Trip;
      if (!t.profile?.dist || !t.stops || !t.settings) throw new Error('That file is not a trip saved from this app.');
      const copy = { ...t, id: `${t.id}-${Date.now().toString(36)}` };
      setTrips((ts) => [copy, ...ts]);
      setCurrentId(copy.id);
      setNotice({ kind: 'info', text: `Opened ${t.name}.` });
    } catch (e) {
      setNotice({ kind: 'error', text: (e as Error).message });
    }
  }

  function deleteTrip() {
    if (!trip) return;
    const rest = trips.filter((t) => t.id !== trip.id);
    setTrips(rest);
    setCurrentId(rest[0]?.id ?? null);
    setNotice({ kind: 'info', text: `Deleted ${trip.name}. Use "Save trip file" first next time if you want a copy.` });
  }

  function addStopAt(km: number, name: string) {
    update((t) => ({ ...t, stops: sortStops([...t.stops, makeStopAtKm(t.profile, km, name)]) }));
    setNotice({ kind: 'info', text: `Added stop "${name}" at km ${km1(km)}. Set its services in the Stops tab.` });
  }

  const hidden = { display: 'none' } as const;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">🚲</span> Bike Trip Engine
        </div>
        <div className="trip-picker">
          {trips.length > 0 && (
            <select value={currentId ?? ''} onChange={(e) => { setCurrentId(e.target.value); setSelectedDay(null); }}>
              {trips.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          )}
          <button className="primary" onClick={() => newTripInput.current?.click()}>New trip from GPX</button>
          <button onClick={() => tripJsonInput.current?.click()}>Open trip file</button>
        </div>
        <input ref={newTripInput} type="file" accept=".gpx,.tcx" style={hidden} onChange={(e) => { onNewTrip(e.target.files); e.target.value = ''; }} />
        <input ref={waypointInput} type="file" accept=".gpx,.csv" multiple style={hidden} onChange={(e) => { onAddWaypoints(e.target.files); e.target.value = ''; }} />
        <input ref={tripJsonInput} type="file" accept=".json" style={hidden} onChange={(e) => { onLoadTripJson(e.target.files); e.target.value = ''; }} />
      </header>

      {saveError && <div className="notice error">{saveError}</div>}
      {notice && (
        <div className={`notice ${notice.kind}`}>
          <span>{notice.text}</span>
          <button className="link" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}

      {pending && (
        <SetupWizard trip={pending.trip} waypointCount={pending.waypointCount} onDone={finishSetup} onCancel={() => setPending(null)} />
      )}
      {!trip || !plan ? (
        <Landing onPick={() => newTripInput.current?.click()} onDrop={onNewTrip} />
      ) : (
        <div className="layout">
          <aside className="sidebar">
            <SettingsPanel
              trip={trip}
              plan={plan}
              onChange={update}
              onAddWaypoints={() => waypointInput.current?.click()}
              onFindPlaces={() => findPlaces(trip)}
              finding={finding}
            />
            <div className="card">
              <h3>Export</h3>
              <div className="btn-col">
                <button onClick={() => download(`${safeName(trip.name)}.xlsx`, workbook(trip, plan, segments), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}>Excel itinerary (Segments + Days)</button>
                <button onClick={() => download(`${safeName(trip.name)}.gpx`, fullGpx(trip, plan), 'application/gpx+xml')}>Full route GPX with stops</button>
                <button onClick={() => setTab('book')}>Printable route book</button>
                <button onClick={() => download(`${safeName(trip.name)}.trip.json`, JSON.stringify(trip), 'application/json')}>Save trip file</button>
                <button className="danger" onClick={deleteTrip}>Delete this trip</button>
              </div>
              <p className="hint">Per-day GPX files are in the Days table.</p>
            </div>
          </aside>
          <main className="main">
            <div className="viz">
              <MapView trip={trip} plan={plan} selectedDay={selectedDay} onSelectDay={setSelectedDay} onAddStop={addStopAt} />
              <ProfileChart trip={trip} plan={plan} selectedDay={selectedDay} onSelectDay={setSelectedDay} onAddStop={addStopAt} />
            </div>
            <nav className="tabs">
              {([
                ['days', `Days (${plan.days.length})`],
                ['stops', `Stops & segments (${trip.stops.length})`],
                ['book', 'Route book'],
                ['model', 'Speed model'],
              ] as [Tab, string][]).map(([k, label]) => (
                <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>
              ))}
            </nav>
            {tab === 'days' && <DaysTable trip={trip} plan={plan} selectedDay={selectedDay} onSelectDay={setSelectedDay} onChange={update} onFindStays={findStays} findingDay={findingDay} />}
            {tab === 'stops' && <StopsTable trip={trip} segments={segments} onChange={update} onAddWaypoints={() => waypointInput.current?.click()} />}
            {tab === 'book' && <RouteBook trip={trip} plan={plan} />}
            {tab === 'model' && <SpeedModelPanel trip={trip} onChange={update} />}
          </main>
        </div>
      )}
    </div>
  );
}
