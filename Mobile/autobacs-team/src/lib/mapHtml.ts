/**
 * The page the work-site map WebView shows: Leaflet + OpenStreetMap tiles —
 * no map API key, no account. Streets are toned down to a pale wash; each site
 * is a green pin inside a dotted circle of its allowed radius; the phone is a
 * pulsing blue dot with its accuracy ring, moved by `setMe(lat, lng, accuracyM)`
 * (see src/ui/SiteMap.tsx). Outside the circle a dotted line points the way in.
 *
 * Leaflet is pinned to one version with Subresource Integrity, so a changed
 * file on the CDN is refused instead of run.
 */
import type { WorkSite } from '../api/types';
import { palette } from '../theme';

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

export function siteMapHtml(sites: WorkSite[]): string {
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

  .pin { width: 34px; height: 34px; border-radius: 50% 50% 50% 4px; transform: rotate(-45deg);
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
</style>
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

/** The JS the WebView runs when the recentre button is tapped. */
export const RECENTER_SCRIPT = 'window.recenter && window.recenter(); true;';
