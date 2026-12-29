import { test } from 'node:test';
import assert from 'node:assert/strict';
import { finishTo, goBack } from '../leave.ts';

const nav = (canGoBack) => {
  const calls = [];
  return { calls, canGoBack: () => canGoBack, back: () => calls.push('back'), replace: (h) => calls.push(`replace ${h}`), dismissTo: (h) => calls.push(`dismissTo ${h}`) };
};

test('back works from a screen opened by a notification (nothing behind it)', () => {
  const a = nav(true); goBack(a); assert.deepEqual(a.calls, ['back']);
  const b = nav(false); goBack(b); assert.deepEqual(b.calls, ['replace /']);
});
test('after signing in, return to the page already open, not a second copy of it', () => {
  const a = nav(true); finishTo(a, '/product/x'); assert.deepEqual(a.calls, ['dismissTo /product/x']);
  const b = nav(false); finishTo(b, undefined); assert.deepEqual(b.calls, ['replace /']);
});
