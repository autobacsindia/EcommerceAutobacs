import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barShares, dayLabel, monthLabel, parseAmount, parseDay, shiftMonth, thisMonth, todayIst } from '../src/lib/expenses.ts';

const NOW = new Date('2026-11-30T20:00:00Z'); // already 1 Dec 2026 in India

test('today and this month are India dates', () => {
  assert.equal(todayIst(NOW), '2026-12-01');
  assert.equal(thisMonth(NOW), '2026-12');
});

test('month maths crosses years', () => {
  assert.equal(shiftMonth('2026-01', -1), '2025-12');
  assert.equal(shiftMonth('2026-12', 1), '2027-01');
  assert.equal(shiftMonth('2026-11', -11), '2025-12');
  assert.equal(monthLabel('2026-11'), 'Nov 2026');
  assert.equal(monthLabel('2026-11', true), 'Nov');
  assert.equal(dayLabel('2026-11-03'), '3 Nov 2026');
});

test('typed dates: Indian order or ISO; impossible and future days refused', () => {
  assert.equal(parseDay('3/11/2026', NOW), '2026-11-03');
  assert.equal(parseDay('03-11-2026', NOW), '2026-11-03');
  assert.equal(parseDay('2026-11-03', NOW), '2026-11-03');
  assert.equal(parseDay('1.12.2026', NOW), '2026-12-01');
  assert.equal(parseDay('2/12/2026', NOW), null); // tomorrow
  assert.equal(parseDay('30/02/2026', NOW), null);
  assert.equal(parseDay('11/2026', NOW), null);
  assert.equal(parseDay('1/1/1999', NOW), null);
});

test('amounts are read as digits, capped at ₹1 crore', () => {
  assert.deepEqual(parseAmount('1,500'), { ok: true, paise: 150000 });
  assert.deepEqual(parseAmount('₹ 0.29'), { ok: true, paise: 29 });
  assert.deepEqual(parseAmount('12.5'), { ok: true, paise: 1250 });
  assert.equal(parseAmount('').ok, false);
  assert.equal(parseAmount('0').ok, false);
  assert.equal(parseAmount('-5').ok, false);
  assert.equal(parseAmount('1.234').ok, false);
  assert.deepEqual(parseAmount('10000000'), { ok: true, paise: 1_000_000_000 });
  assert.equal(parseAmount('10000000.01').ok, false);
});

test('bar shares', () => {
  assert.deepEqual(barShares([0, 50, 100]), [0, 0.5, 1]);
  assert.deepEqual(barShares([0, 0]), [0, 0]);
});
