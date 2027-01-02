/**
 * Builds config/india-places/places.json — every Indian state / UT, district and town a
 * supplier's location is picked from (services/locations/indiaPlaces.js).
 *
 *   node scripts/build-india-places.js <folder with the CSVs>           prints the counts
 *   node scripts/build-india-places.js <folder with the CSVs> --write   and writes the file
 *
 * Reads files and writes one file: no database, no network. Source, licence, date and how
 * to refresh: config/india-places/README.md.
 *
 * What becomes a place, per district:
 *   1. every urban local body (city, municipality, town / notified area);
 *   2. every sub-district (taluk, tehsil, mandal, circle);
 *   3. Kerala's grama panchayats: there, most towns are legally panchayats;
 *   4. OLD_CITIES: the cities the supplier list has always had, pinned to their district.
 * The directory's office words are removed ("Municipal Council Doda" → Doda, "Amta - II" →
 * Amta) and what is then the same name in the same district is one place.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitCsvLine } from '../utils/pinLocationCsv.js';
import { placeKey, soundKey } from '../services/locations/placeName.js';
import { DISTRICT_NAMES, DISTRICT_ALIASES, OLD_CITIES, NOT_THE_SAME, PLACE_ALIASES, PLACE_NAMES, SKIP_BODIES, STATE_NAMES } from '../config/india-places/corrections.js';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../config/india-places/places.json');
const SOURCE_DATE = '2026-12-08';

function readCsv(dir, name) {
  const lines = fs.readFileSync(path.join(dir, `${name}.csv`), 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const head = splitCsvLine(lines[0]);
  return lines.slice(1).map((l) => {
    const f = splitCsvLine(l);
    return Object.fromEntries(head.map((h, i) => [h, f[i] ?? '']));
  });
}

const tidy = (s) => s.replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-').replace(/^[\s.,-]+|[\s.,\-*]+$/g, '').trim();
const smallWords = (s) => s.replace(/ (And|Of|Cum)\b/g, (w) => w.toLowerCase());
const title = (s) => (s === s.toUpperCase() && s.length > 4 ? s.toLowerCase().replace(/(^|[\s-])\w/g, (c) => c.toUpperCase()) : s);

const OFFICE = /\b(?:Municipal (?:Corporation|Council|Committee|Board|Co-Operation)|Municipality|City Corporation|Nagar ?(?:Panchayat|Palika|Parishad)|Town (?:Council|Committee|Panchayat)|Tribal Taluk Office|Notified Area(?: Council)?|Railway Settlement|C\.D\.Block)\b,?/gi;
const TAIL = /\s(?:TC|MB|Circle|Hq|Sdo|Adc|Eac|St|P\.S|Pt|Sadar|Rural|Urban|U)$/i;
const PART = /\s*-?\s*(?:\b(?:I|II|III|IV|V)|\d+)$/;
const SIDE = /[\s-]?(?:North|South|East|West|Central|City|Town)$/i;
// "(Kurnool)", "(Rural)", "(M)", "(20)" only tell two offices apart; "(Daltonganj)" is another name.
const NOTE = /^(?:[A-Z]{1,2}|bk|pt.*|np|gba|m corp\.?|rural|urban|east|west|north|south|old|station|\d+|g|town|.* circle)$/i;

/** Letters to change to turn one name into the other, counted only up to what matters here. */
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = i - 1;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const up = row[j];
      row[j] = Math.min(up + 1, row[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = up;
    }
  }
  return row[b.length];
}
/**
 * The town and its taluk, spelt by two offices ("Proddatur" / "Proddutur"). The pairs that
 * look alike but are two places are in NOT_THE_SAME, read by hand.
 */
function sameByEye(a, b) {
  const [x, y] = [placeKey(a), placeKey(b)];
  if (x[0] !== y[0] || Math.min(x.length, y.length) < 6 || NOT_THE_SAME.has([a, b].sort().join('|'))) return false;
  const d = distance(x, y);
  return d <= 1 || (d === 2 && Math.min(x.length, y.length) > 7);
}

