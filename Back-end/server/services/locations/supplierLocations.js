/**
 * Where a supplier is: state → district → town, for the team (Supplier.location).
 *
 *   pick   from the government list (indiaPlaces.js) plus the places Procurement added;
 *   add    a missing town to a district: Procurement and the admin (supplierService checks),
 *          checked here to be a place name and not a company, street or number.
 *
 * Customers never read any of it. They read the city customerCityOf() gives for the
 * district, which is saved beside it as `shipsFromCity`.
 */
import AppError from '../../utils/AppError.js';
import supplierPlaceRepository from '../../repositories/supplierPlaceRepository.js';
import { customerCityOf, districtByCode, districtOf, officialPlace } from './indiaPlaces.js';
import { cleanPlaceName, placeKey, soundKey } from './placeName.js';

const fail = (message, status) => new AppError(message, status, { expose: true });
/** A district has about 110 places at most; this only stops a runaway list of added ones. */
const ADDED_MAX = 300;
const idFor = (district, name) => `${district.code}:${soundKey(name)}`;

/** The towns of one district: [{ name, aka, added? }], and the city customers read for it. */
export async function placesOf(districtCode) {
  const d = typeof districtCode === 'string' ? districtByCode(districtCode) : null;
  if (!d) throw fail('Choose the district from the list.', 400);
  const added = (await supplierPlaceRepository.ofDistrict(d.code, ADDED_MAX))
    // The government list may have caught up with it since.
    .filter((p) => !officialPlace(d, p.name)).map((p) => ({ name: p.name, aka: [], added: true }));
  return [...d.places, ...added]
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map((p) => ({ ...p, customerCity: customerCityOf(d, p.name) }));
}
export const customerCityOfDistrict = (code) => customerCityOf(districtByCode(code));

const sameLocation = (a, b) => Boolean(a && b) && ['stateCode', 'districtCode'].every((k) => String(a[k] ?? '') === String(b[k] ?? ''))
  && placeKey(a.place) === placeKey(b.place);

/**
 * What a form sent → { location, shipsFromCity }, or null when it is what is already saved
 * (kept exactly as it is, even if the list has changed since). The town may be left out.
 */
export async function checkLocation(raw, saved = null) {
  if (typeof raw !== 'object' || Array.isArray(raw)) throw fail('Choose the state and district from the list.', 400);
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const input = { stateCode: text(raw.stateCode), districtCode: text(raw.districtCode), place: text(raw.place) };
  if (sameLocation(input, saved)) return null;
  if (!input.stateCode) throw fail('Choose the state.', 400);
  if (!input.districtCode) throw fail('Choose the district.', 400);
  const d = districtOf(input.stateCode, input.districtCode);
  if (!d) throw fail('That district is not in the state you chose. Choose both again.', 400);
  let place = '';
  if (input.place) {
    place = officialPlace(d, input.place)?.name
      || (soundKey(input.place).length > 1 && (await supplierPlaceRepository.find(idFor(d, input.place)))?.name);
    if (!place) throw fail(`“${input.place.slice(0, 60)}” is not in the list for ${d.name}. Choose it from the list, or add it.`, 400);
  }
  return {
    location: { stateCode: d.stateCode, state: d.state, districtCode: d.code, district: d.name, place },
    shipsFromCity: customerCityOf(d, place),
  };
}

/** Add a town to a district → { place: { name, added }, created }. The same one again answers the one there is. */
export async function addPlace(actor, { stateCode, districtCode, name } = {}, { isSupplierName = async () => false } = {}) {
  const d = typeof districtCode === 'string' ? districtOf(stateCode, districtCode) : null;
  if (!d) throw fail('Choose the state and district first.', 400);
  const clean = cleanPlaceName(name);
  if (clean.problem) throw fail(clean.problem, 400);
  const official = officialPlace(d, clean.name);
  if (official) return { place: { name: official.name, added: false }, created: false };
  if (soundKey(clean.name) === soundKey(d.name)) throw fail(`${d.name} is the district. Leave the town empty to save only the district.`, 400);
  if (soundKey(clean.name).length < 2) throw fail('Type the name of the place.', 400);
  if (await isSupplierName(clean.name)) throw fail(`“${clean.name}” is the name of a supplier, not a place.`, 400);
  const { place, created } = await supplierPlaceRepository.add({
    _id: idFor(d, clean.name), name: clean.name, createdBy: actor._id, createdByName: actor.name || '',
  });
  return { place: { name: place.name, added: true }, created };
}

/** "Adoor, Pathanamthitta, Kerala" ("Pathanamthitta, Kerala" without a town, or when it has the district's name). */
export const locationText = (l) => (l ? [placeKey(l.place) === placeKey(l.district) ? '' : l.place, l.district, l.state].filter(Boolean).join(', ') : '');
