'use client';

/**
 * Work-site maps for the HR panel (OpenStreetMap via Leaflet — no API key).
 *
 *  - <SiteLocationPicker>: click the map or drag the pin to set a site's
 *    centre; the green circle shows the allowed clock-in area live as the
 *    radius changes. Lat/lng stay editable as numbers beside it.
 *  - <SitesOverviewMap>: every site's circle at once.
 *
 * Leaflet touches `window`, so it is imported inside an effect (never during
 * server render). The server still validates every value on save.
 */
import { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import type * as Leaflet from 'leaflet';
import { removeLeafletMap } from '@/lib/removeLeafletMap';
import type { WorkSite } from '@/lib/hr/types';

export type LatLng = { lat: number; lng: number };

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
const GREEN = '#047857';
/** Centre of India — the view before any site exists. */
const INDIA: LatLng = { lat: 20.59, lng: 78.96 };

/** Round to 6 decimals (~11 cm) — enough, and keeps the inputs readable. */
export const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** A valid lat/lng pair, or null — the inputs may hold half-typed text. */
export function parseLatLng(lat: string | number, lng: string | number): LatLng | null {
  if (lat === '' || lng === '') return null;
  const a = Number(lat);
  const b = Number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < -90 || a > 90 || b < -180 || b > 180) return null;
  return { lat: a, lng: b };
}

/**
 * Pull a "lat,lng" out of what HR pastes: plain "9.98, 76.29", a Google Maps
 * link with "@9.98,76.29,17z", or "?q=9.98,76.29".
 */
export function latLngFromText(text: string): LatLng | null {
  const t = text.trim();
  const at = t.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
  const q = t.match(/[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
  const plain = t.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  const m = at || q || plain;
  return m ? parseLatLng(m[1], m[2]) : null;
}

function useLeaflet(): typeof Leaflet | null {
  const [L, setL] = useState<typeof Leaflet | null>(null);
  useEffect(() => {
    let live = true;
    void import('leaflet').then((mod) => {
      if (live) setL((mod as unknown as { default?: typeof Leaflet }).default ?? (mod as unknown as typeof Leaflet));
    });
    return () => { live = false; };
  }, []);
  return L;
}

function pinIcon(L: typeof Leaflet) {
  // Static markup only — no user text goes into this HTML.
  return L.divIcon({
    className: '',
    html: `<div style="width:22px;height:22px;border-radius:50% 50% 50% 0;background:${GREEN};transform:rotate(-45deg);border:3px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"></div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 22],
  });
}

export function SiteLocationPicker({ value, radiusM, onChange, height = 280 }: {
  value: LatLng | null;
  radiusM: number;
  onChange: (p: LatLng) => void;
  height?: number;
}) {
  const L = useLeaflet();
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const pin = useRef<Leaflet.Marker | null>(null);
  const circle = useRef<Leaflet.Circle | null>(null);
  const change = useRef(onChange);
  useEffect(() => { change.current = onChange; }, [onChange]);

  // Create the map once.
  useEffect(() => {
    if (!L || !box.current || map.current) return undefined;
    const m = L.map(box.current, { scrollWheelZoom: false });
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(m);
    m.on('click', (e: Leaflet.LeafletMouseEvent) => change.current({ lat: round6(e.latlng.lat), lng: round6(e.latlng.lng) }));
    m.setView(value ?? INDIA, value ? 17 : 5);
    map.current = m;
    return () => { removeLeafletMap(m); map.current = null; pin.current = null; circle.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the first view only; later moves go through the effect below
  }, [L]);

  // Keep the pin + circle where the form says.
  useEffect(() => {
    const m = map.current;
    if (!L || !m) return;
    if (!value) {
      pin.current?.remove(); pin.current = null;
      circle.current?.remove(); circle.current = null;
      return;
    }
    const r = Number.isFinite(radiusM) && radiusM > 0 ? radiusM : 0;
    if (!pin.current) {
      pin.current = L.marker(value, { draggable: true, icon: pinIcon(L), keyboard: true, title: 'Site centre — drag to move' }).addTo(m);
      pin.current.on('dragend', () => {
        const p = pin.current!.getLatLng();
        change.current({ lat: round6(p.lat), lng: round6(p.lng) });
      });
      circle.current = L.circle(value, { radius: r, color: GREEN, weight: 2, fillOpacity: 0.15, interactive: false }).addTo(m);
      if (m.getZoom() < 15) m.setView(value, 17);
    } else {
      pin.current.setLatLng(value);
      circle.current?.setLatLng(value).setRadius(r);
    }
    if (!m.getBounds().contains(value)) m.panTo(value);
  }, [L, value, radiusM]);

  const useMyLocation = () => {
    navigator.geolocation?.getCurrentPosition(
      (pos) => {
        const p = { lat: round6(pos.coords.latitude), lng: round6(pos.coords.longitude) };
        change.current(p);
        map.current?.setView(p, 17);
      },
      () => undefined,
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };

  return (
    <div>
      <div
        ref={box}
        style={{ height }}
        className="z-0 w-full overflow-hidden rounded-lg border border-gray-200 bg-gray-100"
        role="application"
        aria-label="Map: click to place the site centre, or drag the pin"
      />
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
        <span>{value ? 'Drag the pin or click the map to move the centre.' : 'Click the map where the site is.'} The green circle is where staff can clock in.</span>
        {typeof navigator !== 'undefined' && 'geolocation' in navigator && (
          <button type="button" onClick={useMyLocation} className="font-semibold text-emerald-700 hover:underline">Use my current location</button>
        )}
      </div>
    </div>
  );
}

export function SitesOverviewMap({ sites, height = 260 }: { sites: WorkSite[]; height?: number }) {
  const L = useLeaflet();
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);

  useEffect(() => {
    if (!L || !box.current || map.current) return undefined;
    const m = L.map(box.current, { scrollWheelZoom: false });
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    map.current = m;
    return () => { removeLeafletMap(m); map.current = null; layer.current = null; };
  }, [L]);

  useEffect(() => {
    const m = map.current;
    if (!L || !m || !layer.current) return;
    layer.current.clearLayers();
    const bounds = L.latLngBounds([]);
    for (const s of sites) {
      const c = L.circle([s.lat, s.lng], {
        radius: s.radiusM, color: s.active ? GREEN : '#9ca3af', weight: 2, fillOpacity: s.active ? 0.15 : 0.05,
      });
      // bindTooltip with an element (textContent), never an HTML string: a site name is text.
      const label = document.createElement('span');
      label.textContent = `${s.name} · ${s.radiusM} m${s.active ? '' : ' (off)'}`;
      c.bindTooltip(label, { permanent: true, direction: 'top' });
      layer.current.addLayer(c);
      bounds.extend(L.latLng(s.lat, s.lng).toBounds(s.radiusM * 2));
    }
    if (bounds.isValid()) m.fitBounds(bounds, { padding: [24, 24], maxZoom: 17, animate: false });
    else m.setView(INDIA, 5);
  }, [L, sites]);

  return (
    <div
      ref={box}
      style={{ height }}
      className="z-0 w-full overflow-hidden rounded-lg border border-gray-200 bg-gray-100"
      aria-label="Map of all work sites"
      role="img"
    />
  );
}
