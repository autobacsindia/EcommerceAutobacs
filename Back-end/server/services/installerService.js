/**
 * Installer Finder — the fitting partners shown on /installers and in the app.
 *
 * Reads:
 *   listPublic      active installers, A→Z, keyset-paged and bounded (the map
 *                   loads them all by following nextCursor; see MAX_PAGE)
 *   getPublicBySlug one active installer for its detail page
 *   sitemapEntries  slug + updatedAt for sitemap.xml (honours seo.noindex)
 * Writes (staff panel): create / update / remove, each purging the Redis
 * response cache (tag `installers`, plus the legacy route:/public: globs via
 * invalidateCache) and the storefront's Next cache tags.
 *
 * Input is normalised by the pure normalizeInstallerInput(), which is where the
 * edge cases live (swapped lat/lng, a non-Google maps link, a landline in the
 * WhatsApp field…), so it is unit-tested on its own.
 */
import mongoose from 'mongoose';
import installerRepository, { WEEK_DAYS } from '../repositories/installerRepository.js';
import { normalizeSeo } from '../utils/seo.js';
import { escapeRegex, keysetPage, MAX_SEARCH, isObjectId } from '../utils/listQuery.js';
import { invalidateCache } from '../middleware/cacheMiddleware.js';
import { revalidateFrontendTags } from './frontendRevalidator.js';
import { installerTags } from '../utils/nextTags.js';
import { slugify } from '../utils/installerSlug.js';
import { INDIA_BOUNDS } from '../utils/indiaBounds.js';
import { lookupPlace, PlaceLookupError } from './placeLookupService.js';

export const INSTALLER_CACHE_TAG = 'installers';
export const DEFAULT_PAGE = 200;
/** The most rows one request may ask for. The map follows nextCursor past it. */
export const MAX_PAGE = 500;

export { INDIA_BOUNDS };

const MAX_TAGS = 30;
const MAX_TAG_LEN = 60;
const MAX_PHOTOS = 8;

const SORTS = { name: { field: 'name', dir: 1, type: 'string' } };

const PUBLIC_LIST_FIELDS = 'name slug city state pincode address lat lng phone whatsapp googleMapsUrl services brands photos updatedAt';

export class InstallerInputError extends Error {
  constructor(errors) {
    super(Object.values(errors)[0] || 'Invalid installer');
    this.name = 'InstallerInputError';
    this.status = 400;
    this.errors = errors;
  }
}

// ── pure helpers ────────────────────────────────────────────────────────────

const plain = (v, max) => String(v ?? '').replace(/[<>]/g, '').trim().slice(0, max);

export { slugify };

/** A tag list from an array or a comma/newline string: trimmed, de-duplicated (case-insensitively), capped. */
export function tagList(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[,\n]/);
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const t = plain(item, MAX_TAG_LEN);
    const key = t.toLowerCase();
    if (!t || seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/**
 * An Indian phone number as stored: a mobile becomes +91XXXXXXXXXX, a landline
 * keeps its STD 0 prefix (0XXXXXXXXXX). Returns null when it is neither.
 */
export function normalizePhone(value, { mobileOnly = false } = {}) {
  let d = String(value ?? '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0') && /^[6-9]/.test(d.slice(1))) d = d.slice(1);
  if (d.length === 10 && /^[6-9]/.test(d)) return `+91${d}`;
  if (!mobileOnly && /^0\d{9,10}$/.test(d)) return d;
  return null;
}

const GOOGLE_MAPS_HOSTS = /^(www\.)?(google\.[a-z.]{2,6}|maps\.google\.[a-z.]{2,6}|maps\.app\.goo\.gl|goo\.gl)$/i;

/** Only https Google Maps links: this URL is rendered as a link on a public page. */
export function isGoogleMapsUrl(value) {
  let u;
  try { u = new URL(String(value)); } catch { return false; }
  if (u.protocol !== 'https:' || !GOOGLE_MAPS_HOSTS.test(u.hostname)) return false;
  const host = u.hostname.replace(/^www\./, '');
  if (host === 'maps.app.goo.gl' || host.startsWith('maps.google.')) return true;
  return u.pathname.startsWith('/maps');
}

