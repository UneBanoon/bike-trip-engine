import { useEffect, useMemo, useRef, useState } from 'react';
import { parseTrackFile, parseWaypointCsv } from './engine/parse';
import { planTrip } from './engine/planner';
import { buildSegments, ensureEnds, snapWaypoints, sortStops, makeStopAtKm } from './engine/stops';
import { effectiveStops, fetchDetail, fetchNearEnds, fetchSurface, mergeStops, setLookupListener, placesToStops, say, type OsmElement } from './engine/places';
import { googleDay, googleNearEnds } from './engine/google';
import { classifyWay, matchSurface, type WayGeom } from './engine/surface';
import type { Plan } from './engine/planner';
import { download, fullGpx, safeName, workbook } from './engine/export';
import { km1 } from './engine/format';
import type { Trip } from './engine/types';
import { loadTrips, saveTrips, tripFromFile } from './store';
import MapView from './ui/MapView';
import ProfileChart from './ui/ProfileChart';
import ChecklistPanel from './ui/ChecklistPanel';
import WorkingBar from './ui/WorkingBar';
import LinkLoader from './ui/LinkLoader';
import { fetchRouteText, parseRouteLink } from './engine/links';
import SettingsPanel from './ui/SettingsPanel';
import DaysTable from './ui/DaysTable';
import StopsTable from './ui/StopsTable';
import RouteBook from './ui/RouteBook';
import SpeedModelPanel from './ui/SpeedModelPanel';
import Landing from './ui/Landing';
import SetupWizard, { type SetupResult } from './ui/SetupWizard';

type Tab = 'days' | 'stops' | 'book' | 'lists' | 'model';

