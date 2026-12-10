/**
 * Model years for a product's vehicle fits (Product.vehicleFitYears).
 *
 * `compatibleVehicles` says WHICH vehicles a part fits; it holds Vehicle ids and
 * a Vehicle row is only make + model, so it cannot say WHICH YEARS. A Fortuner
 * part may fit Type 3 (2016–2020) but not Type 1 (2009–2012). This file holds:
 *
 *   normalizeVehicleFitYears()  – the write-path validator (admin saves).
 *   parseYearRanges()           – finds "2018–2023", "2016+", "2015-18",
 *                                 "2020 onwards", "2020 >" in free text.
 *   proposeFitYears()           – the backfill's guess for one product × vehicle,
 *                                 with a confidence and the text it came from.
 *
 * A year range is { yearFrom, yearTo } with yearTo === null meaning "onwards".
 * An empty array is the normal, valid state: the storefront then shows the
 * vehicle without years, exactly as before this field existed.
 */

export const MIN_FIT_YEAR = 1950;
/** Latest year we accept: next year's models go on sale late this year. */
export const maxFitYear = (now = new Date()) => now.getFullYear() + 1;

const toObjectIdString = (v) => {
  if (v == null) return '';
  if (typeof v === 'object' && v._id) return String(v._id);
  return String(v);
};

const toYear = (raw) => {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) ? n : NaN;
};

export class FitYearsError extends Error {}

/**
 * Validate and clean `vehicleFitYears` from an admin save.
 *
 * - Rows for a vehicle that is not in `compatibleVehicles` are DROPPED, not
 *   rejected: unticking a vehicle in the editor must not fail the save.
 * - A row with neither year is dropped (that is "no year known").
 * - A bad year or yearTo < yearFrom throws FitYearsError (shown to the admin).
 * - One row per vehicle; a duplicate is rejected rather than silently picked.
 * - Only a "to" year ("up to 2019") is rejected: "fits everything up to 2019"
 *   is almost never what staff mean and would mislabel older generations.
 *
 * @param {unknown} raw
 * @param {Array<unknown>} compatibleVehicles ids (or populated docs)
 * @returns {Array<{vehicle:string, yearFrom:number, yearTo:number|null}>}
 */
export function normalizeVehicleFitYears(raw, compatibleVehicles, now = new Date()) {
  if (raw == null || raw === '') return [];
  if (!Array.isArray(raw)) throw new FitYearsError('Model years must be a list');
  const allowed = new Set((compatibleVehicles || []).map(toObjectIdString));
  const max = maxFitYear(now);
  const seen = new Set();
  const out = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const vehicle = toObjectIdString(row.vehicle);
    if (!vehicle || !allowed.has(vehicle)) continue;
    const yearFrom = toYear(row.yearFrom);
    const yearTo = toYear(row.yearTo);
    if (yearFrom === null && yearTo === null) continue;
    if (yearFrom === null) throw new FitYearsError('Enter the first model year (the "from" year)');
    for (const y of [yearFrom, yearTo]) {
      if (y === null) continue;
      if (Number.isNaN(y) || y < MIN_FIT_YEAR || y > max) {
        throw new FitYearsError(`Model years must be whole years from ${MIN_FIT_YEAR} to ${max}`);
      }
    }
    if (yearTo !== null && yearTo < yearFrom) {
      throw new FitYearsError('The "to" year cannot be before the "from" year');
    }
    if (seen.has(vehicle)) throw new FitYearsError('Each vehicle can have only one year range');
    seen.add(vehicle);
    out.push({ vehicle, yearFrom, yearTo });
  }
  return out;
}

/** "2016–2023", "2020 onwards", "2020". Empty string for no range. */
export function formatFitYears(r) {
  if (!r || r.yearFrom == null) return '';
  if (r.yearTo == null) return `${r.yearFrom} onwards`;
  if (r.yearTo === r.yearFrom) return String(r.yearFrom);
  return `${r.yearFrom}–${r.yearTo}`;
}

