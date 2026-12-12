/**
 * Installer Finder — pure rules shared by the map, the list and the detail screen.
 *
 * Installers come from the same `/api/v1/installers` endpoints as the website
 * (backend: services/installerService.js), so a pin added in the staff panel
 * shows on both. Nothing here talks to the network; tests: __tests__/rules.test.mjs.
 */

export interface InstallerHours {
  day: string;
  opens: string;
  closes: string;
}

export interface Installer {
  id: string;
  slug: string;
  name: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  lat: number;
  lng: number;
  phone: string;
  whatsapp: string;
  email: string;
  services: string[];
  brands: string[];
  photo: string | null;
  photos: { url: string; alt: string }[];
  description: string;
  openingHours: InstallerHours[];
  hoursNote: string;
  directionsUrl: string;
  mapsUrl: string;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const httpsOnly = (u: string): string => (/^https:\/\//i.test(u) ? u : '');

/** Directions from wherever the customer is to the pin — Google Maps picks the start. */
export function directionsUrlFor(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${lat},${lng}`)}`;
}

/**
 * One API row → an Installer, or null when the row cannot go on a map
 * (no slug, no name, or no usable coordinates). Links from the server are kept
 * only when they are https, so a bad row can never open an odd scheme.
 */
export function toInstaller(raw: unknown): Installer | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const slug = str(r.slug);
  const name = str(r.name);
  const lat = num(r.lat);
  const lng = num(r.lng);
  if (!slug || !name || lat === null || lng === null) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;

  const photos = Array.isArray(r.photos)
    ? r.photos
        .map((p) => (p && typeof p === 'object' ? { url: httpsOnly(str((p as Record<string, unknown>).url)), alt: str((p as Record<string, unknown>).alt) } : null))
        .filter((p): p is { url: string; alt: string } => !!p && !!p.url)
    : [];
  const hours = Array.isArray(r.openingHours)
    ? r.openingHours
        .map((h) => {
          const o = (h ?? {}) as Record<string, unknown>;
          return { day: str(o.day), opens: str(o.opens), closes: str(o.closes) };
        })
        .filter((h) => h.day && h.opens && h.closes)
    : [];
  const directions = httpsOnly(str(r.directionsUrl)) || directionsUrlFor(lat, lng);

  return {
    id: str(r._id) || str(r.id) || slug,
    slug,
    name,
    address: str(r.address),
    city: str(r.city),
    state: str(r.state),
    pincode: str(r.pincode),
    lat,
    lng,
    phone: str(r.phone),
    whatsapp: str(r.whatsapp),
    email: str(r.email),
    services: strs(r.services),
    brands: strs(r.brands),
    photo: photos[0]?.url ?? null,
    photos,
    description: str(r.description),
    openingHours: hours,
    hoursNote: str(r.hoursNote),
    directionsUrl: directions,
    mapsUrl: httpsOnly(str(r.mapsUrl)) || httpsOnly(str(r.googleMapsUrl)) || directions,
  };
}

/** "Street, City, State 600001" without repeating a city the street line already has. */
export function fullAddress(it: Pick<Installer, 'address' | 'city' | 'state' | 'pincode'>): string {
  const street = it.address;
  const has = (part: string) => !!part && street.toLowerCase().includes(part.toLowerCase());
  const parts = [street, has(it.city) ? '' : it.city, [it.state, it.pincode].filter(Boolean).join(' ')].filter(Boolean);
  return parts.join(', ');
}

/**
 * Search box filter. Digits = pincode prefix ("6820" finds every Kochi pin);
 * words must all match somewhere in name, city, state, pincode or services.
 */
export function filterInstallers<T extends Pick<Installer, 'name' | 'city' | 'state' | 'pincode' | 'services'>>(list: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return list;
  if (/^\d{1,6}$/.test(q)) return list.filter((it) => it.pincode.startsWith(q));
  const words = q.split(/\s+/).filter(Boolean);
  return list.filter((it) => {
    const hay = [it.name, it.city, it.state, it.pincode, ...it.services].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Indian numbers → tel: link; anything else is passed through digits-only. */
export function telHref(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, '');
  return digits.replace(/\D/g, '').length >= 6 ? `tel:${digits}` : null;
}

/** wa.me link with a short opening line, or null when there is no number. */
export function whatsappHref(number: string, installerName: string): string | null {
  let d = number.replace(/\D/g, '');
  if (d.length === 10) d = `91${d}`;
  if (d.length < 11) return null;
  const text = `Hi ${installerName}, I found you on the Autobacs app and would like to book a fitting.`;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}

/** "+919000000001" → "+91 90000 00001". Other shapes are shown as typed. */
export function formatPhone(phone: string): string {
  const m = /^\+91(\d{5})(\d{5})$/.exec(phone);
  return m ? `+91 ${m[1]} ${m[2]}` : phone;
}

/** "09:30" → "9:30 am", "19:00" → "7 pm". */
export function formatTime(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm);
  if (!m) return hhmm;
  const h = Number(m[1]);
  const suffix = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m[2] === '00' ? `${h12} ${suffix}` : `${h12}:${m[2]} ${suffix}`;
}

export const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

/** Seven rows, Monday first; a day with no hours reads "Closed". */
export function weekHours(hours: InstallerHours[]): { day: string; text: string }[] {
  return WEEK_DAYS.map((day) => {
    const slots = hours.filter((h) => h.day.toLowerCase() === day.toLowerCase());
    return { day, text: slots.length ? slots.map((h) => `${formatTime(h.opens)} – ${formatTime(h.closes)}`).join(', ') : 'Closed' };
  });
}
