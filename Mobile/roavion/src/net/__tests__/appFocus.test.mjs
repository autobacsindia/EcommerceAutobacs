import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wireAppFocus } from '../appFocus.ts';

test('coming back to the app counts as focus; leaving does not; it can be unwired', () => {
  let onState; let removed = 0; let unwire; const seen = [];
  wireAppFocus(
    { setEventListener: (setup) => { unwire = setup((f) => seen.push(f)); } },
    { addEventListener: (_t, fn) => { onState = fn; return { remove: () => { removed += 1; } }; } },
  );
  onState('background'); onState('active'); onState('inactive');
  assert.deepEqual(seen, [false, true, false]);
  unwire();
  assert.equal(removed, 1);
});