const isHttpsUrl = (value) => {
  try { return new URL(String(value)).protocol === 'https:'; } catch { return false; }
};

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i;

const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

export function normalizeOpeningHours(value, errors) {
  if (!Array.isArray(value)) return [];
  const byDay = new Map();
  for (const row of value) {
    const day = WEEK_DAYS.find((d) => d.toLowerCase() === String(row?.day || '').trim().toLowerCase());
    const opens = String(row?.opens || '').trim();
    const closes = String(row?.closes || '').trim();
    if (!day) { errors.openingHours = `Unknown day "${plain(row?.day, 20)}"`; continue; }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(opens) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(closes)) {
      errors.openingHours = `${day}: times must be HH:MM (24-hour)`;
      continue;
    }
    if (toMinutes(closes) <= toMinutes(opens)) { errors.openingHours = `${day}: closing time must be after opening time`; continue; }
    byDay.set(day, { day, opens, closes });
  }
  return WEEK_DAYS.filter((d) => byDay.has(d)).map((d) => byDay.get(d));
}

/**
 * Validate and clean a create (partial = false) or update (partial = true) body.
 * Returns only the fields that were sent (or all required ones on create).
 * Throws InstallerInputError with a per-field message map.
 */
export function normalizeInstallerInput(body = {}, { partial = false } = {}) {
  const errors = {};
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const want = (k) => !partial || has(k);

  if (want('name')) {
    const v = plain(body.name, 120);
    if (!v) errors.name = 'Name is required';
    else out.name = v;
  }
  // Only the pin and a name are required (owner, 2026-12-18): the address parts
  // come from the pasted Google link/address and may be blank when it had none.
  for (const [key, max] of [['address', 300], ['city', 80], ['state', 80]]) {
    if (has(key)) out[key] = plain(body[key], max);
  }

  if (has('pincode')) {
    const pin = String(body.pincode ?? '').replace(/\s/g, '');
    if (pin && !/^[1-9]\d{5}$/.test(pin)) errors.pincode = 'Pincode must be 6 digits';
    else out.pincode = pin;
  }

  if (want('lat') || want('lng')) {
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    const blank = (v) => v === undefined || v === null || v === '';
    if (blank(body.lat) || blank(body.lng) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      errors.location = 'Latitude and longitude are required';
    } else {
      const b = INDIA_BOUNDS;
      const inIndia = (a, o) => a >= b.minLat && a <= b.maxLat && o >= b.minLng && o <= b.maxLng;
      if (!inIndia(lat, lng)) {
        errors.location = inIndia(lng, lat)
          ? 'Latitude and longitude look swapped (latitude is the smaller number, 6–37)'
          : 'The location must be inside India';
      } else {
        out.lat = Math.round(lat * 1e6) / 1e6;
        out.lng = Math.round(lng * 1e6) / 1e6;
      }
    }
  }

  if (has('slug') && String(body.slug ?? '').trim()) {
    const s = slugify(body.slug);
    if (!s) errors.slug = 'Slug must contain letters or numbers';
    else out.slug = s;
  }

  if (has('description')) out.description = plain(body.description, 1000);
  if (has('hoursNote')) out.hoursNote = plain(body.hoursNote, 200);

  if (has('phone')) {
    const p = normalizePhone(body.phone);
    if (p === null) errors.phone = 'Phone must be a 10-digit mobile or a landline with its STD code';
    else out.phone = p;
  }
  if (has('whatsapp')) {
    const w = normalizePhone(body.whatsapp, { mobileOnly: true });
    if (w === null) errors.whatsapp = 'WhatsApp must be a 10-digit mobile number';
    else out.whatsapp = w;
  }
  if (has('email')) {
    const e = String(body.email ?? '').trim().toLowerCase();
    if (e && (!EMAIL.test(e) || e.length > 160)) errors.email = 'Email address is not valid';
    else out.email = e;
  }
  if (has('googleMapsUrl')) {
    const g = String(body.googleMapsUrl ?? '').trim();
    if (g && !isGoogleMapsUrl(g)) errors.googleMapsUrl = 'Paste a Google Maps link (https://maps.app.goo.gl/… or https://www.google.com/maps/…)';
    else out.googleMapsUrl = g;
  }

  if (has('services')) out.services = tagList(body.services);
  if (has('brands')) out.brands = tagList(body.brands);

  if (has('photos')) {
    const list = Array.isArray(body.photos) ? body.photos : [];
    const photos = [];
    for (const p of list) {
      const url = String(typeof p === 'string' ? p : p?.url ?? '').trim();
      if (!url) continue;
      if (!isHttpsUrl(url) || url.length > 1000) { errors.photos = 'Every photo must be an https link'; continue; }
      photos.push({ url, alt: plain(typeof p === 'string' ? '' : p?.alt, 160) });
    }
    if (photos.length > MAX_PHOTOS) errors.photos = `At most ${MAX_PHOTOS} photos`;
    out.photos = photos.slice(0, MAX_PHOTOS);
  }

  if (has('openingHours')) out.openingHours = normalizeOpeningHours(body.openingHours, errors);

  if (has('isActive')) out.isActive = body.isActive === true || body.isActive === 'true';
  if (has('seo')) out.seo = normalizeSeo(body.seo);

  if (Object.keys(errors).length) throw new InstallerInputError(errors);
  return out;
}