export default function App() {
  const [trips, setTrips] = useState<Trip[]>(() => loadTrips());
  const [currentId, setCurrentId] = useState<string | null>(() => loadTrips()[0]?.id ?? null);
  const [tab, setTab] = useState<Tab>('days');
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string; link?: { href: string; label: string } } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [finding, setFinding] = useState<string | null>(null);
  const [findingDay, setFindingDay] = useState<number | null>(null);
  const [lookupDetail, setLookupDetail] = useState<string | null>(null);
  useEffect(() => {
    setLookupListener(setLookupDetail);
    return () => setLookupListener(null);
  }, []);
  const working = finding ?? (findingDay != null ? `Finding places to stay, resupply and road surface for day ${findingDay + 1}…` : null);
  useEffect(() => {
    if (!working) setLookupDetail(null);
  }, [working]);
  const [pending, setPending] = useState<{ trip: Trip; waypointCount: number } | null>(null);
  const newTripInput = useRef<HTMLInputElement>(null);
  const waypointInput = useRef<HTMLInputElement>(null);
  const tripJsonInput = useRef<HTMLInputElement>(null);

  useEffect(() => setSaveError(saveTrips(trips)), [trips]);
  const tripsRef = useRef(trips);
  tripsRef.current = trips;

  const [hoverKm, setHoverKm] = useState<number | null>(null);
  const trip = trips.find((t) => t.id === currentId) ?? null;
  // The trip as shown and planned: places to stay below the rating filter are hidden.
  const view = useMemo(() => (trip ? { ...trip, stops: effectiveStops(trip.stops, trip.settings) } : null), [trip]);
  const plan = useMemo(
    () => (view ? planTrip(view.profile, view.stops, view.settings, view.days, view.model, view.surface, view.detailed) : null),
    [view],
  );
  /** Where each day would end if beds were everywhere: the even split from days and distance. */
  function idealEnds(t: Trip): number[] {
    return planTrip(t.profile, ensureEnds(t.profile, []), t.settings, t.days, t.model, t.surface).days.slice(0, -1).map((d) => d.endKm);
  }
  const inSearched = (t: Trip, km: number) => (t.detailed ?? []).some(([a, b]) => km >= a && km <= b);

  // When the days, distance or other settings move a day's end somewhere not
  // searched yet, look for places to stay there automatically.
  const unsearchedEnds = useMemo(() => {
    if (!trip || !plan) return '';
    const fromPlan = plan.days.slice(0, -1).filter((d) => !d.sleepOk && !d.locked).map((d) => d.endKm);
    return [...fromPlan, ...idealEnds(trip)]
      .filter((km) => !inSearched(trip, km))
      .map((km) => Math.round(km))
      .join(',');
  }, [trip, plan]);
  const lastAutoSearch = useRef('');
  useEffect(() => {
    if (!unsearchedEnds || !trip || finding || findingDay != null || !trip.detailed?.length) return;
    const key = `${trip.id}:${unsearchedEnds}`;
    if (lastAutoSearch.current === key) return; // tried these already (e.g. the server was down)
    const id = trip.id;
    const timer = setTimeout(() => {
      lastAutoSearch.current = key;
      findDayEnds(id);
    }, 2000);
    return () => clearTimeout(timer);
  }, [unsearchedEnds, finding, findingDay]); // eslint-disable-line react-hooks/exhaustive-deps

  const segments = useMemo(() => (trip ? buildSegments(view!.profile, view!.stops) : []), [trip, view]);

  function update(fn: (t: Trip) => Trip) {
    setTrips((ts) => ts.map((t) => (t.id === currentId ? fn(t) : t)));
  }

  /** Load a route from a Ride with GPS, Komoot or other link, then ask for the trip details. */
  async function onLink(url: string) {
    const link = parseRouteLink(url);
    if (!link) return;
    setFinding(`Loading the route from ${link.site}…`);
    try {
      const text = await fetchRouteText(link, setLookupDetail);
      const parsed = parseTrackFile(text, `${link.site} ${link.id}.gpx`);
      if (!parsed.name || /^(Komoot tour|track|route)$/i.test(parsed.name)) parsed.name = `${link.site} ${link.kind} ${link.id}`;
      const { trip: t } = tripFromFile(parsed);
      setPending({ trip: t, waypointCount: Math.max(0, t.stops.length - 2) });
      setNotice(null);
    } catch (e) {
      setNotice({
        kind: 'error',
        text: `Couldn't load that ${link.site} link (${(e as Error).message}). You can download the GPX yourself and drop it here instead.${link.note ? ` ${link.note}` : ''}`,
        link: { href: link.downloadUrl, label: `Open the ${link.site} download` },
      });
    } finally {
      setFinding(null);
    }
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
    setNotice({ kind: 'info', text: `Planning ${t.name}: looking for places to stay where each day should end…` });
    findDayEnds(t.id);
  }

  /**
   * Estimate where each day ends from the days and distance, then search only
   * around those points, all days in one request. Days still without a bed get
   * a wider search, up to three rounds.
   */
  async function findDayEnds(tripId: string) {
    const radii = [10, 25, 50];
    let requests = 0;
    setFinding('Estimating where each day ends…');
    try {
      for (let round = 0; round < radii.length; round++) {
        await new Promise((r) => setTimeout(r, 80)); // let React apply the last update
        const t = tripsRef.current.find((x) => x.id === tripId);
        if (!t) return;
        const pl = planTrip(t.profile, effectiveStops(t.stops, t.settings), t.settings, t.days, t.model, t.surface, t.detailed);
        const total = pl.totalKm;
        const r = radii[round];
        // Around days that end with no bed, and (first round) around the even-split
        // points from your days and distance that nobody has searched yet.
        const need = pl.days.slice(0, -1).filter((d) => !d.sleepOk && !d.locked).map((d) => d.endKm);
        if (round === 0) for (const km of idealEnds(t)) if (!inSearched(t, km) && !need.some((n) => Math.abs(n - km) < r)) need.push(km);
        if (!need.length) break;
        const windows: [number, number][] = need.map((km) => [Math.max(1, km - r), Math.min(total, km + r)]);
        setFinding(`Searching Google Maps for places to stay within ${r} km of ${need.length} day end${need.length > 1 ? 's' : ''} (round ${round + 1} of ${radii.length})`);
        let els: OsmElement[];
        try {
          els = await googleNearEnds(t.profile, windows, say);
        } catch (e) {
          console.warn('Google Maps search failed, using OpenStreetMap', e);
          setFinding(`${(e as Error).message}. Searching OpenStreetMap instead, round ${round + 1} of ${radii.length}…`);
          els = await fetchNearEnds(t.profile, windows);
        }
        requests++;
        const found = placesToStops(t.profile, els);
        setTrips((ts) =>
          ts.map((x) =>
            x.id === tripId
              ? { ...x, stops: mergeStops(x.profile, x.stops, found).stops, detailed: [...(x.detailed ?? []), ...windows] }
              : x,
          ),
        );
      }
      await new Promise((r) => setTimeout(r, 80));
      const t = tripsRef.current.find((x) => x.id === tripId);
      if (!t) return;
      const pl = planTrip(t.profile, effectiveStops(t.stops, t.settings), t.settings, t.days, t.model, t.surface, t.detailed);
      const noBed = pl.days.slice(0, -1).filter((d) => !d.sleepOk).map((d) => d.index);
      setNotice({
        kind: noBed.length ? 'error' : 'info',
        text: `Searched around each day's end in ${requests} round${requests === 1 ? '' : 's'}. ${
          noBed.length
            ? `No place to stay was found within 50 km of the end of day ${noBed.join(', ')}; try changing the days or distance, or add a place you know as a stop.`
            : 'Every day ends where you can sleep.'
        } Use "Add resupply and road surface" for food, water and % paved.`,
      });
    } catch (e) {
      setNotice({ kind: 'error', text: `${(e as Error).message}. Press "Find places to stay" to try again.` });
    } finally {
      setFinding(null);
    }
  }

  /**
   * Detailed lookup for one riding day: places to stay near its end (the end is
   * moved to the nearest one), plus resupply stops and road surface along the day.
   */
  async function detailDay(t: Trip, plan: Plan, dayIndex: number) {
    const d = plan.days[dayIndex];
    const next = plan.days[dayIndex + 1];
    const last = !next;
    const endFrom = last ? Math.max(d.startKm, d.endKm - 1) : Math.max(d.startKm + d.km * 0.5, d.endKm - 25);
    const endTo = last ? d.endKm : Math.min(next.endKm - 5, d.endKm + 15);
    // Places from Google Maps, road surfaces from OpenStreetMap, at the same time.
    // If Google can't be used, OpenStreetMap gives both in one request.
    let els: OsmElement[];
    let source = 'Google Maps';
    try {
      els = await googleDay(t.profile, d.startKm, endFrom, endTo, say);
      // Road surfaces arrive later and are filled in on their own, so a busy
      // OpenStreetMap server never holds up the places.
      fetchSurface(t.profile, d.startKm, endTo)
        .then((ws) => {
          const ways: WayGeom[] = ws.filter((e) => e.geometry && e.tags?.highway).map((e) => ({ cls: classifyWay(e.tags!), pts: e.geometry! }));
          setTrips((ts) => ts.map((x) => (x.id === t.id ? { ...x, surface: matchSurface(x.profile, ways, d.startKm, endTo, x.surface) } : x)));
        })
        .catch((e) => console.warn('Road surface lookup failed', e));
    } catch (e) {
      console.warn('Google Maps search failed, using OpenStreetMap', e);
      source = 'OpenStreetMap';
      els = await fetchDetail(t.profile, d.startKm, endFrom, endTo);
    }
    const ways: WayGeom[] = els
      .filter((e) => e.type === 'way' && e.geometry && e.tags?.highway)
      .map((e) => ({ cls: classifyWay(e.tags!), pts: e.geometry! }));
    const found = placesToStops(t.profile, els.filter((e) => !e.tags?.highway)).filter((s) => s.km >= d.startKm - 1 && s.km <= endTo + 1);
    const merged = mergeStops(t.profile, t.stops, found);
    const beds = last
      ? []
      : effectiveStops(merged.stops, t.settings)
          .filter((s) => s.km >= endFrom && s.km <= endTo && (s.services.hotel || s.services.camp) && t.settings.endAt.some((k) => s.services[k]))
          .sort((a, b) => Math.abs(a.km - d.endKm) - Math.abs(b.km - d.endKm));
    const best = beds[0];
    setTrips((ts) =>
      ts.map((x) => {
        if (x.id !== t.id) return x;
        const stops = mergeStops(x.profile, x.stops, found).stops;
        const surface = matchSurface(x.profile, ways, d.startKm, endTo, x.surface);
        const detailed: [number, number][] = [...(x.detailed ?? []), [d.startKm, endTo]];
        const days = [...x.days];
        if (best) {
          while (days.length <= dayIndex) days.push({});
          days[dayIndex] = { ...days[dayIndex], endKm: best.km };
        }
        return { ...x, stops, surface, detailed, days };
      }),
    );
    return { day: d.index, beds, found: found.length, last, source };
  }

  /** Single day, from the button in the Days table. */
  async function findStays(dayIndex: number) {
    if (!trip || !plan) return;
    setFindingDay(dayIndex);
    try {
      const r = await detailDay(trip, plan, dayIndex);
      const names = r.beds.slice(0, 4).map((s) => `${s.name} (km ${km1(s.km)})`).join(', ');
      setNotice({
        kind: r.beds.length || r.last ? 'info' : 'error',
        text: r.last
          ? `Day ${r.day}: added resupply and surface details.`
          : r.beds.length
            ? `Day ${r.day}: ${r.beds.length} place${r.beds.length > 1 ? 's' : ''} to stay nearby: ${names}. The day now ends at ${r.beds[0].name}; pick another in the dropdown if you prefer.`
            : `Day ${r.day}: ${r.source} lists nowhere to stay near this day's end. Try nudging the end, or add a place you know as a stop.`,
      });
    } catch (e) {
      setNotice({ kind: 'error', text: (e as Error).message });
    } finally {
      setFindingDay(null);
    }
  }

  /** Go day by day: stays, resupply and surface for each, re-planning in between. */
  async function completePlan(tripId: string) {
    const stopAt = Date.now() + 15 * 60 * 1000;
    let noBed: number[] = [];
    let found = 0;
    setFinding('Adding resupply and road surface…');
    try {
      for (let i = 0; Date.now() < stopAt; i++) {
        await new Promise((r) => setTimeout(r, 80)); // let React apply the last update
        const t = tripsRef.current.find((x) => x.id === tripId);
        if (!t) return;
        const pl = planTrip(t.profile, effectiveStops(t.stops, t.settings), t.settings, t.days, t.model, t.surface, t.detailed);
        if (i >= pl.days.length) break;
        setFinding(`Adding resupply and road surface: day ${i + 1} of ${pl.days.length}`);
        setFindingDay(i);
        const r = await detailDay(t, pl, i);
        found += r.found;
        if (!r.last && !r.beds.length) noBed.push(r.day);
        await new Promise((r2) => setTimeout(r2, 700)); // be gentle with the free servers
      }
      setNotice({
        kind: noBed.length ? 'error' : 'info',
        text: `Plan complete: ${found} places to stay, resupply stops and road surfaces added.${noBed.length ? ` No place to stay was found near the end of day ${noBed.join(', ')}; use "Find places to stay" after nudging those days, or add a place you know.` : ' Every day ends where you can sleep.'}`,
      });
    } catch (e) {
      setNotice({ kind: 'error', text: `${(e as Error).message}. The days done so far are kept; press "Add resupply and road surface" to carry on.` });
    } finally {
      setFinding(null);
      setFindingDay(null);
      noBed = [];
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
      <WorkingBar step={working} detail={lookupDetail} />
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
          <LinkLoader onLoad={onLink} busy={!!finding} compact />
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
          <span>
            {notice.text}
            {notice.link && (
              <>
                {' '}
                <a href={notice.link.href} target="_blank" rel="noopener noreferrer">{notice.link.label} ↗</a>
              </>
            )}
          </span>
          <button className="link" onClick={() => setNotice(null)}>Dismiss</button>
        </div>
      )}

      {pending && (
        <SetupWizard trip={pending.trip} waypointCount={pending.waypointCount} onDone={finishSetup} onCancel={() => setPending(null)} />
      )}
      {!trip || !plan ? (
        <Landing onPick={() => newTripInput.current?.click()} onDrop={onNewTrip} onLink={onLink} busy={!!finding} />
      ) : (
        <div className="layout">
          <aside className="sidebar">
            <SettingsPanel
              trip={trip}
              plan={plan}
              onChange={update}
              onAddWaypoints={() => waypointInput.current?.click()}
              onFindPlaces={() => findDayEnds(trip.id)}
              onCompletePlan={() => completePlan(trip.id)}
              finding={finding}
            />
            <div className="card">
              <h3>Export</h3>
              <div className="btn-col">
                <button onClick={() => download(`${safeName(trip.name)}.xlsx`, workbook(view!, plan, segments), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}>Excel itinerary (Segments + Days)</button>
                <button onClick={() => download(`${safeName(trip.name)}.gpx`, fullGpx(view!, plan), 'application/gpx+xml')}>Full route GPX with stops</button>
                <button onClick={() => setTab('book')}>Printable route book</button>
                <button onClick={() => download(`${safeName(trip.name)}.trip.json`, JSON.stringify(trip), 'application/json')}>Save trip file</button>
                <button className="danger" onClick={deleteTrip}>Delete this trip</button>
              </div>
              <p className="hint">Per-day GPX files are in the Days table.</p>
            </div>
          </aside>
          <main className="main">
            <div className="viz">
              <MapView trip={view!} plan={plan} selectedDay={selectedDay} onSelectDay={setSelectedDay} onAddStop={addStopAt} hoverKm={hoverKm} />
              <ProfileChart trip={view!} plan={plan} selectedDay={selectedDay} onSelectDay={setSelectedDay} onAddStop={addStopAt} onHoverKm={setHoverKm} />
            </div>
            <nav className="tabs">
              {([
                ['days', `Days (${plan.days.length})`],
                ['stops', `Stops & segments (${view!.stops.length})`],
                ['book', 'Route book'],
                ['lists', 'To do and packing'],
                ['model', 'Speed model'],
              ] as [Tab, string][]).map(([k, label]) => (
                <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>{label}</button>
              ))}
            </nav>
            {tab === 'days' && <DaysTable trip={view!} plan={plan} selectedDay={selectedDay} onSelectDay={setSelectedDay} onChange={update} onFindStays={findStays} findingDay={findingDay} />}
            {tab === 'stops' && <StopsTable trip={view!} segments={segments} onChange={update} onAddWaypoints={() => waypointInput.current?.click()} />}
            {tab === 'book' && <RouteBook trip={view!} plan={plan} />}
            {tab === 'lists' && <ChecklistPanel trip={view!} plan={plan} onChange={update} />}
            {tab === 'model' && <SpeedModelPanel trip={trip} onChange={update} />}
          </main>
        </div>
      )}
    </div>
  );
}
