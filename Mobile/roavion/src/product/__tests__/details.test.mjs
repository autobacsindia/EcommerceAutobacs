/** Product page rules matched to the website. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_QTY, formatFitYears, stepQty, titledItem, yearsFor } from '../details.ts';

test('quantity stays between 1 and 99', () => {
  assert.equal(stepQty(1, -1), 1);
  assert.equal(stepQty(1, 1), 2);
  assert.equal(stepQty(MAX_QTY, 1), 99);
});

test('model years read as on the website, and unknown years show nothing', () => {
  assert.equal(formatFitYears({ yearFrom: 2016, yearTo: 2023 }), '2016–2023');
  assert.equal(formatFitYears({ yearFrom: 2020, yearTo: null }), '2020 onwards');
  assert.equal(formatFitYears({ yearFrom: 2020, yearTo: 2020 }), '2020');
  assert.equal(formatFitYears({ yearFrom: null }), '');
  const rows = [{ vehicle: { _id: 'a' }, yearFrom: 2016, yearTo: 2023 }, { vehicle: 'b', yearFrom: 2020 }, { vehicle: null, yearFrom: 1999 }];
  assert.equal(yearsFor('a', rows), '2016–2023');
  assert.equal(yearsFor('b', rows), '2020 onwards');
  for (const [id, r] of [['c', rows], ['', rows], ['a', null], ['a', undefined]]) assert.equal(yearsFor(id, r), '');
});

test('a "why choose" line splits into its title and text', () => {
  assert.deepEqual(titledItem('Tough – steel - welded'), { title: 'Tough', text: 'steel - welded' });
  assert.deepEqual(titledItem('Light: only 12 kg'), { title: 'Light', text: 'only 12 kg' });
  assert.deepEqual(titledItem('Fits in an hour'), { title: '', text: 'Fits in an hour' });
});