/** Links every client needs, built in one place so the site and the app agree. */
export function withLinks(installer) {
  if (!installer) return installer;
  const dest = `${installer.lat},${installer.lng}`;
  return {
    ...installer,
    directionsUrl: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`,
    mapsUrl: installer.googleMapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(dest)}`,
  };
}

const publicView = (doc) => {
  const { cityKey: _c, stateKey: _s, isDemo: _d, __v: _v, ...rest } = doc;
  return withLinks(rest);
};

function clampLimit(value) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_PAGE;
  return Math.min(n, MAX_PAGE);
}

function textClause(q) {
  const text = String(q || '').trim().slice(0, MAX_SEARCH);
  if (!text) return null;
  const rx = new RegExp(escapeRegex(text), 'i');
  return { $or: [{ name: rx }, { cityKey: rx }, { stateKey: rx }, { pincode: rx }] };
}

/** Demo rows are dev-only; even if one ever reached prod it must not be listed. */
const hideDemo = () => (process.env.NODE_ENV === 'production' ? { isDemo: { $in: [false, null] } } : null);

// ── public reads ────────────────────────────────────────────────────────────

export async function listPublic({ state, city, pincode, q, cursor, limit } = {}) {
  const query = { isActive: true };
  const s = String(state || '').trim().toLowerCase();
  const c = String(city || '').trim().toLowerCase();
  const p = String(pincode || '').trim();
  if (s) query.stateKey = s;
  if (c) query.cityKey = c;
  if (p) query.pincode = /^\d{6}$/.test(p) ? p : '__none__';
  const extra = [textClause(q), hideDemo()].filter(Boolean);
  const finalQuery = extra.length ? { $and: [query, ...extra] } : query;

  const page = await keysetPage({
    query: finalQuery,
    sorts: SORTS,
    sortName: 'name',
    cursor,
    pageSize: clampLimit(limit),
    find: (fq, { sort, limit: l }) =>
      installerRepository.findPage(fq, { sort, limit: l, select: PUBLIC_LIST_FIELDS, firstPhoto: true }),
  });
  return { items: page.items.map(publicView), nextCursor: page.nextCursor };
}

export async function getPublicBySlug(slug) {
  const s = slugify(slug);
  if (!s) return null;
  const doc = await installerRepository.findOneLean({ slug: s, isActive: true, ...(hideDemo() || {}) });
  return doc ? publicView(doc) : null;
}

export async function sitemapEntries() {
  const rows = await installerRepository.findSitemapRows(
    { isActive: true, isDemo: { $in: [false, null] }, 'seo.noindex': { $in: [false, null] } },
    5000,
  );
  return rows.map(({ slug, updatedAt }) => ({ slug, updatedAt }));
}

// ── staff panel ─────────────────────────────────────────────────────────────

