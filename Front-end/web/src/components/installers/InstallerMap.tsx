'use client';

/**
 * The Installer Finder map: OpenStreetMap tiles through Leaflet (free, no API
 * key — the same stack as the HR work-site map), a green pin per installer, and
 * pins that would overlap grouped into a numbered green bubble (clusterPoints,
 * re-run on every zoom). Clicking a pin opens its card: name, address, phone,
 * "Directions" (Google Maps, no key needed) and "View details".
 *
 * Loaded with next/dynamic({ ssr: false }) by the finder, so Leaflet never runs
 * on the server and never weighs on the first paint. Popups are built from DOM
 * nodes with textContent — installer names are staff-typed text, never HTML.
 */
import { useEffect, useRef, useState } from 'react';
import 'leaflet/dist/leaflet.css';
import type * as Leaflet from 'leaflet';
import { removeLeafletMap } from '@/lib/removeLeafletMap';
import {
  INDIA_CENTER, INDIA_ZOOM, PIN_GREEN, clusterPoints, formatPhone, fullAddress, installerPath, telHref,
  type InstallerSummary, type LatLng,
} from '@/lib/installers';

const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
/** At or past this zoom every pin is drawn on its own, even when two touch. */
/** The mainland, top to bottom and Gujarat to Arunachal. */
const INDIA_FRAME: [[number, number], [number, number]] = [[8.0, 68.2], [35.5, 97.4]];
const NO_CLUSTER_ZOOM = 14;

export interface MapArea {
  lat: number;
  lng: number;
  /** [south, west, north, east] */
  bbox?: [number, number, number, number] | null;
}

export interface InstallerMapProps {
  installers: InstallerSummary[];
  /** The installer to open (a list card was tapped). */
  selectedSlug?: string | null;
  onSelect?: (slug: string) => void;
  /** Where "near me" found the visitor; drawn as a blue dot. */
  userLocation?: LatLng | null;
  /** Changes whenever the visible set should be re-framed (filters, near me). */
  fitKey?: string;
  /** The "Enter area" box found a place: frame it (its box, or a town-sized view around it). */
  area?: MapArea | null;
  height?: number | string;
  /** Detail page: a single pin, no "View details" link. */
  single?: boolean;
  ariaLabel?: string;
  /** Staff editor: a click on the map reports the point (used to place the pin). */
  onPick?: (p: LatLng) => void;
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

// Static markup only — no installer text goes into these HTML strings.
const pinHtml = (selected: boolean) =>
  `<span class="if-pin${selected ? ' is-selected' : ''}" style="--pin:${PIN_GREEN}"><span class="if-pin-dot"></span></span>`;
const clusterHtml = (n: number) => `<span class="if-cluster" style="--pin:${PIN_GREEN}">${Math.min(n, 999)}</span>`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function link(href: string, className: string, text: string, external: boolean) {
  const a = el('a', className, text);
  a.href = href;
  if (external) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  return a;
}

function popupFor(it: InstallerSummary, single: boolean): HTMLElement {
  const box = el('div', 'if-pop');
  box.append(el('strong', 'if-pop-name', it.name));
  box.append(el('span', 'if-pop-addr', fullAddress(it)));
  const tel = telHref(it.phone);
  if (tel) box.append(link(tel, 'if-pop-phone', formatPhone(it.phone), false));
  const actions = el('div', 'if-pop-actions');
  actions.append(link(it.directionsUrl, 'if-pop-btn if-pop-btn-primary', 'Directions', true));
  if (!single) actions.append(link(installerPath(it.slug), 'if-pop-btn', 'View details', false));
  else actions.append(link(it.mapsUrl, 'if-pop-btn', 'Open in Google Maps', true));
  box.append(actions);
  return box;
}

export default function InstallerMap({
  installers, selectedSlug = null, onSelect, userLocation = null, fitKey = '', area = null, height = 520, single = false,
  ariaLabel = 'Map of Autobacs installers across India', onPick,
}: InstallerMapProps) {
  const L = useLeaflet();
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const markers = useRef(new Map<string, Leaflet.Marker>());
  const me = useRef<Leaflet.CircleMarker | null>(null);
  const [zoom, setZoom] = useState(INDIA_ZOOM);
  /** A pin to open once the redraw at the new zoom has created it. */
  const pendingOpen = useRef<string | null>(null);
  const select = useRef(onSelect);
  useEffect(() => { select.current = onSelect; }, [onSelect]);
  const pick = useRef(onPick);
  useEffect(() => { pick.current = onPick; }, [onPick]);

  // Create the map once.
  useEffect(() => {
    if (!L || !box.current || map.current) return undefined;
    const m = L.map(box.current, {
      center: [INDIA_CENTER.lat, INDIA_CENTER.lng],
      zoom: INDIA_ZOOM,
      minZoom: 4,
      maxZoom: 18,
      zoomSnap: 0.5, // half steps: the whole of India fills the box instead of floating small
      scrollWheelZoom: false, // the page scrolls past the map; pinch / buttons still zoom
      worldCopyJump: false,
    });
    L.tileLayer(TILE_URL, { maxZoom: 19, attribution: TILE_ATTRIBUTION }).addTo(m);
    layer.current = L.layerGroup().addTo(m);
    m.on('zoomend', () => setZoom(m.getZoom()));
    // Keep tiles filling the box when the layout changes size (rotate, resize).
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => m.invalidateSize({ animate: false })) : null;
    resize?.observe(box.current);
    // A click on the map (not a pin) turns wheel zoom on — the visitor is now "in" the map.
    m.on('click', (e: Leaflet.LeafletMouseEvent) => {
      m.scrollWheelZoom.enable();
      pick.current?.({ lat: Math.round(e.latlng.lat * 1e6) / 1e6, lng: Math.round(e.latlng.lng * 1e6) / 1e6 });
    });
    map.current = m;
    const pins = markers.current;
    return () => { resize?.disconnect(); removeLeafletMap(m); map.current = null; layer.current = null; pins.clear(); me.current = null; };
  }, [L]);

