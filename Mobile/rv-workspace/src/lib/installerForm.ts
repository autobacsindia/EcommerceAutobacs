/**
 * The Installer editor's form state ⇄ API payload — a port of RV web's
 * lib/installerForm.ts (same hours grid, comma lists, Google Maps link → pin).
 * Pure, tested in tests/installerForm.test.ts. The server re-validates
 * everything (installerService) and answers field errors by name.
 *
 * SEO is not edited on the phone: the payload never carries `seo`, and the
 * server only touches SEO when the field is sent, so a phone save keeps it.
 */

export const WEEK_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export type Day = (typeof WEEK_DAYS)[number];
export type DayHours = { open: boolean; opens: string; closes: string };
export type LatLng = { lat: number; lng: number };
export const MAX_PHOTOS = 8;

export type InstallerForm = {
  name: string; slug: string; description: string;
  address: string; city: string; state: string; pincode: string;
  lat: string; lng: string; googleMapsUrl: string;
  phone: string; whatsapp: string; email: string;
  services: string; brands: string;
  photos: { url: string; alt: string }[];
  hours: Record<Day, DayHours>;
  hoursNote: string;
  isActive: boolean;
};

/** A row of GET /installers/admin. */
export type InstallerRow = {
  _id: string; name: string; slug: string; city: string; state: string; pincode: string;
  phone?: string; isActive: boolean; isDemo?: boolean; updatedAt?: string;
};
export type InstallerPage = { items: InstallerRow[]; nextCursor: string | null; summary?: number };
export type InstallerStatus = 'all' | 'active' | 'inactive';

/** What POST /installers/admin/lookup returns for a pasted link or address. */
export type FoundPlace = {
  lat: number; lng: number; name: string; address: string; city: string; state: string; pincode: string;
  googleMapsUrl: string; source: 'link' | 'address' | 'coordinates';
};

const defaultHours = (): Record<Day, DayHours> =>
  Object.fromEntries(WEEK_DAYS.map((d) => [d, { open: d !== 'Sunday', opens: '09:30', closes: '19:00' }])) as Record<Day, DayHours>;

export const emptyInstallerForm = (): InstallerForm => ({
  name: '', slug: '', description: '', address: '', city: '', state: '', pincode: '',
  lat: '', lng: '', googleMapsUrl: '', phone: '', whatsapp: '', email: '',
  services: '', brands: '', photos: [], hours: defaultHours(), hoursNote: '', isActive: true,
});

const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
/** A stored number back to what staff typed: +919847012345 → 9847012345. */
const localNumber = (v: unknown) => str(v).replace(/^\+91/, '');

type StoredHours = { day: string; opens: string; closes: string };
type StoredPhoto = { url: string; alt?: string };

export function formFromInstaller(it: Record<string, unknown>): InstallerForm {
  const stored = (it.openingHours as StoredHours[] | undefined) ?? [];
  const hours = Object.fromEntries(WEEK_DAYS.map((d) => {
    const h = stored.find((x) => x.day === d);
    return [d, h ? { open: true, opens: h.opens, closes: h.closes } : { open: false, opens: '09:30', closes: '19:00' }];
  })) as Record<Day, DayHours>;
  return {
    name: str(it.name), slug: str(it.slug), description: str(it.description),
    address: str(it.address), city: str(it.city), state: str(it.state), pincode: str(it.pincode),
    lat: str(it.lat), lng: str(it.lng), googleMapsUrl: str(it.googleMapsUrl),
    phone: localNumber(it.phone), whatsapp: localNumber(it.whatsapp), email: str(it.email),
    services: ((it.services as string[] | undefined) ?? []).join(', '),
    brands: ((it.brands as string[] | undefined) ?? []).join(', '),
    photos: ((it.photos as StoredPhoto[] | undefined) ?? []).map((p) => ({ url: p.url, alt: p.alt ?? '' })),
    hours: stored.length ? hours : defaultHours(),
    hoursNote: str(it.hoursNote),
    isActive: it.isActive !== false,
  };
}

