/**
 * Place lookup for the Installer Finder.
 *
 *   lookupPlace(input)  what the Operations team pastes when adding an installer:
 *                       a Google Maps link (any shape, incl. maps.app.goo.gl short
 *                       links), plain "lat, lng", or a full address copied from
 *                       Google. Returns the pin plus whatever address parts can be
 *                       found, so the form fills itself.
 *   lookupArea(query)   the public map's "Enter area" box: "Kakkanad", "682030" →
 *                       a centre and a bounding box to zoom to.
 *
 * ── Where the location comes from, best first ───────────────────────────────
 *   1. Coordinates written in the Google link itself (!3d…!4d… is the place pin,
 *      @lat,lng the view centre, q= / query= / ll= / destination=). Free, exact.
 *   2. A short link is expanded HERE (the browser cannot: CORS). Redirects are
 *      followed by hand, at most 5, and every hop must be https on a Google host —
 *      the server never fetches anything else on a user's behalf.
 *   3. If the final Google page carries no coordinates in its URL (some share
 *      links resolve to /place/<name>/data=…), the page is read for its place
 *      marker — never its view centre, which is a default view, not the place.
 *   4. Otherwise the text (address, or the name/address in the link) is geocoded.
 *
 * ── Geocoder ────────────────────────────────────────────────────────────────
 * Default: OpenStreetMap Nominatim (free, no key; owner's choice 2026-12-18).
 * Its usage policy asks for ≤1 request a second, an identifying User-Agent and
 * caching — all three are done here (one process-wide queue, Redis for 30 days).
 * Switch to Google by setting GEOCODER=google and GOOGLE_GEOCODING_API_KEY; no
 * code change. Google is more accurate for small Indian lanes but bills per call.
 *
 * Errors are PlaceLookupError (status 422) with a message a staff member can act
 * on. Nothing here writes to the database.
 */
import { getRedisClient, isRedisHealthy } from './redisClient.js';
import { INDIA_BOUNDS } from '../utils/indiaBounds.js';

const TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 5;
const MAX_PAGE_BYTES = 1_500_000;
const CACHE_TTL_S = 30 * 24 * 60 * 60;
const MISS_TTL_S = 6 * 60 * 60;
const NOMINATIM_GAP_MS = 1100;
const USER_AGENT = 'AutobacsIndia-InstallerFinder/1.0 (+https://autobacsindia.com)';
const NOMINATIM = 'https://nominatim.openstreetmap.org';

export class PlaceLookupError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PlaceLookupError';
    this.status = 422;
  }
}

export const MESSAGES = Object.freeze({
  empty: 'Paste a Google Maps link or the full address.',
  notGoogle: 'Only Google Maps links can be read. Open the place in Google Maps, tap Share → Copy link, and paste that.',
  linkUnreadable: "Couldn't read a location from this link. Open the place in Google Maps, tap Share → Copy link, and paste that.",
  notFound: "Couldn't find this place. Paste the Google Maps link instead (in Google Maps: Share → Copy link).",
  outsideIndia: 'This location is outside India. Check the link or address.',
  unavailable: 'The map lookup is not answering right now. Try again in a minute.',
  areaNotFound: 'No area found with that name.',
});

// ── pure parsing ────────────────────────────────────────────────────────────

const inIndia = (lat, lng) =>
  lat >= INDIA_BOUNDS.minLat && lat <= INDIA_BOUNDS.maxLat && lng >= INDIA_BOUNDS.minLng && lng <= INDIA_BOUNDS.maxLng;

const round6 = (n) => Math.round(n * 1e6) / 1e6;

function pair(a, b) {
  const lat = Number(a);
  const lng = Number(b);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat: round6(lat), lng: round6(lng) };
}

const COORDS = /^\s*(?:loc:)?\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*\+?\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

/** "10.0159, 76.3419" (also "loc:10.0159,76.3419") → { lat, lng } or null. */
export function parseCoordinates(text) {
  const m = COORDS.exec(String(text ?? ''));
  return m ? pair(m[1], m[2]) : null;
}

