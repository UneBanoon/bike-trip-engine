import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { dayColor, icons, km1 } from '../engine/format';
import { haversine, pointAtKm, sliceProfile } from '../engine/geo';
import type { Plan } from '../engine/planner';
import type { Trip } from '../engine/types';

interface Props {
  trip: Trip;
  plan: Plan;
  selectedDay: number | null;
  onSelectDay: (d: number | null) => void;
  onAddStop: (km: number, name: string) => void;
  /** Where the pointer is on the elevation chart, in km along the route. */
  hoverKm?: number | null;
}

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

export default function MapView({ trip, plan, selectedDay, onSelectDay, onAddStop, hoverKm }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const dayBounds = useRef<L.LatLngBounds[]>([]);
  const fittedTrip = useRef<string | null>(null);
  const hoverDot = useRef<L.CircleMarker | null>(null);
  const cb = useRef({ onSelectDay, onAddStop });
  cb.current = { onSelectDay, onAddStop };

  useEffect(() => {
    if (!el.current || map.current) return;
    const m = L.map(el.current, { zoomControl: true, preferCanvas: true });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  // Redraw the route, day colours and stops whenever the plan changes.
  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g) return;
    g.clearLayers();
    const p = trip.profile;
    dayBounds.current = [];
    plan.days.forEach((d, i) => {
      const pts = sliceProfile(p, d.startKm, d.endKm).map((q) => [q.lat, q.lon] as [number, number]);
      const sel = selectedDay === i;
      const line = L.polyline(pts, {
        color: dayColor(i),
        weight: sel ? 7 : selectedDay == null ? 4 : 3,
        opacity: selectedDay == null || sel ? 0.95 : 0.45,
      }).addTo(g);
      line.on('click', (e: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(e);
        offerStop(e.latlng);
        cb.current.onSelectDay(i);
      });
      line.bindTooltip(`Day ${d.index}: ${esc(d.startName)} → ${esc(d.endName)}, ${km1(d.km)} km`, { sticky: true });
      dayBounds.current.push(line.getBounds());
    });
    for (const s of trip.stops) {
      const isEnd = plan.days.some((d) => d.endStop?.id === s.id);
      L.circleMarker([s.lat, s.lon], {
        radius: isEnd ? 7 : 4,
        color: '#222',
        weight: isEnd ? 2 : 1,
        fillColor: isEnd ? '#fff' : '#888',
        fillOpacity: 1,
      })
        .bindPopup(`<b>${esc(s.name)}</b><br>km ${km1(s.km)}<br>${icons(s.services) || 'No services listed'}${s.notes ? `<br><small>${esc(s.notes)}</small>` : ''}`)
        .addTo(g);
    }
    plan.days.slice(0, -1).forEach((d, i) => {
      if (d.endStop) return;
      const idx = Math.min(p.dist.length - 1, Math.round((d.endKm * 1000) / p.step));
      L.circleMarker([p.lat[idx], p.lon[idx]], { radius: 6, color: dayColor(i), weight: 3, fillColor: '#fff', fillOpacity: 1 })
        .bindPopup(`End of day ${d.index}<br>km ${km1(d.endKm)} (not at a stop)`)
        .addTo(g);
    });
    if (fittedTrip.current !== trip.id) {
      fittedTrip.current = trip.id;
      m.fitBounds(L.latLngBounds(p.lat.map((la, i) => [la, p.lon[i]] as [number, number])), { padding: [20, 20] });
    }

    function offerStop(ll: L.LatLng) {
      // Find the nearest route point to the click.
      let best = 0;
      let bd = Infinity;
      for (let i = 0; i < p.lat.length; i += 1) {
        const dd = haversine(p.lat[i], p.lon[i], ll.lat, ll.lng);
        if (dd < bd) {
          bd = dd;
          best = i;
        }
      }
      const km = p.dist[best] / 1000;
      const div = L.DomUtil.create('div', 'map-addstop');
      div.innerHTML = `<div>km ${km1(km)} · ${Math.round(p.ele[best])} m</div><input placeholder="Stop name" /><button>Add stop here</button>`;
      const input = div.querySelector('input')!;
      const btn = div.querySelector('button')!;
      const pop = L.popup().setLatLng([p.lat[best], p.lon[best]]).setContent(div).openOn(m!);
      const go = () => {
        cb.current.onAddStop(km, input.value.trim() || `Stop at km ${km1(km)}`);
        m!.closePopup(pop);
      };
      btn.onclick = go;
      input.onkeydown = (ev) => ev.key === 'Enter' && go();
    }
  }, [trip, plan, selectedDay]);

  // Follow the pointer on the elevation chart with a dot on the route.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (hoverKm == null) {
      hoverDot.current?.remove();
      hoverDot.current = null;
      return;
    }
    const pt = pointAtKm(trip.profile, hoverKm);
    const label = `km ${hoverKm.toFixed(1)} · ${Math.round(pt.ele)} m`;
    if (!hoverDot.current) {
      hoverDot.current = L.circleMarker([pt.lat, pt.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#e63946', fillOpacity: 1, interactive: false })
        .bindTooltip(label, { permanent: true, direction: 'top', offset: [0, -10], className: 'hover-tip' })
        .addTo(m);
    } else {
      hoverDot.current.setLatLng([pt.lat, pt.lon]).setTooltipContent(label);
      hoverDot.current.bringToFront();
    }
  }, [hoverKm, trip.profile]);

  useEffect(() => {
    if (selectedDay != null && dayBounds.current[selectedDay] && map.current) {
      map.current.fitBounds(dayBounds.current[selectedDay], { padding: [30, 30], maxZoom: 13 });
    }
  }, [selectedDay]);

  return <div className="map" ref={el} />;
}
