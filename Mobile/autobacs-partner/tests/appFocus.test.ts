/// <reference types="node" />
// Run: npm test. Refetch when the app returns to the foreground (src/net/appFocus.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wireAppFocus } from '../src/net/appFocus.ts';

// Regression (bug 6): focus refetch never fired on phones.
test('app foreground/background is reported to the focus manager, and unsubscribes', () => {
  let listener: ((s: string) => void) | null = null;
  let removed = false;
  const appState = { addEventListener: (_t: 'change', fn: (s: string) => void) => { listener = fn; return { remove: () => { removed = true; } }; } };
  const seen: (boolean | undefined)[] = [];
  let cleanup: (() => void) | null = null;
  wireAppFocus({ setEventListener: (setup) => { cleanup = setup((f) => seen.push(f)); } }, appState);
  listener!('background');
  listener!('active');
  assert.deepEqual(seen, [false, true]);
  cleanup!();
  assert.equal(removed, true);
});