const GOOGLE_HOST = /^(?:[a-z0-9-]+\.)*(?:google\.[a-z]{2,3}(?:\.[a-z]{2})?|goo\.gl)$/i;

/** https on a Google host (google.com, google.co.in, maps.app.goo.gl, consent.google.com…). */
export function isGoogleHost(url) {
  let u;
  try { u = url instanceof URL ? url : new URL(String(url)); } catch { return false; }
  return u.protocol === 'https:' && !u.username && !u.password && (u.port === '' || u.port === '443') && GOOGLE_HOST.test(u.hostname);
}

export function isShortLink(url) {
  try {
    const u = new URL(String(url));
    return u.hostname === 'maps.app.goo.gl' || (u.hostname === 'goo.gl' && u.pathname.startsWith('/maps'));
  } catch { return false; }
}

const decodeSeg = (s) => {
  try { return decodeURIComponent(String(s).replace(/\+/g, ' ')).trim(); } catch { return String(s).replace(/\+/g, ' ').trim(); }
};

/**
 * Everything a Google Maps URL says about the place, without fetching it:
 * { coords, name, text }. `coords` prefers the place pin (!3d!4d) over the
 * view centre (@lat,lng). `text` is a searchable name/address from q= / query=
 * / the /place/ segment, for geocoding when there are no coords.
 */
export function parseGoogleMapsUrl(url) {
  let u;
  try { u = new URL(String(url)); } catch { return { coords: null, name: '', text: '' }; }
  const full = decodeSeg(u.pathname) + ' ' + u.search + ' ' + u.hash;
  let coords = null;

  const pin = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(u.href);
  if (pin) coords = pair(pin[1], pin[2]);

  let text = '';
  for (const key of ['q', 'query', 'daddr', 'destination', 'll', 'center', 'sll']) {
    const v = u.searchParams.get(key);
    if (!v) continue;
    const c = parseCoordinates(v);
    if (c) { coords = coords || c; break; }
    if (!text && ['q', 'query', 'daddr', 'destination'].includes(key)) text = v.trim();
  }

  const place = /\/maps\/place\/([^/]+)/.exec(u.pathname);
  let name = '';
  if (place) {
    const seg = decodeSeg(place[1]);
    const c = parseCoordinates(seg);
    if (c) coords = coords || c;
    else if (!/°/.test(seg)) { name = seg; text = text || seg; }
  }

  const search = /\/maps\/search\/([^/]+)/.exec(u.pathname);
  if (search) {
    const seg = decodeSeg(search[1]);
    const c = parseCoordinates(seg);
    if (c) coords = coords || c;
    else text = text || seg;
  }

  if (!coords) {
    const at = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(full);
    if (at) coords = pair(at[1], at[2]);
  }

  if (!name && text && !parseCoordinates(text)) name = guessName(text);
  return { coords, name, text };
}

/**
 * The place pin in a Google Maps HTML page: the static-map preview's
 * `markers=lat,lng`. Only a marker counts — `center=` and the page's initial
 * viewport are Google's default view (the city, or where the server's IP is)
 * when the page did not open on a place, so trusting them would drop the pin
 * kilometres away with nothing to show it is wrong.
 */
