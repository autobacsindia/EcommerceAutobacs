/**
 * The pages the work-site map WebView shows. No map API key, no account.
 *
 * `siteMapHtml` is the one people see: MapLibre GL drawing OpenFreeMap vector
 * tiles, recoloured here into the app's own palette — smooth zoom, sharp text
 * at every size, no clutter icons. `siteMapFallbackHtml` is the older Leaflet +
 * OpenStreetMap picture-tile page; SiteMap.tsx switches to it when the vector
 * map cannot start (no WebGL, the tile host is down, a slow network).
 *
 * Both draw the same things, described for the fallback below. Streets are toned down to a pale wash; each site
 * is a green pin inside a dotted circle of its allowed radius; the phone is a
 * pulsing blue dot with its accuracy ring, moved by `setMe(lat, lng, accuracyM)`
 * (see src/ui/SiteMap.tsx). Outside the circle a dotted line points the way in.
 *
 * Leaflet is pinned to one version with Subresource Integrity, so a changed
 * file on the CDN is refused instead of run.
 */
import type { WorkSite } from '../api/types';
import { palette } from '../theme';

export const MAPLIBRE_VERSION = '4.7.1';
const MAPLIBRE_JS_SRI = 'sha384-SYKAG6cglRMN0RVvhNeBY0r3FYKNOJtznwA0v7B5Vp9tr31xAHsZC0DqkQ/pZDmj';
const MAPLIBRE_CSS_SRI = 'sha384-MinO0mNliZ3vwppuPOUnGa+iq619pfMhLVUXfC4LHwSCvF9H+6P/KO4Q7qBOYV5V';
/** OpenFreeMap: free vector tiles of OpenStreetMap data, no key and no sign-up. */
export const VECTOR_STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
/** How long the vector map may take to draw before the fallback takes over. */
export const VECTOR_START_TIMEOUT_MS = 12000;

/** The map's own colours — the app palette, plus a quiet blue for water. */
const MAP = {
  land: '#f4f6f5',
  block: '#eef1ef',
  building: '#e4e9e6',
  park: '#d9ebdf',
  water: '#cfe2ec',
  road: '#ffffff',
  roadEdge: '#dde3e0',
  rail: '#d2d8d5',
  label: '#6b7471',
  place: '#333838',
} as const;

export const LEAFLET_VERSION = '1.9.4';
const LEAFLET_CSS_SRI = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
const LEAFLET_JS_SRI = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';

/**
 * OpenStreetMap's tile policy needs a Referer; the WebView loads this page with
 * this base URL so tile requests carry one.
 */
export const MAP_BASE_URL = 'https://autobacsindia.com/';

/** JSON safe to drop inside <script>: no "</script>", no U+2028/2029. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(new RegExp('\u2028', 'g'), '\\u2028')
    .replace(new RegExp('\u2029', 'g'), '\\u2029');
}

/** White building glyph inside the site pin (drawn here — no icon font in the WebView). */
const PIN_SVG =
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M4 21V6l8-3 8 3v15"/><path d="M9 21v-5h6v5"/><path d="M9 9h.01M15 9h.01M9 12.5h.01M15 12.5h.01"/></svg>';

/** The pin, the name pill and the pulsing dot — the same on both pages. */
const MARKER_CSS = `  .pin { width: 34px; height: 34px; border-radius: 50% 50% 50% 4px; transform: rotate(-45deg);
    background: linear-gradient(145deg, ${palette.green}, ${palette.greenDeep}); border: 2.5px solid ${palette.white};
    box-shadow: 0 5px 12px rgba(8, 74, 41, 0.38); display: flex; align-items: center; justify-content: center; box-sizing: border-box; }
  .pin svg { transform: rotate(45deg); }

  .site-label { background: ${palette.white}; border: 0; border-radius: 999px; padding: 4px 10px;
    font: 700 11.5px -apple-system, Roboto, sans-serif; color: ${palette.ink}; white-space: nowrap; letter-spacing: 0.1px;
    box-shadow: 0 3px 10px rgba(15, 17, 17, 0.16); }
  .site-label:before { display: none; }

  .me { position: relative; width: 22px; height: 22px; }
  .me i { position: absolute; inset: 3px; border-radius: 50%; background: ${palette.info}; border: 3px solid ${palette.white};
    box-shadow: 0 2px 8px rgba(31, 79, 153, 0.55); box-sizing: border-box; }
  .me b { position: absolute; inset: 0; border-radius: 50%; background: ${palette.info}; opacity: 0.35;
    animation: pulse 2.2s ease-out infinite; }
  @keyframes pulse { 0% { transform: scale(0.6); opacity: 0.45; } 100% { transform: scale(2.6); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .me b { animation: none; opacity: 0; } }
`;