export async function adminList({ q, status, cursor, limit } = {}) {
  const query = {};
  if (status === 'active') query.isActive = true;
  else if (status === 'inactive') query.isActive = false;
  const text = textClause(q);
  const finalQuery = text ? (Object.keys(query).length ? { $and: [query, text] } : text) : query;
  const page = await keysetPage({
    query: finalQuery,
    sorts: SORTS,
    sortName: 'name',
    cursor,
    pageSize: Math.min(clampLimit(limit), 100),
    find: (fq, { sort, limit: l }) =>
      installerRepository.findPage(fq, { sort, limit: l, select: 'name slug city state pincode phone isActive isDemo updatedAt' }),
    count: (fq) => installerRepository.countMatching(fq),
  });
  return page;
}

export async function adminGet(id) {
  if (!isObjectId(String(id))) return null;
  return installerRepository.findByIdLean(id);
}

function purge(slugs = []) {
  invalidateCache(INSTALLER_CACHE_TAG);
  revalidateFrontendTags(installerTags(slugs)).catch(() => {});
}

async function assertSlugFree(slug, exceptId = null) {
  const clash = await installerRepository.findOneLean({ slug, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }, '_id');
  if (clash) throw new InstallerInputError({ slug: `Another installer already uses the link /installers/${slug}` });
}

const isDuplicateKey = (err) => err?.code === 11000;

/**
 * `place` is what staff pasted (a Google Maps link or a full address). When the
 * body carries no pin of its own, the pin — and any address part, name or maps
 * link the body left blank — comes from looking the place up. A typed value
 * always wins over a looked-up one.
 */
async function withPlace(body, { partial }) {
  const place = String(body?.place ?? '').trim();
  const hasPin = body?.lat !== undefined && body?.lat !== '' && body?.lat !== null;
  if (!place || hasPin) return body;
  let found;
  try {
    found = await lookupPlace(place);
  } catch (err) {
    if (err instanceof PlaceLookupError) throw new InstallerInputError({ place: err.message });
    throw err;
  }
  const out = { ...body, lat: found.lat, lng: found.lng };
  for (const key of ['name', 'address', 'city', 'state', 'pincode', 'googleMapsUrl']) {
    const typed = String(body[key] ?? '').trim();
    if (!typed && found[key] && (!partial || key !== 'name')) out[key] = found[key];
  }
  return out;
}

export async function createInstaller(rawBody) {
  const body = await withPlace(rawBody || {}, { partial: false });
  if (!String(body.name ?? '').trim() && String(rawBody?.place ?? '').trim()) {
    throw new InstallerInputError({ name: 'Type the installer\'s name — the link did not include it' });
  }
  const data = normalizeInstallerInput(body, { partial: false });
  data.slug = data.slug || slugify(`${data.name} ${data.city || ''}`);
  if (!data.slug) throw new InstallerInputError({ slug: 'Could not make a link from the name' });
  await assertSlugFree(data.slug);
  try {
    const doc = await installerRepository.createOne(data);
    purge([doc.slug]);
    return doc.toObject();
  } catch (err) {
    // Two admins saving the same slug at once: the unique index decides.
    if (isDuplicateKey(err)) throw new InstallerInputError({ slug: `Another installer already uses the link /installers/${data.slug}` });
    throw err;
  }
}

export async function updateInstaller(id, body) {
  if (!isObjectId(String(id))) return null;
  const data = normalizeInstallerInput(await withPlace(body || {}, { partial: true }), { partial: true });
  const doc = await installerRepository.findDocById(id);
  if (!doc) return null;
  const oldSlug = doc.slug;
  if (data.slug && data.slug !== oldSlug) await assertSlugFree(data.slug, doc._id);
  // set + save (not findByIdAndUpdate) so the pre-validate hook keeps cityKey/stateKey in step.
  doc.set(data);
  try {
    await doc.save();
  } catch (err) {
    if (isDuplicateKey(err)) throw new InstallerInputError({ slug: `Another installer already uses the link /installers/${data.slug}` });
    throw err;
  }
  purge([oldSlug, doc.slug]);
  return doc.toObject();
}

export async function removeInstaller(id) {
  if (!isObjectId(String(id))) return null;
  const doc = await installerRepository.deleteById(new mongoose.Types.ObjectId(String(id)));
  if (doc) purge([doc.slug]);
  return doc;
}
