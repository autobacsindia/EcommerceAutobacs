/**
 * Every Indian state / UT, its districts and their towns (config/india-places), read once
 * when the server starts. Pure lookups: no database, no network. The places Procurement
 * adds are services/locations/supplierLocations.js.
 *
 * customerCityOf() is the ONLY way from a supplier's location to words a customer can read.
 * It answers with a city of the old list, or the district's city, from our own files. A
 * place somebody typed is never an input to those words, only its district is.
 */
import { readFileSync } from 'node:fs';
import { CUSTOMER_CITY, OLD_CITIES } from '../../config/india-places/corrections.js';
import { placeKey, soundKey } from './placeName.js';

const DATA = JSON.parse(readFileSync(new URL('../../config/india-places/places.json', import.meta.url), 'utf8'));

const toPlace = (p) => (Array.isArray(p) ? { name: p[0], aka: p.slice(1) } : { name: p, aka: [] });
const DISTRICTS = new Map();
for (const s of DATA.states) {
  for (const d of s.districts) {
    DISTRICTS.set(d.code, { code: d.code, name: d.name, state: s.name, stateCode: s.code, places: d.places.map(toPlace) });
  }
}

/** States with their districts, for the first two boxes (about 800 names; the towns are asked for by district). */
export const STATES = Object.freeze(DATA.states.map((s) => ({
  code: s.code,
  name: s.name,
  districts: s.districts.map((d) => ({ code: d.code, name: d.name, aka: d.aka || [] })),
})));

/** { code, name, state, stateCode, places } or null, and null when it is not in `stateCode`. */
export function districtOf(stateCode, districtCode) {
  const d = DISTRICTS.get(String(districtCode ?? ''));
  return d && d.stateCode === String(stateCode ?? '') ? d : null;
}
export const districtByCode = (code) => DISTRICTS.get(String(code ?? '')) || null;

/** The official town of this district by any of its names or spellings, or null. */
export function officialPlace(district, name) {
  const key = placeKey(name);
  if (!key) return null;
  const exact = district.places.find((p) => [p.name, ...p.aka].some((n) => placeKey(n) === key));
  const sound = soundKey(name);
  return exact || district.places.find((p) => [p.name, ...p.aka].some((n) => soundKey(n) === sound)) || null;
}

const inDistrict = (city, d) => OLD_CITIES[city]?.[0] === d.state && OLD_CITIES[city]?.[1] === d.name;

/** What customers read for a district: "Kochi" for Ernakulam, "Pathanamthitta" for Pathanamthitta. */
const cityOfDistrict = (d) => CUSTOMER_CITY[`${d.name}|${d.state}`] || CUSTOMER_CITY[`*|${d.state}`] || d.name;

/** The city customers may read for a supplier in this district (and town, when it is one of the old cities). */
export function customerCityOf(district, place = '') {
  const town = place ? officialPlace(district, place)?.name : '';
  return town && inDistrict(town, district) ? town : cityOfDistrict(district);
}

/** Every such district city, for the fixed list in config/shipsFromCities.js. */
export const DISTRICT_CITIES = Object.freeze([...new Set([...DISTRICTS.values()].map(cityOfDistrict))].sort());
