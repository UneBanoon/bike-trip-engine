import { useEffect, useMemo, useRef, useState } from 'react';
import { parseTrackFile, parseWaypointCsv } from './engine/parse';
import { planTrip } from './engine/planner';
import { buildSegments, ensureEnds, snapWaypoints, sortStops, makeStopAtKm } from './engine/stops';
import { fetchPlaces, mergeStops, placesToStops } from './engine/places';
import { download, fullGpx, safeName, workbook } from './engine/export';
import { totalKm } from './engine/geo';
import { int, km1 } from './engine/format';
import type { Trip } from './engine/types';
import { loadTrips, saveTrips, tripFromFile } from './store';
import MapView from './ui/MapView';
import ProfileChart from './ui/ProfileChart';
import SettingsPanel from './ui/SettingsPanel';
import DaysTable from './ui/DaysTable';
import StopsTable from './ui/StopsTable';
import RouteBook from './ui/RouteBook';
import SpeedModelPanel from './ui/SpeedModelPanel';

type Tab = 'days' | 'stops' | 'book' | 'model';

export default function App() {
  const [trips, setTrips] = useState<Trip[]>(() => loadTrips());
  const [currentId, setCurrentId] = useState<string | null>(() => loadTrips()[0]?.id ?? null);
  const [tab, setTab] = useState<Tab>('days');
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [finding, setFinding] = useState<string | null>(null);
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
      const { trip: t, skipped } = tripFromFile(parsed);
      setTrips((ts) => [t, ...ts]);
      setCurrentId(t.id);
      setSelectedDay(null);
      setTab('days');
      const wp = t.stops.length - 2;
      findPlaces(t);
      setNotice({
        kind: 'info',
        text: `Loaded ${t.name}: ${km1(totalKm(t.profile))} km and ${int(t.profile.climb.at(-1)!)} m of climbing, with ${Math.max(0, wp)} waypoint stops${skipped ? ` (${skipped} waypoints were too far from the route and were skipped)` : ''}. Looking up towns, hotels and campsites along it now.`,
      });
    } catch (e) {
      setNotice({ kind: 'error', text: (e as Error).message });
    }
  }

  async function findPlaces(t: Trip) {
    setFinding('Searching OpenStreetMap…');
    try {
      const res = await fetchPlaces(t.profile, (done, total) => setFinding(`Searching OpenStreetMap… ${done}/${total}`));
      const els = res.elements;
      setFinding('Placing stops on the route…');
      await new Promise((r) => setTimeout(r, 0));
      const found = placesToStops(t.profile, els);
      const result = mergeStops(t.profile, t.stops, found);
      setTrips((ts) =>
        ts.map((x) => (x.id === t.id ? { ...x, stops: mergeStops(x.profile, x.stops, found).stops, days: x.days.map((d) => ({ ...d, endKm: undefined })) } : x)),
      );
      const sleep = found.filter((s) => s.services.hotel || s.services.camp).length;
      setNotice({
        kind: 'info',
        text: `Found ${found.length} towns and places along the route (${sleep} with a hotel or campsite): ${result.added} new stops, ${result.updated} existing stops updated. Days now end where you can stay. Check the Stops tab and fix anything OpenStreetMap got wrong.${res.failedChunks ? ` ${res.failedChunks} of ${res.totalChunks} sections of the route could not be searched (${res.lastError}); press the search button again to retry.` : ''}`,
      });
    } catch (e) {
      setNotice({ kind: 'error', text: (e as Error).message });
    } finally {
      setFinding(null);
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

      {!trip || !plan ? (
        <Welcome onPick={() => newTripInput.current?.click()} onDrop={onNewTrip} />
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
            {tab === 'days' && <DaysTable trip={trip} plan={plan} selectedDay={selectedDay} onSelectDay={setSelectedDay} onChange={update} />}
            {tab === 'stops' && <StopsTable trip={trip} segments={segments} onChange={update} onAddWaypoints={() => waypointInput.current?.click()} />}
            {tab === 'book' && <RouteBook trip={trip} plan={plan} />}
            {tab === 'model' && <SpeedModelPanel trip={trip} onChange={update} />}
          </main>
        </div>
      )}
    </div>
  );
}

function Welcome({ onPick, onDrop }: { onPick: () => void; onDrop: (f: FileList | null) => void }) {
  const [over, setOver] = useState(false);
  return (
    <div className="welcome">
      <div
        className={`dropzone ${over ? 'over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); onDrop(e.dataTransfer.files); }}
      >
        <h1>Plan a bikepacking trip</h1>
        <p>Drop a route GPX here (for example one exported from RideWithGPS), or</p>
        <button className="primary big" onClick={onPick}>Choose a GPX file</button>
        <ol className="steps">
          <li><b>Load the route.</b> Waypoints in the GPX become stops. Names tagged <code>[s]</code> or <code>[AS]</code> count as all services, <code>[NS]</code> as none.</li>
          <li><b>Set how far you want to ride each day</b> and how strong a climber you are. Hilly days count for more, so they get fewer real km.</li>
          <li><b>Adjust.</b> Pin a day's end to a town, add rest days, lodging and notes, then export an Excel itinerary, per-day GPX files and a route book.</li>
        </ol>
        <p className="hint">Everything stays in this browser. Nothing is uploaded.</p>
      </div>
    </div>
  );
}
