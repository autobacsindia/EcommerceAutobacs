/**
 * Installer Finder — shared types and pure helpers for /installers, the detail
 * page and the home-page section. Server fetches live in lib/installersServer.ts.
 *
 * Everything here is pure (no window, no fetch) so it is unit-tested directly:
 * distance for "near me", the grid clustering the map draws, the filters, and
 * the call / WhatsApp / directions links.
 */

export interface InstallerPhoto { url: string; alt?: string }
export interface InstallerHours { day: string; opens: string; closes: string }

export interface InstallerSummary {
  _id: string;
  name: string;
  slug: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  lat: number;
  lng: number;
  phone?: string;
  whatsapp?: string;
  googleMapsUrl?: string;
  services?: string[];
  brands?: string[];
  photos?: InstallerPhoto[];
  directionsUrl: string;
  mapsUrl: string;
  updatedAt?: string;
}

export interface Installer extends InstallerSummary {
  description?: string;
  email?: string;
  openingHours?: InstallerHours[];
  hoursNote?: string;
  seo?: Record<string, unknown> | null;
}

export interface LatLng { lat: number; lng: number }

/** Centre of India and a zoom that shows the whole country. */
export const INDIA_CENTER: LatLng = { lat: 22.5, lng: 80.5 };
export const INDIA_ZOOM = 5;
/** The brand green used for every pin (matches --g in store.css). */
export const PIN_GREEN = '#0a5c33';

/** Great-circle distance in km (haversine). */
export function distanceKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatKm(km: number): string {
  if (!Number.isFinite(km)) return '';
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km).toLocaleString('en-IN')} km`;
}

/** Installers ordered nearest first, each with its distance. */
export function sortByDistance<T extends LatLng>(items: T[], from: LatLng): Array<T & { distanceKm: number }> {
  return items
    .map((it) => ({ ...it, distanceKm: distanceKm(from, it) }))
    .sort((a, b) => a.distanceKm - b.distanceKm);
}

export interface InstallerFilter { state?: string; city?: string; query?: string }

/**
 * The finder's filter: exact state / city (case-insensitive), and a free-text
 * box that matches name, city, state, pincode or a service.
 */
export function filterInstallers<T extends InstallerSummary>(items: T[], f: InstallerFilter): T[] {
  const state = (f.state || '').trim().toLowerCase();
  const city = (f.city || '').trim().toLowerCase();
  const q = (f.query || '').trim().toLowerCase();
  return items.filter((it) => {
    if (state && it.state.toLowerCase() !== state) return false;
    if (city && it.city.toLowerCase() !== city) return false;
    if (!q) return true;
    if (/^\d{3,6}$/.test(q)) return it.pincode.startsWith(q);
    const hay = [it.name, it.city, it.state, it.pincode, ...(it.services || [])].join(' ').toLowerCase();
    return q.split(/\s+/).every((w) => hay.includes(w));
  });
}

/** Distinct states, A→Z, and the cities of one state (or all), A→Z. */
export function statesOf(items: InstallerSummary[]): string[] {
  return [...new Set(items.map((i) => i.state))].sort((a, b) => a.localeCompare(b));
}
export function citiesOf(items: InstallerSummary[], state?: string): string[] {
  const s = (state || '').toLowerCase();
  return [...new Set(items.filter((i) => !s || i.state.toLowerCase() === s).map((i) => i.city))].sort((a, b) => a.localeCompare(b));
}

/** tel: href from a stored number (+91XXXXXXXXXX or 0XXXXXXXXXX). */
export function telHref(phone?: string): string | null {
  const d = String(phone || '').replace(/[^\d+]/g, '');
  return d ? `tel:${d}` : null;
}

/** wa.me link with a friendly opening message. */
export function whatsappHref(whatsapp: string | undefined, installerName: string): string | null {
  const d = String(whatsapp || '').replace(/\D/g, '');
  if (!d) return null;
  const text = encodeURIComponent(`Hi ${installerName}, I found you on Autobacs India and would like to book a fitting.`);
  return `https://wa.me/${d}?text=${text}`;
}

/** "+91 98470 12345" for display. */
export function formatPhone(phone?: string): string {
  const p = String(phone || '');
  const m = /^\+91(\d{5})(\d{5})$/.exec(p);
  return m ? `+91 ${m[1]} ${m[2]}` : p;
}

