/** State and City lists, and nearest-first for a typed area. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { areaFromInstallers, citiesOf, distanceKm, formatKm, inPlace, nearestFirst, statesOf, toArea } from '../rules.ts';

const LIST = [
  { slug: 'a', state: 'Kerala', city: 'Kochi', pincode: '682030', lat: 10.0, lng: 76.3 },
  { slug: 'b', state: 'Tamil Nadu', city: 'Chennai', pincode: '600001', lat: 13.08, lng: 80.27 },
  { slug: 'c', state: 'Kerala', city: 'Thrissur', pincode: '680001', lat: 10.52, lng: 76.21 },
  { slug: 'd', state: '', city: '', pincode: '', lat: 28.6, lng: 77.2 },
];
const slugs = (l) => l.map((i) => i.slug);

test('lists: only places that have an installer, A to Z, no blanks', () => {
  assert.deepEqual(statesOf(LIST), ['Kerala', 'Tamil Nadu']);
  assert.deepEqual(citiesOf(LIST, 'kerala'), ['Kochi', 'Thrissur']);
  assert.deepEqual(citiesOf(LIST, ''), ['Chennai', 'Kochi', 'Thrissur']);
  assert.deepEqual(slugs(inPlace(LIST, 'Kerala', '')), ['a', 'c']);
  assert.deepEqual(slugs(inPlace(LIST, '', 'Chennai')), ['b']);
  assert.equal(inPlace(LIST, '', '').length, 4);
});

test('nearest first, without changing the original list', () => {
  assert.deepEqual(slugs(nearestFirst(LIST, { lat: 13, lng: 80 })), ['b', 'c', 'a', 'd']);
  assert.deepEqual(slugs(LIST), ['a', 'b', 'c', 'd']);
  assert.ok(Math.abs(distanceKm(LIST[0], LIST[2]) - 58.6) < 1);
  assert.equal(formatKm(3.14), '3.1 km');
  assert.equal(formatKm(1234.4), '1,234 km');
});

test('area: a city or PIN we have is answered here; others need the server', () => {
  assert.equal(areaFromInstallers(LIST, ' kochi ').label, 'Kochi');
  assert.equal(areaFromInstallers(LIST, '680001').label, '680001');
  assert.equal(areaFromInstallers(LIST, 'Kakkanad'), null);
  assert.equal(areaFromInstallers(LIST, ''), null);
  assert.deepEqual(toArea({ lat: 10, lng: 76, label: 'Kakkanad' }, 'kakkanad'), { lat: 10, lng: 76, label: 'Kakkanad' });
  assert.equal(toArea({ lat: 10, lng: 76 }, ' x ').label, 'x');
  for (const bad of [null, {}, { lat: '10', lng: 76 }]) assert.equal(toArea(bad, 'x'), null);
});