export function siteMapHtml(sites: WorkSite[]): string {
  const data = sites.map((s) => ({ name: s.name, lat: s.lat, lng: s.lng, radiusM: s.radiusM }));
  const cdn = `https://unpkg.com/maplibre-gl@${MAPLIBRE_VERSION}/dist`;
  return `<!doctype html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="${cdn}/maplibre-gl.css" integrity="${MAPLIBRE_CSS_SRI}" crossorigin="anonymous">
<style>
  html, body, #map { height: 100%; margin: 0; background: ${MAP.land}; }
  #map:after { content: ''; position: absolute; inset: 0; z-index: 5; pointer-events: none;
    box-shadow: inset 0 0 26px rgba(15, 17, 17, 0.06); }
  /* The credit, always readable, as one quiet line (the library's own is a pop-up button). */
  #credit { position: absolute; right: 0; bottom: 0; z-index: 6; font: 500 9px -apple-system, Roboto, sans-serif;
    color: ${palette.muted}; background: rgba(255, 255, 255, 0.85); border-radius: 8px 0 0 0; padding: 2px 7px; }
${MARKER_CSS}</style>
</head><body>
<div id="map"></div>
<div id="credit">&copy; OpenFreeMap &middot; OpenMapTiles &middot; OpenStreetMap</div>
<script src="${cdn}/maplibre-gl.js" integrity="${MAPLIBRE_JS_SRI}" crossorigin="anonymous"></script>
<script>
(function () {
  var done = false;
  var post = function (m) { try { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(m); } catch (e) {} };
  // One verdict per page: 'ready' or 'error', never both.
  var settle = function (m) { if (done) return; done = true; post(m); };
  if (!window.maplibregl) { settle('error'); return; }
  setTimeout(function () { settle('error'); }, ${VECTOR_START_TIMEOUT_MS});
  var sites = ${scriptJson(data)};
  var C = ${scriptJson(MAP)};

  // Recolour the stock style into the app's palette. Unknown layers are left as they come.
  var brand = function (style) {
    (style.layers || []).forEach(function (l) {
      var id = l.id, src = l['source-layer'];
      l.paint = l.paint || {}; l.layout = l.layout || {};
      if (l.type === 'background') l.paint['background-color'] = C.land;
      else if (l.type === 'fill') {
        if (src === 'water') l.paint['fill-color'] = C.water;
        else if (src === 'park' || id === 'landcover_wood') { l.paint['fill-color'] = C.park; l.paint['fill-opacity'] = 0.9; }
        else if (src === 'landuse') l.paint['fill-color'] = C.block;
        else if (src === 'building') { l.paint['fill-color'] = C.building; l.paint['fill-outline-color'] = C.roadEdge; }
      } else if (l.type === 'line') {
        if (src === 'waterway') l.paint['line-color'] = C.water;
        else if (src === 'transportation') {
          l.paint['line-color'] = id.indexOf('rail') === 0 ? C.rail : id.indexOf('casing') > -1 ? C.roadEdge : C.road;
        }
      } else if (l.type === 'symbol') {
        if (id.indexOf('shield') > -1) { l.layout.visibility = 'none'; return; }
        l.paint['text-color'] = src === 'place' ? C.place : C.label;
        l.paint['text-halo-color'] = C.land;
        l.paint['text-halo-width'] = 1.4;
      }
    });
    return style;
  };

  var M = 111320; // metres in one degree of latitude
  var ring = function (lat, lng, r) {
    var pts = [], k = Math.cos(lat * Math.PI / 180) || 1e-6;
    for (var i = 0; i <= 64; i++) {
      var t = i / 64 * 2 * Math.PI;
      pts.push([lng + (r * Math.cos(t)) / (M * k), lat + (r * Math.sin(t)) / M]);
    }
    return pts;
  };
  var dist = function (a, b) {
    var R = 6371000, p = Math.PI / 180, dLat = (b[0] - a[0]) * p, dLng = (b[1] - a[1]) * p;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a[0] * p) * Math.cos(b[0] * p) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  };
  var box = function (pts) {
    if (!pts.length) return null;
    var b = new maplibregl.LngLatBounds(pts[0], pts[0]);
    pts.forEach(function (p) { b.extend(p); });
    return b;
  };
  var sitePts = [];
  sites.forEach(function (s) { ring(s.lat, s.lng, s.radiusM).forEach(function (p) { sitePts.push(p); }); });
  var empty = { type: 'FeatureCollection', features: [] };

  var start = function (style) {
    var map;
    try {
      map = new maplibregl.Map({ container: 'map', style: brand(style), attributionControl: false,
        dragRotate: false, pitchWithRotate: false, touchPitch: false, fadeDuration: 120,
        center: sites.length ? [sites[0].lng, sites[0].lat] : [78.9, 20.6], zoom: sites.length ? 15 : 3.5 });
    } catch (e) { settle('error'); return; }
    map.touchZoomRotate.disableRotation();
    // Before the first frame an error means "cannot draw"; afterwards it is one missed tile.
    map.on('error', function () { if (!done) settle('error'); });

    var last = null, framed = false, meMarker = null;
    var frame = function () { return box(last ? sitePts.concat([[last[1], last[0]]]) : sitePts); };
    var fit = function (animate) {
      var b = frame();
      if (b) map.fitBounds(b, { padding: { top: 62, left: 28, right: 28, bottom: 28 }, maxZoom: 17, duration: animate ? 600 : 0 });
    };
    fit(false);

    map.on('load', function () {
      map.addSource('areas', { type: 'geojson', data: { type: 'FeatureCollection', features: sites.map(function (s, i) {
        return { type: 'Feature', properties: { i: i }, geometry: { type: 'Polygon', coordinates: [ring(s.lat, s.lng, s.radiusM)] } };
      }) } });
      map.addSource('acc', { type: 'geojson', data: empty });
      map.addSource('path', { type: 'geojson', data: empty });
      map.addLayer({ id: 'areas-fill', type: 'fill', source: 'areas', paint: { 'fill-color': '${palette.green}', 'fill-opacity': 0.12 } });
      // Dotted edge while you are outside an area; solid once you are in it.
      map.addLayer({ id: 'areas-dots', type: 'line', source: 'areas', layout: { 'line-cap': 'round' },
        paint: { 'line-color': '${palette.green}', 'line-width': 2.5, 'line-dasharray': [0.1, 2.6] } });
      map.addLayer({ id: 'areas-solid', type: 'line', source: 'areas', filter: ['==', ['get', 'i'], -1],
        paint: { 'line-color': '${palette.green}', 'line-width': 2.5 } });
      map.addLayer({ id: 'acc', type: 'fill', source: 'acc', paint: { 'fill-color': '${palette.info}', 'fill-opacity': 0.12 } });
      map.addLayer({ id: 'path', type: 'line', source: 'path', layout: { 'line-cap': 'round' },
        paint: { 'line-color': '${palette.ink2}', 'line-opacity': 0.7, 'line-width': 2.5, 'line-dasharray': [0.1, 2.6] } });

      sites.forEach(function (s) {
        var pin = document.createElement('div');
        pin.innerHTML = '<div class="pin">${PIN_SVG}</div>';
        new maplibregl.Marker({ element: pin, anchor: 'bottom', offset: [0, 6] }).setLngLat([s.lng, s.lat]).addTo(map);
        // textContent, never an HTML string: a site name is text.
        var label = document.createElement('div');
        label.className = 'site-label';
        label.textContent = s.name;
        new maplibregl.Marker({ element: label, anchor: 'bottom', offset: [0, -42] }).setLngLat([s.lng, s.lat]).addTo(map);
      });

      // The nearest work area by distance to its EDGE — the same pick the sign above the map makes.
      var nearest = function (ll) {
        var best = null;
        sites.forEach(function (s, i) {
          var d = dist(ll, [s.lat, s.lng]);
          if (!best || d - s.radiusM < best.d - best.s.radiusM) best = { s: s, d: d, i: i };
        });
        return best;
      };
      var draw = function () {
        if (!last) return;
        var lat = last[0], lng = last[1], acc = last[2];
        if (!meMarker) {
          var el = document.createElement('div');
          el.innerHTML = '<div class="me"><b></b><i></i></div>';
          el.style.zIndex = '3';
          meMarker = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map);
        } else meMarker.setLngLat([lng, lat]);
        map.getSource('acc').setData(acc > 0
          ? { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring(lat, lng, acc)] } } : empty);
        var n = nearest([lat, lng]);
        var inside = !!n && n.d <= n.s.radiusM;
        map.getSource('path').setData(n && !inside
          ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[lng, lat], [n.s.lng, n.s.lat]] } } : empty);
        var idx = inside ? n.i : -1;
        map.setFilter('areas-solid', ['==', ['get', 'i'], idx]);
        map.setFilter('areas-dots', ['!=', ['get', 'i'], idx]);
        map.setPaintProperty('areas-fill', 'fill-opacity', ['case', ['==', ['get', 'i'], idx], 0.2, 0.12]);
        if (!framed) { framed = true; fit(false); }
      };
      window.setMe = function (lat, lng, acc) { last = [lat, lng, acc || 0]; draw(); };
      /** The round "show me and my work site" button. */
      window.recenter = function () { fit(true); };
      settle('ready');
      // Only the site form listens to this (parsePick); on Today a tap does nothing.
      map.on('click', function (e) { post('pick:' + e.lngLat.lat + ',' + e.lngLat.lng); });
    });
  };

  fetch('${VECTOR_STYLE_URL}').then(function (r) { if (!r.ok) throw new Error('style'); return r.json(); })
    .then(start).catch(function () { settle('error'); });
})();
</script>
</body></html>`;
}

