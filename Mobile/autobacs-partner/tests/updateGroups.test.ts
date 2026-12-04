/// <reference types="node" />
// Run: npm test. Updates tab sections (src/features/updateGroups.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupUpdates, newLabel } from '../src/features/updateGroups.ts';

const now = new Date(2026, 11, 4, 15, 0); // 4 Dec 2026, 3 pm local
const at = (y: number, m: number, d: number, h = 9) => ({ at: new Date(y, m, d, h).toISOString() });

test('Today / This week / Earlier by local day, server order kept', () => {
  const a = at(2026, 11, 4, 14);
  const b = at(2026, 11, 4, 0);
  const c = at(2026, 11, 3, 23);
  const d = at(2026, 10, 28, 10); // 6 days back = still this week
  const e = at(2026, 10, 27, 23); // 7 days back
  const g = groupUpdates([a, b, c, d, e], now);
  assert.deepEqual(g.map((x) => x.title), ['Today', 'This week', 'Earlier']);
  assert.deepEqual(g[0].data, [a, b]);
  assert.deepEqual(g[1].data, [c, d]);
  assert.deepEqual(g[2].data, [e]);
});

test('empty sections are left out; a bad date goes to Earlier', () => {
  assert.deepEqual(groupUpdates([], now), []);
  const g = groupUpdates([{ at: 'not a date' }], now);
  assert.deepEqual(g.map((x) => x.title), ['Earlier']);
});

test('new label', () => {
  assert.equal(newLabel(0), '');
  assert.equal(newLabel(3), '3 new');
  assert.equal(newLabel(150), '99+ new');
});
