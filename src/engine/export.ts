import { bookingKey } from './checklist';
import { dayExtras } from './extras';
import { clock } from './sun';
import * as XLSX from 'xlsx';
import { sliceProfile } from './geo';
import { SERVICE_KEYS, SERVICE_LABELS, type Trip } from './types';
import type { Plan } from './planner';
import type { Segment } from './stops';
import { hm } from './format';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function safeName(s: string): string {
  return s.replace(/[^\w\-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'trip';
}

function gpxDoc(name: string, pts: { lat: number; lon: number; ele: number }[], wpts: { name: string; lat: number; lon: number; desc?: string }[]) {
  const w = wpts
    .map((p) => `  <wpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}"><name>${esc(p.name)}</name>${p.desc ? `<desc>${esc(p.desc)}</desc>` : ''}</wpt>`)
    .join('\n');
  const t = pts.map((p) => `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}"><ele>${p.ele.toFixed(1)}</ele></trkpt>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Bike Trip Engine" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(name)}</name></metadata>
${w}
  <trk><name>${esc(name)}</name><trkseg>
${t}
  </trkseg></trk>
</gpx>
`;
}

function servicesText(s: Record<string, boolean>) {
  return SERVICE_KEYS.filter((k) => s[k]).map((k) => SERVICE_LABELS[k]).join(', ');
}

export function dayGpx(trip: Trip, plan: Plan, dayIndex: number): string {
  const d = plan.days[dayIndex];
  const pts = sliceProfile(trip.profile, d.startKm, d.endKm);
  const stops = trip.stops.filter((s) => s.km >= d.startKm - 0.05 && s.km <= d.endKm + 0.05);
  return gpxDoc(
    `${trip.name} - Day ${d.index} (${d.startName} to ${d.endName})`,
    pts,
    stops.map((s) => ({ name: s.name, lat: s.lat, lon: s.lon, desc: servicesText(s.services) })),
  );
}

export function fullGpx(trip: Trip, plan: Plan): string {
  const pts = sliceProfile(trip.profile, 0, 1e9);
  const w = trip.stops.map((s) => ({ name: s.name, lat: s.lat, lon: s.lon, desc: servicesText(s.services) }));
  return gpxDoc(trip.name, pts, w.concat(plan.days.slice(0, -1).filter((d) => !d.endStop).map((d) => {
    const i = Math.min(trip.profile.dist.length - 1, Math.round((d.endKm * 1000) / trip.profile.step));
    return { name: `End of day ${d.index}`, lat: trip.profile.lat[i], lon: trip.profile.lon[i], desc: '' };
  })));
}

/** Workbook laid out like the existing trip spreadsheets. */
export function workbook(trip: Trip, plan: Plan, segments: Segment[]): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  const segRows = segments.map((s) => ({
    '#': s.index,
    'Start point': s.from.name,
    'End point': s.to.name,
    Lat: +s.to.lat.toFixed(6),
    Long: +s.to.lon.toFixed(6),
    'Segment (km)': +s.km.toFixed(1),
    'Climb (m)': Math.round(s.climb),
    'Descent (m)': Math.round(s.descent),
    'Start (km)': +s.startKm.toFixed(1),
    'End (km)': +s.endKm.toFixed(1),
    'Total Climb (m)': Math.round(s.cumClimb),
    'Total Descent (m)': Math.round(s.cumDescent),
    'Avg. Grade (%)': +s.avgGradePct.toFixed(2),
    ...Object.fromEntries(SERVICE_KEYS.map((k) => [SERVICE_LABELS[k], s.to.services[k] ? 'Y' : ''])),
    Notes: s.to.notes,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(segRows), 'Segments');
  const ex = dayExtras(trip, plan);
  const dayRows = plan.days.map((d, i) => ({
    Date: d.date,
    Day: d.index,
    'Start point': d.startName,
    'End point': d.endName,
    'Day Dist (km)': +d.km.toFixed(1),
    'Day Climb (m)': Math.round(d.climb),
    'Day Desc (m)': Math.round(d.descent),
    'Effort (km)': Math.round(d.effort),
    'Target (km)': d.targetKm,
    'Est. ride time': hm(d.rideSec),
    'Est. day incl. stops': hm(d.daySec),
    'Trip Distance (km)': +d.tripKm.toFixed(1),
    'Trip Climb (m)': Math.round(d.tripClimb),
    'Services at end': servicesText(d.endServices),
    'Services en route': servicesText(d.enRoute),
    'Longest gap w/o water or food (km)': +d.longestGapKm.toFixed(1),
    'Paved (%)': d.pavedPct == null ? '' : Math.round(d.pavedPct * 100),
    'High point (m)': Math.round(ex[i].highM),
    Sunrise: clock(ex[i].light.sunrise),
    Sunset: clock(ex[i].light.sunset),
    'Est. finish': clock(ex[i].light.finishMin),
    'After dark': ex[i].light.afterDark ? 'Y' : '',
    'Typical low (°C)': ex[i].weather ? Math.round(ex[i].weather!.tmin) : '',
    'Typical high (°C)': ex[i].weather ? Math.round(ex[i].weather!.tmax) : '',
    'Rainy years (%)': ex[i].weather ? Math.round(ex[i].weather!.rainyPct * 100) : '',
    'Bail-out': d.bailout ? `${d.bailout.name} (${d.bailout.savedKm.toFixed(1)} km short)` : '',
    'Over limit': d.overLimit.join(', '),
    'Place to stay': d.endServices.hotel ? 'Hotel' : d.endServices.camp ? 'Camp' : d.sleepOk ? '' : 'None listed',
    Booked: trip.checklist?.booked?.[bookingKey(d.date, d.endName)] ? 'Y' : '',
    'Rest day after': d.restAfter ? 'Y' : '',
    Lodging: d.lodging,
    Notes: d.notes,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dayRows), 'Days');
  const s = trip.settings;
  const m = trip.model;
  const set = [
    ['Trip', trip.name],
    ['Start date', s.startDate],
    ['Target effort km / day', s.targetKm],
    ['Climbing ability (1 = your average)', s.climbAbility],
    ['Flat speed (km/h)', s.flatSpeedKmh],
    ['Breaks (% of ride time)', s.breakPct],
    ['Gravel slowdown (%)', s.gravelPct ?? 15],
    ['Slow down at altitude', s.altitude ?? true ? 'Y' : 'N'],
    ['Set off at', s.startTime ?? '08:00'],
    ['Max hours a day', s.maxHours ?? ''],
    ['Max climb a day (m)', s.maxClimb ?? ''],
    ['Model: s per km', m.secPerKm],
    ['Model: s per m climbed', m.secPerClimbM],
    ['Model: s per m descended', m.secPerDescM],
    ['Model source', m.source],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(set), 'Settings');
  const list = trip.checklist;
  if (list) {
    for (const [section, sheet] of [['todo', 'To Do'], ['packing', 'Packing List']] as const) {
      const rows = list.items
        .filter((i) => i.section === section)
        .map((i) => ({
          Category: i.category,
          [section === 'todo' ? 'Task' : 'Item']: i.name,
          ...(section === 'packing' ? { Qty: i.qty ?? '' } : {}),
          Shared: i.shared ? 'Y' : '',
          ...Object.fromEntries(
            i.shared ? [['Done (group)', i.done.group ? 'Y' : '']] : list.riders.map((r) => [r, i.done[r] ? 'Y' : '']),
          ),
          Notes: [i.notes, i.why ? `Suggested: ${i.why}` : ''].filter(Boolean).join(' · '),
        }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), sheet);
    }
  }
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}
