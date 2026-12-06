/**
 * Order progress line — follows the server status only. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackerSteps, trackerProgress } from '../tracker.ts';

const states = (st) => trackerSteps(st)?.map((s) => s.state);

test('each live status lights the right steps', () => {
  assert.deepEqual(states('awaiting_payment'), ['current', 'upcoming', 'upcoming', 'upcoming']);
  assert.deepEqual(states('processing'), ['done', 'current', 'upcoming', 'upcoming']);
  assert.deepEqual(states('shipped'), ['done', 'done', 'current', 'upcoming']);
  assert.deepEqual(states('delivered'), ['done', 'done', 'done', 'done']);
});

test('cancelled, returned and unknown statuses show no line', () => {
  assert.equal(trackerSteps('cancelled'), null);
  assert.equal(trackerSteps('returned'), null);
  assert.equal(trackerSteps('something_new'), null);
  assert.equal(trackerSteps(''), null);
});

test('progress fills up to the current step', () => {
  assert.equal(trackerProgress(trackerSteps('awaiting_payment')), 0);
  assert.equal(trackerProgress(trackerSteps('processing')), 1 / 3);
  assert.equal(trackerProgress(trackerSteps('shipped')), 2 / 3);
  assert.equal(trackerProgress(trackerSteps('delivered')), 1);
  assert.equal(trackerProgress([]), 0);
});
