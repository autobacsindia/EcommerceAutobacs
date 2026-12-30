/**
 * Order progress line — follows the server status only. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromAbroadText, progressEstimate, progressHeadline, progressSteps, toProgress, trackerSteps, trackerProgress } from '../tracker.ts';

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

const raw = (done, current, over = {}) => ({
  current, onHold: false, parcels: { total: 0, shipped: 0, delivered: 0 }, estimate: null,
  steps: ['placed', 'preparing', 'packed', 'shipped', 'delivered'].map((key, i) => ({ key, done: i < done, at: i < done ? '2026-12-07T20:00:00Z' : null })),
  ...over,
});

test('server progress: its steps, with the India day each was done', () => {
  const steps = progressSteps(toProgress(raw(2, 'packed')));
  assert.deepEqual(steps.map((x) => x.state), ['done', 'done', 'current', 'upcoming', 'upcoming']);
  assert.equal(steps[0].note, '8 Dec'); // 20:00 UTC is already the 8th in India
  assert.equal(steps[2].note, 'Now');
  assert.equal(trackerProgress(steps), 0.5);
});

test('server progress: absent or unknown shapes fall back to the status bar', () => {
  for (const bad of [null, undefined, {}, raw(1, 'teleported'), { ...raw(1, 'packed'), steps: [] }, { ...raw(1, 'packed'), steps: [{ key: 'x' }, { key: 'y' }] }]) {
    assert.equal(toProgress(bad), null);
  }
});

test('server progress: headline and estimate', () => {
  assert.match(progressHeadline(toProgress(raw(5, 'delivered'))), /^Delivered/);
  assert.match(progressHeadline(toProgress(raw(1, 'preparing', { onHold: true }))), /quick word/);
  assert.match(progressHeadline(toProgress(raw(4, 'delivered', { parcels: { total: 2, shipped: 1 } }))), /^Part of your order/);
  assert.equal(progressEstimate(toProgress(raw(4, 'delivered', { estimate: { kind: 'courier', day: '2026-12-11' } }))), 'Expected by Fri 11 Dec');
  assert.match(progressEstimate(toProgress(raw(1, 'preparing', { estimate: { kind: 'window', from: '2026-12-01T05:00:00Z', minDays: 7, maxDays: 10 } }))), /^Expected delivery: Tue 8 Dec – Fri 11 Dec$/);
  assert.equal(progressEstimate(toProgress(raw(1, 'preparing', { estimate: { kind: 'courier', day: 'soon' } }))), '');
  assert.equal(progressEstimate(toProgress(raw(5, 'delivered', { estimate: { kind: 'courier', day: '2026-12-11' } }))), '');
  assert.match(fromAbroadText(toProgress(raw(1, 'preparing', { fromAbroad: 'customs' }))), /customs/);
});