// ── Free-text parsing (backfill only) ────────────────────────────────────────

const Y4 = '(19[5-9]\\d|20[0-4]\\d)';
const SEP = '\\s*(?:-|–|—|to|>)\\s*';
const NOT_NUM_BEFORE = '(?<![\\d.])';
const NOT_NUM_AFTER = '(?![\\d.])';
const PATTERNS = [
  // 2018–2023, 2012- 2016, 2014 to2016, [2018 – 2025]
  ['range', new RegExp(`${NOT_NUM_BEFORE}${Y4}${SEP}${Y4}${NOT_NUM_AFTER}`, 'gi')],
  // 2015-18, 2017-24, 2002-12
  ['range2', new RegExp(`${NOT_NUM_BEFORE}${Y4}${SEP}(\\d{2})${NOT_NUM_AFTER}`, 'gi')],
  // 2016+, 2020 onwards, 2020-Present, 2020 >, (2020 and onwards)
  ['open', new RegExp(`${NOT_NUM_BEFORE}${Y4}(?:\\s*\\+|\\s*(?:-|–)?\\s*(?:present|now)\\b|\\s*(?:-|–)\\s*on(?:wards?)?\\b|\\s+(?:and\\s+)?onwards?\\b|\\s*>(?!\\s*\\d))`, 'gi')],
  // a lone year: "Mahindra Thar 2020"
  ['single', new RegExp(`(?<![\\d.\\w])${Y4}(?![\\d.\\w])`, 'g')],
];

/** Years followed by these words describe a LOOK, not a fit: "Wrangler 2024 Style grill". */
const STYLE_AFTER = /^\s*\)?\s*(?:style|styled|look|design|facelift look)\b/i;
/** …and so are years right after them: "Mustang Style (2025) Headlights". */
const STYLE_BEFORE = /(?:style|styled|look|design)\s*\(?\s*$/i;
/** Spec placeholders left by a template: "[confirm years: e.g. 2010–2022 / GT]". */
const PLACEHOLDER_BEFORE = /(?:e\.g\.|eg\.|example|confirm)[^\]]{0,40}$/i;

/**
 * Find year ranges in free text.
 * @returns {Array<{yearFrom:number, yearTo:number|null, kind:string, start:number, end:number}>}
 */
