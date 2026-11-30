// "Fits your car" badge rules. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carName, carVehicleIds, fitLabel, fitStatus } from '../fitment.ts';

const CATALOG = [
  { id: 'hilux', make: 'Toyota', model: 'Hilux' },
  { id: 'fortuner', make: 'Toyota', model: 'Fortuner' },
  { id: 'jimny', make: 'Suzuki', model: 'Jimny' },
  { id: 'swift', make: 'Maruti Suzuki', model: 'Swift' },
];

const hilux = { make: 'Toyota', model: 'Hilux' };
const toyota = { make: 'Toyota' };

test('saved car + model resolves to that one catalogue vehicle, whatever the spelling case', () => {
  assert.deepEqual([...carVehicleIds({ make: ' toyota ', model: 'HILUX' }, CATALOG)], ['hilux']);
});

test('a make-only car resolves to every model of that make', () => {
  assert.deepEqual([...carVehicleIds(toyota, CATALOG)].sort(), ['fortuner', 'hilux']);
});

test('make is matched whole: "Suzuki" is not "Maruti Suzuki"', () => {
  assert.deepEqual([...carVehicleIds({ make: 'Suzuki' }, CATALOG)], ['jimny']);
});

test('no car, an empty catalogue, or a car the catalogue no longer has → null (no badge)', () => {
  assert.equal(carVehicleIds(null, CATALOG), null);
  assert.equal(carVehicleIds({ make: '  ' }, CATALOG), null);
  assert.equal(carVehicleIds(hilux, []), null);
  assert.equal(carVehicleIds(hilux, undefined), null);
  assert.equal(carVehicleIds({ make: 'Ferrari', model: 'Roma' }, CATALOG), null);
  assert.equal(carVehicleIds({ make: 'Toyota', model: 'Camry' }, CATALOG), null);
});

test('product lists the car → fits', () => {
  assert.equal(fitStatus(['jimny', 'hilux'], new Set(['hilux'])), 'fits');
});

test('product lists other cars only → not-listed', () => {
  assert.equal(fitStatus(['jimny', 'swift'], new Set(['hilux'])), 'not-listed');
});

test('product lists no cars → unknown, never "universal"', () => {
  assert.equal(fitStatus([], new Set(['hilux'])), 'unknown');
  assert.equal(fitLabel('unknown', hilux), null);
});

test('no car to compare → null', () => {
  assert.equal(fitStatus(['hilux'], null), null);
  assert.equal(fitLabel(null, hilux), null);
  assert.equal(fitLabel('fits', null), null);
});

test('labels', () => {
  assert.equal(fitLabel('fits', hilux), 'Fits your Toyota Hilux');
  // Short, so it is not cut off on a narrow card.
  assert.equal(fitLabel('not-listed', hilux), 'Not listed for your car');
  // A make-only car is never told the part fits "your" car — only its make.
  assert.equal(fitLabel('fits', toyota), 'Fits Toyota models');
  assert.equal(fitLabel('not-listed', toyota), 'Not listed for your car');
});

test('carName', () => {
  assert.equal(carName(hilux), 'Toyota Hilux');
  assert.equal(carName(toyota), 'Toyota');
});