export function payloadFromForm(f: InstallerForm) {
  return {
    name: f.name, ...(f.slug.trim() ? { slug: f.slug.trim() } : {}), description: f.description,
    address: f.address, city: f.city, state: f.state, pincode: f.pincode.trim(),
    lat: f.lat.trim(), lng: f.lng.trim(), googleMapsUrl: f.googleMapsUrl.trim(),
    phone: f.phone, whatsapp: f.whatsapp, email: f.email.trim(),
    services: f.services, brands: f.brands,
    photos: f.photos,
    openingHours: WEEK_DAYS.filter((d) => f.hours[d].open).map((d) => ({ day: d, opens: f.hours[d].opens, closes: f.hours[d].closes })),
    hoursNote: f.hoursNote,
    isActive: f.isActive,
  };
}
export type InstallerPayload = ReturnType<typeof payloadFromForm>;

/**
 * Put a looked-up place into the form. The pin and the address parts are
 * replaced; the name is filled only when staff have not typed one.
 */
export function applyFoundPlace(f: InstallerForm, p: FoundPlace): InstallerForm {
  return {
    ...f,
    name: f.name.trim() ? f.name : p.name,
    address: p.address || f.address,
    city: p.city || f.city,
    state: p.state || f.state,
    pincode: p.pincode || f.pincode,
    lat: String(p.lat),
    lng: String(p.lng),
    googleMapsUrl: p.googleMapsUrl || f.googleMapsUrl,
  };
}

/**
 * The pin from a pasted Google Maps link or a plain "lat, lng": "@9.98,76.29,17z",
 * "?q=9.98,76.29", "!3d9.98!4d76.29". Null when the link has no coordinates.
 */
export function latLngFromMapsLink(text: string): LatLng | null {
  const t = text.trim();
  const ok = (a: string, b: string): LatLng | null => {
    const lat = Number(a); const lng = Number(b);
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
  };
  const place = t.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  const at = t.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
  const q = t.match(/[?&](?:q|query|ll|destination)=(-?\d+(?:\.\d+)?)(?:,|%2C)\s*(-?\d+(?:\.\d+)?)/i);
  const plain = t.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  const m = place || at || q || plain;
  return m ? ok(m[1], m[2]) : null;
}

/** The pin the form holds, or null (RV web will not save without one). */
export function formPoint(f: Pick<InstallerForm, 'lat' | 'lng'>): LatLng | null {
  if (f.lat.trim() === '' || f.lng.trim() === '') return null;
  const lat = Number(f.lat); const lng = Number(f.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/** "HH:MM" in 24 hours, as the web's time box sends it. */
export const isTime = (v: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(v.trim());

/** What the form refuses before sending; '' = fine. */
export function installerProblem(f: InstallerForm): string {
  if (!f.name.trim()) return 'Enter the business name.';
  if (!formPoint(f)) return 'Find the place first: paste the Google Maps link or the address, or type the latitude and longitude.';
  for (const d of WEEK_DAYS) {
    const h = f.hours[d];
    if (h.open && (!isTime(h.opens) || !isTime(h.closes))) return `${d}: type the hours as 09:30 and 19:00.`;
  }
  return '';
}

/** A Google Maps link that opens the pin (to check it on the phone's own map). */
export const mapsLinkFor = (p: LatLng): string => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;

/** The server's field errors (400 { errors: { name: '…' } }) from an API error, if any. */
export function fieldErrorsOf(err: unknown): Record<string, string> {
  const extra = (err as { extra?: { errors?: unknown } } | null)?.extra;
  const e = extra?.errors;
  if (!e || typeof e !== 'object' || Array.isArray(e)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(e as Record<string, unknown>)) if (typeof v === 'string') out[k] = v;
  return out;
}
