/**
 * The staff Installer editor's form state ⇄ API payload. Pure, so the mapping
 * (hours grid, comma lists, Google Maps link → lat/lng) is unit-tested apart
 * from the screen. The server re-validates everything (installerService).
 */
import { WEEK_DAYS, type InstallerHours, type InstallerPhoto, type LatLng } from '@/lib/installers';

type Day = (typeof WEEK_DAYS)[number];
export interface DayHours { open: boolean; opens: string; closes: string }

export interface InstallerForm {
  name: string; slug: string; description: string;
  address: string; city: string; state: string; pincode: string;
  lat: string; lng: string; googleMapsUrl: string;
  phone: string; whatsapp: string; email: string;
  services: string; brands: string;
  photos: Array<{ url: string; alt: string }>;
  hours: Record<Day, DayHours>;
  hoursNote: string;
  isActive: boolean;
}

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

export function formFromInstaller(it: Record<string, unknown>): InstallerForm {
  const stored = (it.openingHours as InstallerHours[] | undefined) ?? [];
  const hours = Object.fromEntries(WEEK_DAYS.map((d) => {
    const h = stored.find((x) => x.day === d);
    return [d, h ? { open: true, opens: h.opens, closes: h.closes } : { open: false, opens: '09:30', closes: '19:00' }];
  })) as Record<Day, DayHours>;
  return {
    name: str(it.name), slug: str(it.slug), description: str(it.description),
    address: str(it.address), city: str(it.city), state: str(it.state), pincode: str(it.pincode),
    lat: str(it.lat), lng: str(it.lng), googleMapsUrl: str(it.googleMapsUrl),
    phone: localNumber(it.phone), whatsapp: localNumber(it.whatsapp), email: str(it.email),
    services: ((it.services as string[]) ?? []).join(', '),
    brands: ((it.brands as string[]) ?? []).join(', '),
    photos: ((it.photos as InstallerPhoto[]) ?? []).map((p) => ({ url: p.url, alt: p.alt ?? '' })),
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

/** What POST /installers/admin/lookup returns for a pasted link or address. */
export interface FoundPlace {
  lat: number; lng: number; name: string; address: string; city: string; state: string; pincode: string;
  googleMapsUrl: string; source: 'link' | 'address' | 'coordinates';
}

/**
 * Put a looked-up place into the form. The pin and the address parts are
 * replaced (that is what "change location" means); the name is filled only when
 * staff have not typed one, so a re-paste never overwrites their wording.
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
 * "?q=9.98,76.29", "!3d9.98!4d76.29" (the exact place). Null when the link has no
 * coordinates (e.g. a maps.app.goo.gl short link).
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