export function parseYearRanges(text, now = new Date()) {
  const s = String(text || '');
  const max = maxFitYear(now);
  const taken = [];
  const out = [];
  for (const [kind, re] of PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s))) {
      const start = m.index;
      const end = start + m[0].length;
      if (taken.some(([a, b]) => a < end && start < b)) continue;
      const yearFrom = Number(m[1]);
      let yearTo;
      if (kind === 'range') yearTo = Number(m[2]);
      else if (kind === 'range2') yearTo = Math.floor(yearFrom / 100) * 100 + Number(m[2]);
      else if (kind === 'open') yearTo = null;
      else yearTo = yearFrom;
      taken.push([start, end]);
      if (yearFrom < 1980 || yearFrom > max) continue;
      if (yearTo !== null && (yearTo < yearFrom || yearTo > max)) continue;
      if (STYLE_AFTER.test(s.slice(end, end + 20))) continue;
      if (STYLE_BEFORE.test(s.slice(Math.max(0, start - 12), start))) continue;
      if (PLACEHOLDER_BEFORE.test(s.slice(Math.max(0, start - 40), start))) continue;
      out.push({ yearFrom, yearTo, kind, start, end });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

const CONVERSION_TITLE = /conversion|upgrade|facelift|\bto\b[^|]*\b(?:19|20)\d\d/i;
const FIT_SPEC_KEY = /compat|fit|model|vehicle/i;

const stripHtml = (html) => String(html || '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&gt;/g, '>')
  .replace(/&lt;/g, '<')
  .replace(/&#8211;|&ndash;/g, '–')
  .replace(/&#8212;|&mdash;/g, '—')
  .replace(/\s+/g, ' ')
  .trim();

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Ranges that sit right after (or right before) the vehicle's model name.
 * `full` is true when the WHOLE model name matched ("Hilux Revo"), false when
 * only its first word did ("Hilux" for a "Hilux Revo" row) — a weaker signal.
 * A comma or semicolon between the name and the years breaks the link: that
 * is a list of different cars ("AMAZE/ BR-V, CITY 2015>").
 */
function rangesNearVehicle(text, vehicle, ranges) {
  const lower = text.toLowerCase();
  const model = String(vehicle.model || '').toLowerCase().trim();
  if (!model) return [];
  const first = model.split(/\s+/)[0];
  const names = [[model, true], ...(first !== model ? [[first, false]] : [])];
  const hits = new Map();
  for (const [name, full] of names) {
    if (name.length < 2) continue;
    const re = new RegExp(`(?<![a-z0-9])${escapeRe(name)}(?![a-z0-9])`, 'g');
    let m;
    while ((m = re.exec(lower))) {
      const nameEnd = m.index + m[0].length;
      for (const r of ranges) {
        const gapAfter = r.start - nameEnd;
        const gapBefore = m.index - r.end;
        const linked = (gapAfter >= 0 && gapAfter <= 45 && !/[,;]/.test(lower.slice(nameEnd, r.start)))
          || (gapBefore >= 0 && gapBefore <= 3 && !lower.slice(r.end, m.index).trim());
        if (linked && !(hits.get(r) === true)) hits.set(r, full);
      }
    }
  }
  return [...hits].map(([r, full]) => ({ ...r, full }));
}

const sameRange = (a, b) => a.yearFrom === b.yearFrom && a.yearTo === b.yearTo;
const distinctRanges = (rs) => rs.filter((r, i) => rs.findIndex((x) => sameRange(x, r)) === i);

/**
 * Propose a year range for one product × vehicle from the product's own text.
 *
 * Confidence:
 *   high   – an explicit range / "2016+" in the TITLE or a fitment spec row,
 *            right next to this vehicle's FULL model name, with no other range
 *            for it. The backfill writes these.
 *   medium – from the short/long description, a lone year ("Thar 2020"), a
 *            range not next to the vehicle's name, only the first word of a
 *            longer model name, or a multi-model catalogue line.
 *            A suggestion for staff; never written without their OK.
 *   none   – nothing usable, or ambiguous (several different ranges, or a
 *            conversion kit whose years describe the target look).
 *
 * @returns {{ yearFrom:number|null, yearTo:number|null, confidence:'high'|'medium'|'none', source:string, evidence:string }}
 */
export function proposeFitYears(product, vehicle, fitCount, now = new Date()) {
  const spec = (product.specifications || [])
    .filter((x) => x && FIT_SPEC_KEY.test(String(x.key || '')))
    .map((x) => `${x.key}: ${x.value}`)
    .join(' ; ');
  const fields = [
    ['title', String(product.name || '')],
    ['specifications', spec],
    ['short description', stripHtml(product.shortDescription)],
    ['description', stripHtml(product.description)],
  ];
  const conversion = CONVERSION_TITLE.test(String(product.name || ''));
  let note = '';
  for (const [source, text] of fields) {
    const ranges = parseYearRanges(text, now);
    if (!ranges.length) continue;
    const near = rangesNearVehicle(text, vehicle, ranges);
    const pool = distinctRanges(near.length ? near : ranges);
    let pick = null;
    let explicit = false;
    if (!conversion && near.length && pool.length === 1) {
      pick = near[0];
      explicit = near.some((r) => r.full);
    } else if (!conversion && fitCount === 1 && pool.length === 1) {
      pick = ranges[0];
    } else {
      if (!note) {
        const list = pool.slice(0, 4).map(formatFitYears).join(', ');
        note = conversion
          ? `conversion/upgrade kit — years in the ${source} describe the new look (${list})`
          : `${source} mentions several years (${list})`;
      }
      continue;
    }
    const strongSource = source === 'title' || source === 'specifications';
    // A field listing many different ranges is a multi-model catalogue line
    // ("SWIFT DEZIRE PETROL 2004>10, SWIFT 18>…" on a BMC filter): proximity
    // alone is not enough to trust which range belongs to which car.
    const shortForms = (text.match(/\b\d{2}\s*>/g) || []).length; // BMC style "i20 11>"
    const catalogueList = distinctRanges(ranges).length + shortForms > 2;
    const confidence = strongSource && !catalogueList && pick.kind !== 'single' && explicit ? 'high' : 'medium';
    const from = Math.max(0, pick.start - 40);
    const evidence = `${source}: "…${text.slice(from, pick.end + 15).trim()}…"`;
    return { yearFrom: pick.yearFrom, yearTo: pick.yearTo, confidence, source, evidence };
  }
  return { yearFrom: null, yearTo: null, confidence: 'none', source: '', evidence: note };
}

// ── Backfill planning (pure; scripts/backfill-vehicle-fit-years.js does I/O) ──

/** Key for one product × vehicle fit, as used in the staff CSV. */
export const fitKey = (productId, vehicleId) => `${productId}:${vehicleId}`;

/**
 * Decide what the backfill does for one product.
 *
 *   keep      – the fit already has years. NEVER overwritten by the backfill.
 *   fill      – high-confidence years from the title / fitment spec. Written.
 *   approved  – staff approved this row in the CSV (their years). Written.
 *   suggest   – medium-confidence guess. Listed for staff, not written.
 *   staff     – nothing usable. Listed for staff, not written.
 *
 * @param {object} product  lean doc: _id, name, compatibleVehicles, vehicleFitYears, text fields
 * @param {Map<string, {make:string, model:string}>} vehiclesById
 * @param {Map<string, {yearFrom:number, yearTo:number|null}>} approved  fitKey → staff years
 * @returns {{ rows: object[], next: object[]|null }} next = full new vehicleFitYears, or null if unchanged
 */
export function planProductFitYears(product, vehiclesById, approved = new Map(), now = new Date()) {
  const fitIds = (product.compatibleVehicles || []).map(toObjectIdString).filter((id) => vehiclesById.has(id));
  const stored = new Map((product.vehicleFitYears || []).map((r) => [toObjectIdString(r.vehicle), r]));
  const rows = [];
  const next = [];
  let changed = false;
  for (const vehicleId of fitIds) {
    const vehicle = vehiclesById.get(vehicleId);
    const base = { vehicleId, vehicle: `${vehicle.make} ${vehicle.model}` };
    const current = stored.get(vehicleId);
    if (current) {
      rows.push({ ...base, action: 'keep', yearFrom: current.yearFrom, yearTo: current.yearTo ?? null, confidence: '', source: 'already saved', evidence: '' });
      next.push({ vehicle: vehicleId, yearFrom: current.yearFrom, yearTo: current.yearTo ?? null });
      continue;
    }
    const proposal = proposeFitYears(product, vehicle, fitIds.length, now);
    const staff = approved.get(fitKey(String(product._id), vehicleId));
    if (staff) {
      rows.push({ ...base, action: 'approved', yearFrom: staff.yearFrom, yearTo: staff.yearTo ?? null, confidence: proposal.confidence, source: 'staff', evidence: proposal.evidence });
      next.push({ vehicle: vehicleId, yearFrom: staff.yearFrom, yearTo: staff.yearTo ?? null });
      changed = true;
      continue;
    }
    const action = proposal.confidence === 'high' ? 'fill' : proposal.confidence === 'medium' ? 'suggest' : 'staff';
    rows.push({ ...base, action, ...proposal });
    if (action === 'fill') {
      next.push({ vehicle: vehicleId, yearFrom: proposal.yearFrom, yearTo: proposal.yearTo });
      changed = true;
    }
  }
  // Same validator as an admin save, so the backfill can never store a row the
  // editor would reject. Throws FitYearsError on a bad staff-approved row.
  return { rows, next: changed ? normalizeVehicleFitYears(next, fitIds, now) : null };
}