export function coordsFromGooglePage(html) {
  const s = String(html || '').replace(/&amp;/g, '&');
  const m = /staticmap\?(?:[^"'\s>]*?&)?markers=(?:[^&"'\s>]*?(?:%7C|\|))?(-?\d+(?:\.\d+)?)(?:%2C|,)(-?\d+(?:\.\d+)?)/i.exec(s);
  return m ? pair(m[1], m[2]) : null;
}

/** The shop name in "Kakkanad Car Care, Seaport-Airport Rd, Kakkanad, Kochi…": the first part, if it reads like a name. */
export function guessName(text) {
  const parts = String(text || '').split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return '';
  const first = parts[0];
  if (first.length < 3 || first.length > 120 || /^\d/.test(first) || /^(?:no\.?|door|house|plot|shop|building)\b/i.test(first)) return '';
  return first;
}

/** First https link in pasted text ("Kakkanad Car Care\nhttps://maps.app.goo.gl/x"), plus the text around it. */
export function splitPasted(input) {
  const s = String(input ?? '').trim();
  const m = /https?:\/\/[^\s<>"']+/i.exec(s);
  if (!m) return { url: '', rest: s };
  const url = m[0].replace(/[),.;!?\]]+$/, '');
  const rest = (s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
  return { url, rest };
}

const PIN = /\b([1-9]\d{2})\s?(\d{3})\b/;

/** Our address fields from a Nominatim `address` object. */
export function fromNominatimAddress(a = {}, displayName = '') {
  const city = a.city || a.town || a.village || a.municipality || a.city_district || a.suburb || a.county || a.state_district || '';
  const postcode = String(a.postcode || '').replace(/\s/g, '');
  const pincode = /^[1-9]\d{5}$/.test(postcode) ? postcode : (PIN.exec(displayName) ? PIN.exec(displayName).slice(1).join('') : '');
  const address = String(displayName || '').replace(/,\s*India\s*$/i, '').trim();
  return { address, city: String(city).trim(), state: String(a.state || '').trim(), pincode };
}

/** Our address fields from Google Geocoding `address_components`. */
export function fromGoogleComponents(components = [], formatted = '') {
  const get = (type) => components.find((c) => c.types?.includes(type))?.long_name || '';
  const pin = get('postal_code').replace(/\s/g, '');
  return {
    address: String(formatted || '').replace(/,\s*India\s*$/i, '').trim(),
    city: get('locality') || get('administrative_area_level_3') || get('sublocality') || get('administrative_area_level_2'),
    state: get('administrative_area_level_1'),
    pincode: /^[1-9]\d{5}$/.test(pin) ? pin : '',
  };
}

// ── network ─────────────────────────────────────────────────────────────────

async function httpGet(url, { manual = false, accept = 'application/json' } = {}) {
  try {
    return await fetch(url, {
      redirect: manual ? 'manual' : 'follow',
      headers: { 'User-Agent': USER_AGENT, Accept: accept, 'Accept-Language': 'en-IN,en' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new PlaceLookupError(MESSAGES.unavailable);
  }
}

async function readCapped(res, max = MAX_PAGE_BYTES) {
  const reader = res.body?.getReader?.();
  if (!reader) return (await res.text()).slice(0, max);
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    chunks.push(value);
    if (size >= max) { reader.cancel().catch(() => {}); break; }
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
}

/**
 * Follow a Google short link to the full maps URL, by hand, Google hosts only.
 * A consent wall (consent.google.com?continue=…) is stepped over via its
 * `continue` target. Returns { url, html } — html only when the last hop was a
 * page that had to be read.
 */
export async function expandGoogleLink(start) {
  let url = String(start);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const u = new URL(url);
    if (!isGoogleHost(u)) throw new PlaceLookupError(MESSAGES.linkUnreadable);
    if (u.hostname.startsWith('consent.')) {
      const cont = u.searchParams.get('continue');
      if (!cont) throw new PlaceLookupError(MESSAGES.linkUnreadable);
      url = cont;
      continue;
    }
    if (parseGoogleMapsUrl(url).coords && !isShortLink(url)) return { url, html: '' };
    const res = await httpGet(url, { manual: true, accept: 'text/html' });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new PlaceLookupError(MESSAGES.linkUnreadable);
      url = new URL(loc, url).href;
      continue;
    }
    if (!res.ok) throw new PlaceLookupError(MESSAGES.linkUnreadable);
    return { url, html: await readCapped(res) };
  }
  throw new PlaceLookupError(MESSAGES.linkUnreadable);
}

// Nominatim allows one request a second: every call waits its turn on this chain.
// A flood (the public area box is unauthenticated) must not pile up requests in
// memory waiting their turn: past MAX_WAITING, callers get "try again" at once.
const MAX_WAITING = 15;
let waiting = 0;
let nominatimChain = Promise.resolve();
let lastNominatimAt = 0;
function nominatimTurn() {
  if (waiting >= MAX_WAITING) return Promise.reject(new PlaceLookupError(MESSAGES.unavailable));
  waiting += 1;
  const turn = nominatimChain.then(async () => {
    waiting -= 1;
    const wait = lastNominatimAt + NOMINATIM_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastNominatimAt = Date.now();
  });
  nominatimChain = turn.catch(() => {});
  return turn;
}

/** Test hook: forget the Nominatim spacing so tests do not sleep. */
export function _resetThrottle() { nominatimChain = Promise.resolve(); lastNominatimAt = 0; waiting = 0; }

const useGoogle = () => String(process.env.GEOCODER || '').toLowerCase() === 'google' && !!process.env.GOOGLE_GEOCODING_API_KEY;

/** One forward geocode: { lat, lng, name, bbox, ...addressParts } or null. India only. */
async function geocode(text) {
  if (useGoogle()) {
    const q = new URLSearchParams({ address: text, region: 'in', components: 'country:IN', key: process.env.GOOGLE_GEOCODING_API_KEY });
    const res = await httpGet(`https://maps.googleapis.com/maps/api/geocode/json?${q}`);
    if (!res.ok) throw new PlaceLookupError(MESSAGES.unavailable);
    const body = await res.json();
    if (body.status === 'ZERO_RESULTS') return null;
    if (body.status !== 'OK') throw new PlaceLookupError(MESSAGES.unavailable);
    const r = body.results[0];
    const v = r.geometry?.viewport;
    return {
      ...pair(r.geometry.location.lat, r.geometry.location.lng),
      name: '',
      bbox: v ? [v.southwest.lat, v.southwest.lng, v.northeast.lat, v.northeast.lng] : null,
      ...fromGoogleComponents(r.address_components, r.formatted_address),
    };
  }
  await nominatimTurn();
  const q = new URLSearchParams({ q: text, format: 'jsonv2', addressdetails: '1', limit: '1', countrycodes: 'in' });
  const res = await httpGet(`${NOMINATIM}/search?${q}`);
  if (!res.ok) throw new PlaceLookupError(MESSAGES.unavailable);
  const [r] = await res.json();
  if (!r) return null;
  const bb = Array.isArray(r.boundingbox) ? r.boundingbox.map(Number) : null;
  return {
    ...pair(r.lat, r.lon),
    name: r.name || '',
    bbox: bb && bb.every(Number.isFinite) ? [bb[0], bb[2], bb[1], bb[3]] : null,
    ...fromNominatimAddress(r.address, r.display_name),
  };
}

/** Address parts for a pin. Never throws: a pin without an address is still a pin. */
async function reverse({ lat, lng }) {
  try {
    if (useGoogle()) {
      const q = new URLSearchParams({ latlng: `${lat},${lng}`, key: process.env.GOOGLE_GEOCODING_API_KEY });
      const res = await httpGet(`https://maps.googleapis.com/maps/api/geocode/json?${q}`);
      const body = res.ok ? await res.json() : null;
      const r = body?.results?.[0];
      return r ? fromGoogleComponents(r.address_components, r.formatted_address) : {};
    }
    await nominatimTurn();
    const q = new URLSearchParams({ lat: String(lat), lon: String(lng), format: 'jsonv2', addressdetails: '1', zoom: '18' });
    const res = await httpGet(`${NOMINATIM}/reverse?${q}`);
    const body = res.ok ? await res.json() : null;
    return body?.address ? fromNominatimAddress(body.address, body.display_name) : {};
  } catch {
    return {};
  }
}

// ── cache ───────────────────────────────────────────────────────────────────

const cacheKey = (kind, text) => `geo:v1:${useGoogle() ? 'g' : 'osm'}:${kind}:${String(text).trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 300)}`;

async function cached(kind, text, compute) {
  const redis = getRedisClient();
  const on = !!redis && isRedisHealthy();
  const key = cacheKey(kind, text);
  if (on) {
    try {
      const hit = await redis.get(key);
      if (hit) return JSON.parse(hit).value;
    } catch { /* cache is best-effort */ }
  }
  const value = await compute();
  if (on) {
    try { await redis.set(key, JSON.stringify({ value }), 'EX', value ? CACHE_TTL_S : MISS_TTL_S); } catch { /* ignore */ }
  }
  return value;
}

// ── public API ──────────────────────────────────────────────────────────────

const clean = (v, max) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, max);

function finish(coords, parts, extra) {
  if (!inIndia(coords.lat, coords.lng)) throw new PlaceLookupError(MESSAGES.outsideIndia);
  return {
    lat: coords.lat,
    lng: coords.lng,
    name: clean(extra.name || parts.name, 120),
    address: clean(extra.address || parts.address, 300),
    city: clean(parts.city, 80),
    state: clean(parts.state, 80),
    pincode: /^[1-9]\d{5}$/.test(parts.pincode || '') ? parts.pincode : '',
    googleMapsUrl: extra.googleMapsUrl || '',
    source: extra.source,
  };
}

/**
 * What staff pasted → { lat, lng, name, address, city, state, pincode,
 * googleMapsUrl, source }. Throws PlaceLookupError with a message for the form.
 */
export async function lookupPlace(input) {
  const { url, rest } = splitPasted(input);
  if (!url && !rest) throw new PlaceLookupError(MESSAGES.empty);

  if (url) {
    if (!isGoogleHost(url)) throw new PlaceLookupError(MESSAGES.notGoogle);
    return cached('link', url, async () => {
      const { url: finalUrl, html } = await expandGoogleLink(url);
      const parsed = parseGoogleMapsUrl(finalUrl);
      let coords = parsed.coords || (html ? coordsFromGooglePage(html) : null);
      let parts = {};
      if (!coords && parsed.text) {
        const g = await geocode(parsed.text);
        if (g) { coords = g; parts = g; }
      }
      if (!coords) throw new PlaceLookupError(MESSAGES.linkUnreadable);
      if (!parts.city) parts = { ...(await reverse(coords)), name: parts.name };
      const address = parsed.text && parsed.text !== parsed.name ? parsed.text : '';
      return finish(coords, parts, { name: parsed.name || guessName(rest) || rest.slice(0, 120), address, googleMapsUrl: url, source: 'link' });
    });
  }

  const direct = parseCoordinates(rest);
  if (direct) {
    if (!inIndia(direct.lat, direct.lng)) throw new PlaceLookupError(MESSAGES.outsideIndia);
    return finish(direct, await reverse(direct), { source: 'coordinates' });
  }

  return cached('address', rest, async () => {
    // Geocoders choke on a shop name in front of the street; try the full text, then without the first part.
    let g = await geocode(rest);
    if (!g && rest.includes(',')) g = await geocode(rest.slice(rest.indexOf(',') + 1));
    if (!g) {
      const pin = PIN.exec(rest);
      if (pin) g = await geocode(`${pin[1]}${pin[2]}, India`);
    }
    if (!g) throw new PlaceLookupError(MESSAGES.notFound);
    return finish(g, g, { name: guessName(rest) || g.name, address: rest, source: 'address' });
  });
}

/** "Kakkanad" / "682030" → { lat, lng, bbox: [south, west, north, east], label } or null. */
export async function lookupArea(query) {
  const q = clean(query, 100);
  if (q.length < 2) return null;
  return cached('area', q, async () => {
    const g = await geocode(/^\d{6}$/.test(q) ? `${q}, India` : q);
    if (!g || !inIndia(g.lat, g.lng)) return null;
    const label = [g.city, g.state].filter(Boolean).join(', ');
    return { lat: g.lat, lng: g.lng, bbox: g.bbox, label: g.name || label || q };
  });
}