/** An office's name → { name, aka } ('' when nothing is left of it). */
export function cleanName(raw, regionKeys = new Set()) {
  const aka = [];
  let s = (PLACE_NAMES[raw.trim()] || raw).replace(/ H\/O.*$| ?\/.*$/, '').replace(/\*/g, '').replace(/[.,\s]*\(([^)]*)\)?/g, (_, inner) => {
    const word = tidy(inner);
    if (word && !NOTE.test(word) && !regionKeys.has(soundKey(word)) && /^[A-Za-z][A-Za-z .-]{2,}$/.test(word)) aka.push(title(word));
    return ' ';
  });
  s = tidy(s.replace(OFFICE, ' '));
  for (let before = ''; before !== s;) {
    before = s;
    s = tidy(s.replace(TAIL, '').replace(PART, ''));
  }
  return { name: smallWords(title(s)), aka };
}

export function build(dir, { log = () => {} } = {}) {
  const districts = new Map();
  const states = new Map();
  for (const r of readCsv(dir, 'states')) {
    const raw = r['State Name (In English)'];
    states.set(r['State Code'], { code: r['State Code'], name: STATE_NAMES[raw] || smallWords(raw), ut: r['State or UT'] === 'U', districts: [] });
  }
  for (const r of readCsv(dir, 'districts')) {
    const raw = tidy(r['District Name(In English)']);
    const name = DISTRICT_NAMES[raw] || smallWords(title(tidy(raw.replace(/\(.*$/, ''))));
    const also = /\(([A-Za-z ]{4,})\)/.exec(raw)?.[1];
    const aka = [...new Set([...(DISTRICT_ALIASES[name] || []), ...(placeKey(raw) !== placeKey(name) && !raw.includes('(') ? [raw] : []), ...(also && also !== 'M C B' ? [also] : [])])];
    const d = { code: r['District Code'], name, aka, rows: new Map() };
    districts.set(d.code, d);
    states.get(r['State Code']).districts.push(d);
  }
  const regionKeys = new Set([...[...districts.values()].map((d) => soundKey(d.name)), ...[...states.values()].map((s) => soundKey(s.name))]);
  const stateOf = new Map([...states.values()].flatMap((s) => s.districts.map((d) => [d.code, s])));

  const merged = [];
  const add = (code, raw, kind) => {
    const d = districts.get(code);
    const { name, aka } = cleanName(raw, regionKeys);
    if (!d || name.length < 2 || !/^[A-Za-z][A-Za-z .'&-]*$/.test(name) || /^(?:sadar|city|town|north|south|east|west|central)$/i.test(name)) {
      if (!d || name) log(`left out: ${raw} (${d?.name || code})`);
      return;
    }
    const sound = soundKey(name);
    const same = d.rows.get(sound) || [...d.rows.values()].find((p) => !p.kinds.has(kind) && sameByEye(p.name, name));
    if (!same) { d.rows.set(sound, { name, aka: new Set(aka), kinds: new Set([kind]) }); return; }
    same.kinds.add(kind);
    if (placeKey(same.name) !== placeKey(name)) { same.aka.add(name); merged.push(`${d.name}: ${same.name} = ${name} (${kind})`); }
    aka.forEach((a) => same.aka.add(a));
  };

  // The old list first, so its spelling is the one kept.
  for (const [city, [stateName, districtName]] of Object.entries(OLD_CITIES)) {
    const d = [...districts.values()].find((x) => x.name === districtName && stateOf.get(x.code).name === stateName);
    if (!d) throw new Error(`OLD_CITIES: no district ${districtName}, ${stateName}`);
    add(d.code, city, 'old list');
  }

  const cover = new Map();
  for (const r of readCsv(dir, 'statewise_ulbs_coverage')) {
    if (!r['District Code']) continue;
    const c = cover.get(r['Local Body Code']) || new Map();
    c.set(r['District Code'], (c.get(r['District Code']) || 0) + 1);
    cover.set(r['Local Body Code'], c);
  }
  const noDistrict = [];
  for (const r of readCsv(dir, 'urban_local_bodies')) {
    const raw = r['Local Body Name (In English)'];
    if (SKIP_BODIES.has(raw.trim())) continue;
    const c = cover.get(r['Local Body Code']);
    // A body that spills over a border belongs to the district holding most of it.
    const code = c && [...c].sort((a, b) => b[1] - a[1])[0][0];
    if (!code) { noDistrict.push(`${raw}, ${r['State Name']}`); continue; }
    add(code, raw, 'town');
  }
  for (const r of readCsv(dir, 'subdistricts')) add(r['District Code'], r['Sub-district Name'], 'taluk');

  const bodies = readCsv(dir, 'pri_local_bodies').filter((r) => r['State Name'] === 'Kerala');
  const byCode = new Map(bodies.map((r) => [r['Localbody Code'], r]));
  const kerala = new Map([...states.values()].find((s) => s.name === 'Kerala').districts.map((d) => [soundKey(d.name), d.code]));
  for (const r of bodies.filter((b) => b['Localbody Type Code'] === '3')) {
    const block = byCode.get(r['Parent Localbody Code']);
    const top = byCode.get(block?.['Parent Localbody Code']);
    const code = top && kerala.get(soundKey(cleanName(top['Localbody Name (In English)']).name));
    if (!code) { noDistrict.push(`${r['Localbody Name (In English)']}, Kerala`); continue; }
    add(code, r['Localbody Name (In English)'], 'panchayat');
  }

  // "Ludhiana East" beside "Ludhiana" is a tax office of the same city, not another place.
  for (const d of districts.values()) {
    for (const [k, p] of [...d.rows]) {
      const base = p.name.replace(SIDE, '');
      if (base !== p.name && (d.rows.has(soundKey(base)) || soundKey(base) === soundKey(d.name))) {
        d.rows.delete(k);
        if (!d.rows.has(soundKey(base))) d.rows.set(soundKey(base), { name: base, aka: new Set() });
      }
    }
    for (const p of [...d.rows.values()]) (PLACE_ALIASES[`${p.name}|${d.name}`] || []).forEach((a) => {
      p.aka.add(a);
      if (soundKey(a) !== soundKey(p.name)) d.rows.delete(soundKey(a)); // listed under both names
    });
  }

  const byName = (a, b) => (a.name < b.name ? -1 : 1);
  const out = {
    source: 'Local Government Directory, Ministry of Panchayati Raj, Government of India (https://lgdirectory.gov.in)',
    licence: 'Government Open Data License - India (GODL-India)',
    date: SOURCE_DATE,
    states: [...states.values()].sort(byName).map((s) => ({
      code: s.code, name: s.name, ...(s.ut ? { ut: true } : {}),
      districts: s.districts.sort(byName).map((d) => ({
        code: d.code, name: d.name, ...(d.aka.length ? { aka: d.aka } : {}),
        // "Adoor", or ["Medininagar", "Daltonganj"]: the name, then its other names.
        places: [...d.rows.values()].sort(byName).map((p) => (p.aka.size ? [p.name, ...[...p.aka].sort()] : p.name)),
      })),
    })),
  };
  return { out, merged, noDistrict };
}

/** One district a line: a refresh then shows in a diff as the districts that changed. */
export const serialise = ({ states, ...head }) => `{\n${Object.entries(head).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)},`).join('\n')}\n"states": [\n${
  states.map(({ districts, ...s }) => `{${JSON.stringify(s).slice(1, -1)},"districts":[\n${districts.map((d) => JSON.stringify(d)).join(',\n')}\n]}`).join(',\n')}\n]\n}\n`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, ...flags] = process.argv.slice(2);
  if (!dir) { console.error('Usage: node scripts/build-india-places.js <folder with the CSVs> [--write]'); process.exit(1); }
  const verbose = flags.includes('--verbose');
  const { out, merged, noDistrict } = build(dir, { log: verbose ? console.log : undefined });
  if (verbose) merged.forEach((m) => console.log('merged:', m));
  console.log('No district in the directory, left out:', noDistrict.join('; '));
  const ds = out.states.flatMap((s) => s.districts);
  console.log({ states: out.states.length, districts: ds.length, places: ds.reduce((n, d) => n + d.places.length, 0), merged: merged.length, emptyDistricts: ds.filter((d) => !d.places.length).map((d) => d.name) });
  if (flags.includes('--write')) fs.writeFileSync(OUT, serialise(out));
}
