/** Sort and filter choices, and what they ask the server. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_FILTERS, SORTS, activeFilterCount, hubIsOn, pickMake, pickModel, showResultsLabel, sortParams, toggleChild, toggleHub, toggleMyCar, vehicleQuery,
} from '../listingRules.ts';

test('sort: the server reads sortBy + order, as the website sends them', () => {
  assert.equal(sortParams(''), null);
  assert.equal(sortParams(undefined), null);
  assert.deepEqual(sortParams('price'), { sortBy: 'price', order: 'asc' });
  assert.deepEqual(sortParams('-price'), { sortBy: 'price', order: 'desc' });
  assert.deepEqual(sortParams('name'), { sortBy: 'name', order: 'asc' });
  assert.deepEqual(sortParams('-salesScore'), { sortBy: 'salesScore', order: 'desc' });
  assert.ok(SORTS.some((s) => s.label === 'Best Selling') && SORTS.some((s) => s.label === 'Name: A–Z'));
});

test('car: my car and a picked car replace each other', () => {
  const bmw = pickModel(pickMake(EMPTY_FILTERS, 'BMW'), 'X5');
  assert.deepEqual([bmw.vehicleMake, bmw.vehicleModel], ['BMW', 'X5']);
  assert.equal(pickMake(bmw, 'Toyota').vehicleModel, '');
  assert.equal(pickMake(bmw, 'BMW').vehicleMake, '');
  assert.equal(pickModel(bmw, 'X5').vehicleModel, '');
  const mine = toggleMyCar(bmw);
  assert.deepEqual([mine.fitsMyCar, mine.vehicleMake, mine.vehicleModel], [true, '', '']);
  assert.equal(pickMake(mine, 'BMW').fitsMyCar, false);
});

test('car: what is asked of the server', () => {
  const garage = { make: 'Toyota', model: 'Hilux' };
  const page = { vehicleMake: 'Kia', vehicleModel: 'Seltos' };
  assert.deepEqual(vehicleQuery({ ...EMPTY_FILTERS, fitsMyCar: true }, garage, page), { vehicleMake: 'Toyota', vehicleModel: 'Hilux' });
  assert.deepEqual(vehicleQuery({ ...EMPTY_FILTERS, fitsMyCar: true }, null, page), page);
  assert.deepEqual(vehicleQuery(pickMake(EMPTY_FILTERS, 'BMW'), garage), { vehicleMake: 'BMW', vehicleModel: undefined });
  assert.deepEqual(vehicleQuery(EMPTY_FILTERS, garage), { vehicleMake: undefined, vehicleModel: undefined });
});

const CATS = [
  { id: 'ext', label: 'Exterior', parentId: null, count: 9 },
  { id: 'bump', label: 'Bumpers', parentId: 'ext', count: 4 },
  { id: 'lid', label: 'Lids', parentId: 'ext', count: 5 },
  { id: 'aud', label: 'Audio', parentId: null, count: 2 },
];
const [, bump, lid] = CATS;

test('categories: a sub-department narrows, and the department returns after the last one', () => {
  let sel = toggleHub([], 'ext', CATS);
  assert.deepEqual(sel, ['ext']);
  sel = toggleChild(sel, bump, CATS);
  assert.deepEqual(sel, ['bump']);
  assert.ok(hubIsOn(sel, 'ext', CATS));
  sel = toggleChild(sel, lid, CATS);
  assert.deepEqual(sel, ['bump', 'lid']);
  sel = toggleChild(toggleChild(sel, bump, CATS), lid, CATS);
  assert.deepEqual(sel, ['ext']);
});

test('categories: tapping a department that is on clears it and its sub-departments only', () => {
  assert.deepEqual(toggleHub(['bump', 'lid', 'aud'], 'ext', CATS), ['aud']);
  assert.deepEqual(toggleHub(['aud'], 'ext', CATS), ['aud', 'ext']);
});

test('the badge counts every kind of filter once, not the sort', () => {
  assert.equal(activeFilterCount({ ...EMPTY_FILTERS, sort: 'price' }), 0);
  assert.equal(activeFilterCount({ ...pickModel(pickMake(EMPTY_FILTERS, 'BMW'), 'X5'), categories: ['a', 'b'], inStock: true, minPrice: 1, maxPrice: 2 }), 5);
});

test('the filter button never says 0 when the server sent no total', () => {
  assert.equal(showResultsLabel(undefined), 'Show results');
  assert.equal(showResultsLabel(null), 'Show results');
  assert.equal(showResultsLabel(0), 'Show 0 results');
  assert.equal(showResultsLabel(1), 'Show 1 result');
  assert.equal(showResultsLabel(185), 'Show 185 results');
});