/** "9:30 am" from "09:30". */
export function formatTime(hhmm: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return hhmm;
  const h = Number(m[1]);
  const suffix = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m[2] === '00' ? '' : `:${m[2]}`} ${suffix}`;
}

export const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

/** One row per weekday, "Closed" where no hours are set. */
export function weekHours(hours: InstallerHours[] = []): Array<{ day: string; text: string }> {
  const by = new Map(hours.map((h) => [h.day, h]));
  return WEEK_DAYS.map((day) => {
    const h = by.get(day);
    return { day, text: h ? `${formatTime(h.opens)} – ${formatTime(h.closes)}` : 'Closed' };
  });
}

// ── map clustering ──────────────────────────────────────────────────────────

/** Web-Mercator pixel position at a zoom (256px tiles) — what Leaflet uses. */
export function project(p: LatLng, zoom: number): { x: number; y: number } {
  const scale = 256 * 2 ** zoom;
  const sin = Math.sin((Math.max(-85, Math.min(85, p.lat)) * Math.PI) / 180);
  return {
    x: ((p.lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

export interface Cluster<T> { lat: number; lng: number; items: T[] }

/**
 * Group points that would overlap on screen: a square grid of `cellPx` pixels at
 * this zoom. Each cluster sits at the average of its points. Deterministic and
 * O(n), which is plenty for a few hundred installers — no plugin needed.
 */
export function clusterPoints<T extends LatLng>(items: T[], zoom: number, cellPx = 56): Cluster<T>[] {
  const cells = new Map<string, T[]>();
  for (const it of items) {
    const { x, y } = project(it, zoom);
    const key = `${Math.floor(x / cellPx)}:${Math.floor(y / cellPx)}`;
    const list = cells.get(key);
    if (list) list.push(it);
    else cells.set(key, [it]);
  }
  return [...cells.values()].map((list) => ({
    lat: list.reduce((s, i) => s + i.lat, 0) / list.length,
    lng: list.reduce((s, i) => s + i.lng, 0) / list.length,
    items: list,
  }));
}

export const installerPath = (slug: string) => `/installers/${encodeURIComponent(slug)}`;

// ── structured data ─────────────────────────────────────────────────────────

const SCHEMA_DAY: Record<string, string> = {
  Monday: 'https://schema.org/Monday', Tuesday: 'https://schema.org/Tuesday', Wednesday: 'https://schema.org/Wednesday',
  Thursday: 'https://schema.org/Thursday', Friday: 'https://schema.org/Friday', Saturday: 'https://schema.org/Saturday',
  Sunday: 'https://schema.org/Sunday',
};

/**
 * schema.org AutomotiveBusiness (a LocalBusiness subtype) for one installer.
 * Only real fields are emitted: no rating, no price range, nothing made up.
 */
export function installerLocalBusiness(it: Installer, pageUrl: string) {
  return {
    '@type': 'AutomotiveBusiness',
    '@id': `${pageUrl}#business`,
    name: it.name,
    url: pageUrl,
    ...(it.description ? { description: it.description } : {}),
    ...(it.photos?.length ? { image: it.photos.map((p) => p.url) } : {}),
    ...(it.phone ? { telephone: it.phone } : {}),
    ...(it.email ? { email: it.email } : {}),
    address: {
      '@type': 'PostalAddress',
      // Any part may be blank since 2026-12-18; Google flags empty strings, so leave them out.
      ...(it.address ? { streetAddress: it.address } : {}),
      ...(it.city ? { addressLocality: it.city } : {}),
      ...(it.state ? { addressRegion: it.state } : {}),
      ...(it.pincode ? { postalCode: it.pincode } : {}),
      addressCountry: 'IN',
    },
    geo: { '@type': 'GeoCoordinates', latitude: it.lat, longitude: it.lng },
    hasMap: it.mapsUrl,
    ...(it.openingHours?.length
      ? {
          openingHoursSpecification: it.openingHours.map((h) => ({
            '@type': 'OpeningHoursSpecification',
            dayOfWeek: SCHEMA_DAY[h.day] ?? h.day,
            opens: h.opens,
            closes: h.closes,
          })),
        }
      : {}),
    ...(it.services?.length ? { knowsAbout: it.services } : {}),
    // No parentOrganization: installers are independent partners, not our branches.
  };
}

/** A place the "Enter area" box zooms the map to. bbox is [south, west, north, east]. */
export interface AreaMatch extends LatLng {
  bbox: [number, number, number, number] | null;
  label: string;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * The area typed in the box, answered from our own installers when it names a
 * city or pincode we have (no network, exact): the box around those pins.
 */
export function areaFromInstallers(items: InstallerSummary[], text: string): AreaMatch | null {
  const t = norm(text);
  if (t.length < 2) return null;
  const hits = items.filter((i) => norm(i.city || '') === t || (i.pincode || '') === t);
  if (!hits.length) return null;
  const lats = hits.map((i) => i.lat);
  const lngs = hits.map((i) => i.lng);
  const pad = 0.02;
  return {
    lat: lats.reduce((a, b) => a + b, 0) / lats.length,
    lng: lngs.reduce((a, b) => a + b, 0) / lngs.length,
    bbox: [Math.min(...lats) - pad, Math.min(...lngs) - pad, Math.max(...lats) + pad, Math.max(...lngs) + pad],
    label: hits[0].city && norm(hits[0].city) === t ? hits[0].city : text.trim(),
  };
}

/** Any other area ("Kakkanad", "Edappally"), looked up by the server (cached there). Null when not found. */
export async function fetchArea(text: string, signal?: AbortSignal): Promise<AreaMatch | null> {
  const res = await fetch(`/api/v1/installers/area?q=${encodeURIComponent(text.trim())}`, { signal, headers: { Accept: 'application/json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('area lookup failed');
  const body = (await res.json()) as { area?: AreaMatch };
  return body.area ?? null;
}

/**
 * One address line: the street address plus whichever of city / state /
 * pincode it does not already say. A pasted Google address usually carries all
 * three, and since 2026-12-18 any of them may be blank.
 */
export function fullAddress(it: { address?: string; city?: string; state?: string; pincode?: string }): string {
  const street = (it.address || '').trim();
  const has = (part?: string) => !!part && street.toLowerCase().includes(part.trim().toLowerCase());
  const tail = [has(it.city) ? '' : it.city, [has(it.state) ? '' : it.state, has(it.pincode) ? '' : it.pincode].filter(Boolean).join(' ')]
    .map((p) => (p || '').trim()).filter(Boolean);
  return [street, ...tail].filter(Boolean).join(', ');
}

/** "Kochi, Kerala", or whichever part exists. */
export const placeLine = (it: { city?: string; state?: string }) => [it.city, it.state].filter(Boolean).join(', ');