  // Draw pins and clusters for this zoom.
  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!L || !m || !g) return;
    g.clearLayers();
    markers.current.clear();
    const groups = zoom >= NO_CLUSTER_ZOOM || single
      ? installers.map((it) => ({ lat: it.lat, lng: it.lng, items: [it] }))
      : clusterPoints(installers, zoom);
    for (const c of groups) {
      if (c.items.length === 1) {
        const it = c.items[0];
        const marker = L.marker([it.lat, it.lng], {
          icon: L.divIcon({ className: 'if-pin-wrap', html: pinHtml(it.slug === selectedSlug), iconSize: [30, 40], iconAnchor: [15, 40], popupAnchor: [0, -36] }),
          title: it.name,
          alt: it.name,
          keyboard: true,
          riseOnHover: true,
        });
        marker.bindPopup(() => popupFor(it, single), { maxWidth: 280, minWidth: 220, autoPanPadding: [24, 24] });
        marker.on('click', () => select.current?.(it.slug));
        g.addLayer(marker);
        markers.current.set(it.slug, marker);
      } else {
        const bounds = L.latLngBounds(c.items.map((i) => [i.lat, i.lng] as [number, number]));
        const bubble = L.marker([c.lat, c.lng], {
          icon: L.divIcon({ className: 'if-cluster-wrap', html: clusterHtml(c.items.length), iconSize: [44, 44], iconAnchor: [22, 22] }),
          title: `${c.items.length} installers — tap to zoom in`,
          keyboard: true,
        });
        bubble.on('click', () => m.fitBounds(bounds.pad(0.3), { maxZoom: NO_CLUSTER_ZOOM, animate: true }));
        g.addLayer(bubble);
      }
    }
    const want = pendingOpen.current;
    if (want && markers.current.has(want)) {
      pendingOpen.current = null;
      markers.current.get(want)?.openPopup();
    }
  }, [L, installers, zoom, selectedSlug, single]);

  // Re-frame when the visible set changes (filters, near me) — not on every redraw.
  useEffect(() => {
    const m = map.current;
    if (!L || !m) return;
    // The box may have been sized after the map was made (CSS grid, lazy load):
    // measure again first, or the fit is computed for the wrong size.
    m.invalidateSize({ animate: false });
    const pts: Array<[number, number]> = installers.map((i) => [i.lat, i.lng]);
    if (area) {
      // The visitor typed an area: zoom to it, town-level at least, street-level at most.
      const b = area.bbox;
      if (b && b.every(Number.isFinite) && (b[2] - b[0] > 0.0005 || b[3] - b[1] > 0.0005)) {
        m.fitBounds([[b[0], b[1]], [b[2], b[3]]], { maxZoom: 15, animate: true });
      } else {
        m.setView([area.lat, area.lng], 14, { animate: true });
      }
    } else if (userLocation) {
      // Near me: the visitor plus their three nearest installers (the list is already sorted).
      const near: Array<[number, number]> = [[userLocation.lat, userLocation.lng], ...pts.slice(0, 3)];
      m.fitBounds(L.latLngBounds(near).pad(0.2), { maxZoom: 13, animate: true });
    } else if (pts.length === 1) {
      m.setView(pts[0], single ? 15 : 13, { animate: !single });
    } else if (pts.length > 1) {
      m.fitBounds(L.latLngBounds(pts).pad(0.05), { maxZoom: 12, animate: true });
    } else {
      // No pins (none added yet, or nothing matches): show the whole country, Kashmir to Kanyakumari.
      m.fitBounds(INDIA_FRAME);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fitKey is the deliberate trigger
  }, [L, fitKey, userLocation, single, area]);

  // The visitor's own dot.
  useEffect(() => {
    const m = map.current;
    if (!L || !m) return;
    me.current?.remove();
    me.current = null;
    if (userLocation) {
      me.current = L.circleMarker([userLocation.lat, userLocation.lng], {
        radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1, interactive: false,
      }).addTo(m);
    }
  }, [L, userLocation]);

  // A list card was tapped: bring its pin into view and open it.
  useEffect(() => {
    const m = map.current;
    if (!L || !m || !selectedSlug) return;
    const it = installers.find((i) => i.slug === selectedSlug);
    if (!it) return;
    if (m.getZoom() < NO_CLUSTER_ZOOM) {
      // The redraw at the new zoom opens it (see the draw effect).
      pendingOpen.current = selectedSlug;
      m.setView([it.lat, it.lng], NO_CLUSTER_ZOOM, { animate: true });
    } else {
      m.panTo([it.lat, it.lng]);
      markers.current.get(selectedSlug)?.openPopup();
    }
  }, [L, selectedSlug, installers]);

  return (
    <div
      ref={box}
      className="if-map"
      style={{ height }}
      role="region"
      aria-label={ariaLabel}
    />
  );
}
