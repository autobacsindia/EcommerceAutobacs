/**
 * Home — premium look helpers. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deliverLabel, iconForCategory, splitAccent } from '../rules.ts';

test('the "N% off" part of a hero title is picked out for the lime highlight', () => {
  assert.deepEqual(splitAccent('Up to 55% off on top upgrades'), ['Up to ', '55% off', ' on top upgrades']);
  assert.deepEqual(splitAccent('Flat 10% OFF'), ['Flat ', '10% OFF', '']);
});

test('a title with no discount is left whole (no empty lime span)', () => {
  assert.deepEqual(splitAccent('New arrivals this week'), ['New arrivals this week', '', '']);
});

test('live categories get a matching icon; an unknown one a generic icon', () => {
  assert.equal(iconForCategory({ slug: 'suspension', name: 'Suspension' }), 'car-lifted-pickup');
  assert.equal(iconForCategory({ slug: 'tail-lamp', name: 'tail lamp' }), 'car-parking-lights');
  assert.equal(iconForCategory({ slug: 'lighting', name: 'Lighting' }), 'car-light-high');
  assert.equal(iconForCategory({ slug: 'recliner-seat', name: 'recliner seat' }), 'seat-recline-extra');
  assert.equal(iconForCategory({ slug: 'mystery', name: 'Mystery box' }), 'car-wrench');
});

test('every icon name exists in the installed icon font', () => {
  const glyphs = JSON.parse(readFileSync(new URL('../../../node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/MaterialCommunityIcons.json', import.meta.url)));
  const src = readFileSync(new URL('../rules.ts', import.meta.url), 'utf8');
  for (const [, name] of src.matchAll(/'([a-z-]+)'\]/g)) assert.ok(name in glyphs, name);
  assert.ok('car-wrench' in glyphs);
});

test('deliverLabel: default address as "City, State – PIN"', () => {
  assert.equal(deliverLabel([{ city: 'Kochi', state: 'Kerala', postalCode: '682001' }, { city: 'Kannur', state: 'Kerala', postalCode: '670001', isDefault: true }]), 'Kannur, Kerala – 670001');
});

test('deliverLabel: first address when none is default; null when there are none', () => {
  assert.equal(deliverLabel([{ city: 'Kochi', state: 'Kerala', postalCode: '' }]), 'Kochi, Kerala');
  assert.equal(deliverLabel([]), null);
  assert.equal(deliverLabel(undefined), null);
});
