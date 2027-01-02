/** A supplier's location on the phone: finding places, and never changing one nobody touched. */
import { listRow, type SupplierRow } from '../src/api/queues';
import { createSupplyApi, type SupplierFull } from '../src/api/supply';
import { EMPTY_SUPPLIER, supplierBody, supplierToInput } from '../src/lib/supply';
import { findPlaces, isNewPlace, locationLine, locationProblem, withLocation } from '../src/lib/supplierLocation';

const KERALA = [{ name: 'Ernakulam', aka: ['Kochi', 'Cochin'] }, { name: 'Kozhikode', aka: ['Calicut'] }, { name: 'Pathanamthitta' }, { name: 'Wayanad', aka: ['Wynad'] }];
const AT = { stateCode: '32', state: 'Kerala', districtCode: '564', district: 'Pathanamthitta', place: 'Adoor' };
const saved = { ...EMPTY_SUPPLIER, name: 'Demo', address: '1 Road', shipsFromCity: 'Kochi', location: null, payment: { ...EMPTY_SUPPLIER.payment, accountMasked: '' } } as SupplierFull;

test('found by part of a name, an older name or a close spelling', () => {
  const f = (t: string) => findPlaces(KERALA, t).map((x) => x.name);
  expect(f('pathanam')).toEqual(['Pathanamthitta']);
  expect(f('pathanamthita')).toEqual(['Pathanamthitta']);
  expect(f('calicut')).toEqual(['Kozhikode']);
  expect(f('')).toHaveLength(4);
  expect(f('qqq')).toEqual([]);
  expect([isNewPlace(KERALA, 'Cochin'), isNewPlace(KERALA, 'k'), isNewPlace(KERALA, 'Kakkanad')]).toEqual([false, false, true]);
});

test('untouched, no location is sent and the old city goes back as it was', () => {
  const body = withLocation(supplierBody(supplierToInput(saved), 'ifsc'), false, null);
  expect(body).not.toHaveProperty('location');
  expect(body).toMatchObject({ shipsFromCity: 'Kochi', address: '1 Road' });
  const withOne = { ...saved, location: AT, shipsFromCity: 'Pathanamthitta' };
  expect(withLocation(supplierBody(supplierToInput(withOne), 'ifsc'), false, AT)).not.toHaveProperty('location');
});

test('picked: codes only, and the old city is left out; cleared: both empty', () => {
  const body = supplierBody(supplierToInput(saved), 'ifsc');
  const picked = withLocation(body, true, AT);
  expect(picked.location).toEqual({ stateCode: '32', districtCode: '564', place: 'Adoor' });
  expect(picked).not.toHaveProperty('shipsFromCity');
  expect(withLocation(body, true, null)).toMatchObject({ location: null, shipsFromCity: '' });
  expect(locationProblem(true, { stateCode: '32', state: 'Kerala' })).toMatch(/district too/);
  expect([locationProblem(true, AT), locationProblem(true, null), locationProblem(false, null)]).toEqual(['', '', '']);
});

test('the list row reads the place; an older server sends none', () => {
  expect(locationLine(listRow({ id: 's', name: 'x', active: true, location: AT } as SupplierRow).location!)).toBe('Adoor, Pathanamthitta, Kerala');
  expect(locationLine({ ...AT, place: '' })).toBe('Pathanamthitta, Kerala');
  expect(listRow({ id: 's', name: 'x', active: true } as SupplierRow).location).toBeNull();
});

test('the addresses it calls', async () => {
  const calls: unknown[] = [];
  const http = {
    get: async (p: string) => { calls.push(p); return {}; },
    post: async (p: string, b: unknown) => { calls.push([p, b]); return { place: { name: 'Kakkanad' } }; },
  };
  const api = createSupplyApi({ http } as never);
  await api.supplierLocations();
  await api.districtPlaces('564');
  const body = { stateCode: '32', districtCode: '555', name: 'kakkanad' };
  expect(await api.addSupplierPlace(body)).toEqual({ name: 'Kakkanad' });
  expect(calls).toEqual(['/suppliers/locations', '/suppliers/locations/places?district=564', ['/suppliers/locations/places', body]]);
});
