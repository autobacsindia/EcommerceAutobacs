/**
 * The page the work-site map WebView shows: Leaflet + OpenStreetMap tiles —
 * no map API key, no account. Each site is a green circle of its allowed
 * radius; the phone's position is a blue dot with its accuracy ring, moved by
 * `setMe(lat, lng, accuracyM)` (see src/ui/SiteMap.tsx).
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
  .leaflet-control-attribution { font-size: 9px; }
  .site-label { background: ${palette.white}; border: 1px solid ${palette.line}; border-radius: 6px; padding: 1px 6px;
    font: 600 11px -apple-system, Roboto, sans-serif; color: ${palette.ink}; white-space: nowrap; box-shadow: none; }
  .site-label:before { display: none; }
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
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap'
  }).on('tileerror', function () { post('tileerror'); }).addTo(map);
  var bounds = L.latLngBounds([]);
  sites.forEach(function (s) {
    L.circle([s.lat, s.lng], { radius: s.radiusM, color: '${palette.green}', weight: 2, fillColor: '${palette.green}', fillOpacity: 0.15 }).addTo(map);
    // An element with textContent, never an HTML string: a site name is text.
    var label = document.createElement('span');
    label.textContent = s.name;
    L.circleMarker([s.lat, s.lng], { radius: 3, color: '${palette.green}', fillOpacity: 1 }).addTo(map)
      .bindTooltip(label, { permanent: true, direction: 'top', className: 'site-label', offset: [0, -4] });
    // From the centre + radius, not c.getBounds(): that needs the map to have a view already.
    bounds.extend(L.latLng(s.lat, s.lng).toBounds(s.radiusM * 2));
  });
  if (bounds.isValid()) map.fitBounds(bounds, { padding: [16, 16], animate: false }); else map.setView([20.6, 78.9], 4);
  var me = null, ring = null, framed = false;
  window.setMe = function (lat, lng, acc) {
    var ll = [lat, lng];
    if (!me) {
      ring = L.circle(ll, { radius: acc || 0, color: '${palette.info}', weight: 1, fillColor: '${palette.info}', fillOpacity: 0.1 }).addTo(map);
      me = L.circleMarker(ll, { radius: 7, color: '${palette.white}', weight: 3, fillColor: '${palette.info}', fillOpacity: 1 }).addTo(map);
    } else { me.setLatLng(ll); ring.setLatLng(ll); ring.setRadius(acc || 0); }
    if (!framed) {
      framed = true;
      var b = bounds.isValid() ? L.latLngBounds(bounds.getSouthWest(), bounds.getNorthEast()).extend(ll) : L.latLngBounds([ll]);
      map.fitBounds(b, { padding: [24, 24], maxZoom: 17, animate: false });
    }
  };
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