/** The Leaflet + OpenStreetMap page used when the vector map cannot start. */
export function siteMapFallbackHtml(sites: WorkSite[]): string {
  const data = sites.map((s) => ({ name: s.name, lat: s.lat, lng: s.lng, radiusM: s.radiusM }));
  const cdn = `https://unpkg.com/leaflet@${LEAFLET_VERSION}/dist`;
  return `<!doctype html>
<html><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="${cdn}/leaflet.css" integrity="${LEAFLET_CSS_SRI}" crossorigin="">
<style>
  html, body, #map { height: 100%; margin: 0; background: ${palette.page}; }
  /* Calm, pale streets so the green work area and the blue dot are what the eye lands on. */
  .leaflet-tile-pane { filter: saturate(0.22) contrast(0.94) brightness(1.05); }
  /* A soft inner edge, so the map sits in its card instead of ending at a hard cut. */
  #map:after { content: ''; position: absolute; inset: 0; z-index: 650; pointer-events: none;
    box-shadow: inset 0 0 26px rgba(15, 17, 17, 0.07); }
  .leaflet-control-attribution { font: 500 9px -apple-system, Roboto, sans-serif; color: ${palette.muted};
    background: rgba(255, 255, 255, 0.82) !important; border-radius: 8px 0 0 0; padding: 1px 6px; }
  .leaflet-control-attribution a { color: ${palette.muted}; text-decoration: none; }
  .leaflet-div-icon { background: none; border: 0; }

${MARKER_CSS}</style>
</head><body>
<div id="map"></div>
<script src="${cdn}/leaflet.js" integrity="${LEAFLET_JS_SRI}" crossorigin=""></script>
<script>
(function () {
  var post = function (m) { try { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(m); } catch (e) {} };
  if (!window.L) { post('error'); return; }
  var sites = ${scriptJson(data)};
  var map = L.map('map', { zoomControl: false, attributionControl: true });
  map.attributionControl.setPrefix(false);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    // Sharp streets on phone screens instead of stretched, blurry ones.
    detectRetina: true,
    attribution: '&copy; OpenStreetMap'
  }).on('tileerror', function () { post('tileerror'); }).addTo(map);
  var pin = L.divIcon({ className: '', html: '<div class="pin">${PIN_SVG}</div>', iconSize: [34, 34], iconAnchor: [17, 40] });
  var bounds = L.latLngBounds([]);
  var areas = [];
  sites.forEach(function (s) {
    // Two rings: a wide soft glow under a crisp dashed edge.
    L.circle([s.lat, s.lng], { radius: s.radiusM, stroke: false, fillColor: '${palette.green}', fillOpacity: 0.1, interactive: false }).addTo(map);
    areas.push(L.circle([s.lat, s.lng], { radius: s.radiusM, color: '${palette.green}', weight: 2, dashArray: '2 7', lineCap: 'round',
      fillColor: '${palette.green}', fillOpacity: 0.06, interactive: false }).addTo(map));
    // An element with textContent, never an HTML string: a site name is text.
    var label = document.createElement('span');
    label.textContent = s.name;
    L.marker([s.lat, s.lng], { icon: pin, interactive: false, keyboard: false }).addTo(map)
      .bindTooltip(label, { permanent: true, direction: 'top', className: 'site-label', offset: [0, -44] });
    // From the centre + radius, not c.getBounds(): that needs the map to have a view already.
    bounds.extend(L.latLng(s.lat, s.lng).toBounds(s.radiusM * 2));
  });
  var PAD = { paddingTopLeft: [28, 62], paddingBottomRight: [28, 28], maxZoom: 17 };
  var fit = function (b, animate) { map.fitBounds(b, { paddingTopLeft: PAD.paddingTopLeft, paddingBottomRight: PAD.paddingBottomRight, maxZoom: PAD.maxZoom, animate: !!animate }); };
  if (bounds.isValid()) fit(bounds, false); else map.setView([20.6, 78.9], 4);

  var me = null, ring = null, path = null, last = null, framed = false;
  var meIcon = L.divIcon({ className: '', html: '<div class="me"><b></b><i></i></div>', iconSize: [22, 22], iconAnchor: [11, 11] });
  var frame = function () {
    if (!last) return bounds.isValid() ? bounds : null;
    return bounds.isValid() ? L.latLngBounds(bounds.getSouthWest(), bounds.getNorthEast()).extend(last) : L.latLng(last).toBounds(300);
  };
  // The nearest work area by distance to its EDGE — the same pick the sign above the map makes.
  var nearest = function (ll) {
    var best = null;
    sites.forEach(function (s, i) {
      var d = map.distance(ll, [s.lat, s.lng]);
      if (!best || d - s.radiusM < best.d - best.s.radiusM) best = { s: s, d: d, i: i };
    });
    return best;
  };
  window.setMe = function (lat, lng, acc) {
    var ll = [lat, lng];
    last = ll;
    if (!me) {
      ring = L.circle(ll, { radius: acc || 0, stroke: false, fillColor: '${palette.info}', fillOpacity: 0.12, interactive: false }).addTo(map);
      path = L.polyline([], { color: '${palette.ink2}', weight: 2.5, opacity: 0.7, dashArray: '1 7', lineCap: 'round', interactive: false }).addTo(map);
      me = L.marker(ll, { icon: meIcon, interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(map);
    } else { me.setLatLng(ll); ring.setLatLng(ll); ring.setRadius(acc || 0); }
    // Outside every area: a dotted line to the nearest one. Inside: its edge turns solid.
    var n = nearest(ll);
    var inside = !!n && n.d <= n.s.radiusM;
    path.setLatLngs(n && !inside ? [ll, [n.s.lat, n.s.lng]] : []);
    areas.forEach(function (a, i) { a.setStyle({ dashArray: inside && n.i === i ? null : '2 7', fillOpacity: inside && n.i === i ? 0.12 : 0.06 }); });
    if (!framed) { framed = true; fit(frame(), false); }
  };
  /** The round "show me and my work site" button. */
  window.recenter = function () { var b = frame(); if (b) fit(b, true); };
  map.on('click', function (e) { post('pick:' + e.latlng.lat + ',' + e.latlng.lng); });
  post('ready');
})();
</script>
</body></html>`;
}

/** The JS the WebView runs to move the blue dot. Numbers only — never text. */
export function setMeScript(lat: number, lng: number, accuracyM: number | null): string {
  const n = (x: number | null) => (typeof x === 'number' && Number.isFinite(x) ? String(x) : '0');
  return `window.setMe && window.setMe(${n(lat)}, ${n(lng)}, ${n(accuracyM)}); true;`;
}

/** The place someone tapped, from the page's 'pick:lat,lng'; null for any other message. */
export function parsePick(message: string): { lat: number; lng: number } | null {
  const m = /^pick:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(message);
  return m && Math.abs(Number(m[1])) <= 90 && Math.abs(Number(m[2])) <= 180 ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
}

/** The JS the WebView runs when the recentre button is tapped. */
export const RECENTER_SCRIPT = 'window.recenter && window.recenter(); true;';
