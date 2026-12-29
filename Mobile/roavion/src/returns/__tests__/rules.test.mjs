/** Return request: which lines can come back, the windows, and the form checks. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_FORM, deliveredAtForItem, returnableLines, returnedUnits, statusAllowsReturn, stepProblem, firstProblemStep,
  customerReasonClosed, estimateBody, returnBody, isAllowedVideoLink, fileProblem, returnStatusText, refundArrived, returnHeading, returnRefundNote, returnReasonLabel, returnStepsDone, VIDEO_MAX_BYTES, PHOTO_MAX_BYTES,
} from '../rules.ts';

const DAY = 86400000;
const NOW = Date.parse('2026-12-10T10:00:00Z');
const ago = (days) => new Date(NOW - days * DAY).toISOString();
const item = (id, quantity = 1, extra = {}) => ({ itemId: id, productId: `p-${id}`, name: `Item ${id}`, image: '', quantity, custom: false, ...extra });
const order = (over = {}) => ({ status: 'delivered', deliveredAt: ago(2), shipments: [], items: [item('a', 2), item('b')], ...over });
const OPTS = { mustReturnEverything: false, now: NOW };
const UP = (resourceType) => ({ publicId: 'returns/x/file', provider: 'r2', resourceType });

test('a plain delivered order: every line is returnable inside 7 days', () => {
  const lines = returnableLines(order(), [], NOW);
  assert.deepEqual(lines.map((l) => [l.itemId, l.quantity]), [['a', 2], ['b', 1]]);
});

test('boundaries: day 7 is in, just after day 7 is out, no delivery date is out', () => {
  assert.equal(returnableLines(order({ deliveredAt: ago(7) }), [], NOW).length, 2);
  assert.equal(returnableLines(order({ deliveredAt: ago(7.01) }), [], NOW).length, 0);
  assert.equal(returnableLines(order({ deliveredAt: null }), [], NOW).length, 0);
  assert.equal(returnableLines(order({ deliveredAt: 'not a date' }), [], NOW).length, 0);
});

test('an order that is not delivered offers nothing', () => {
  for (const status of ['processing', 'awaiting_payment', 'cancelled', 'shipped']) {
    assert.equal(statusAllowsReturn(order({ status })), false, status);
    assert.equal(returnableLines(order({ status }), [], NOW).length, 0, status);
  }
});

test('split order: each line runs from its own parcel; an undelivered line is not offered', () => {
  const split = order({
    status: 'shipped',
    deliveredAt: null,
    shipments: [
      { status: 'delivered', deliveredAt: ago(3), lines: [{ itemId: 'a', quantity: 2 }] },
      { status: 'shipped', deliveredAt: null, lines: [{ itemId: 'b', quantity: 1 }] },
    ],
  });
  assert.equal(statusAllowsReturn(split), true);
  assert.equal(deliveredAtForItem(split, 'b'), null);
  assert.deepEqual(returnableLines(split, [], NOW).map((l) => l.itemId), ['a']);
});

test('split order: a line in two delivered parcels uses the later one', () => {
  const split = order({
    shipments: [
      { status: 'delivered', deliveredAt: ago(9), lines: [{ itemId: 'a', quantity: 1 }] },
      { status: 'delivered', deliveredAt: ago(1), lines: [{ itemId: 'a', quantity: 1 }] },
    ],
  });
  assert.equal(deliveredAtForItem(split, 'a'), NOW - DAY);
});

test('service lines and lines with no id are never offered', () => {
  const o = order({ items: [item('a'), item('svc', 1, { custom: true }), item(null)] });
  assert.deepEqual(returnableLines(o, [], NOW).map((l) => l.itemId), ['a']);
});

test('units already in an open or refunded return are taken off; rejected and cancelled are not', () => {
  const reqs = [
    { status: 'pending', items: [{ orderItemId: 'a', productId: null, quantity: 1 }] },
    { status: 'rejected', items: [{ orderItemId: 'a', productId: null, quantity: 1 }] },
    { status: 'cancelled', items: [{ orderItemId: 'b', productId: null, quantity: 1 }] },
    { status: 'refunded', items: [{ orderItemId: null, productId: 'p-b', quantity: 1 }] },
  ];
  assert.equal(returnedUnits(reqs).get('a'), 1);
  assert.deepEqual(returnableLines(order(), reqs, NOW).map((l) => [l.itemId, l.quantity]), [['a', 1]]);
});

test('step 1: needs an item, never more than received, and everything on a full-refund-only order', () => {
  const lines = returnableLines(order(), [], NOW);
  assert.match(stepProblem(1, EMPTY_FORM, lines, OPTS), /at least one/);
  assert.match(stepProblem(1, { ...EMPTY_FORM, selected: { a: 3 } }, lines, OPTS), /more than you received/);
  assert.equal(stepProblem(1, { ...EMPTY_FORM, selected: { a: 1 } }, lines, OPTS), '');
  const all = { mustReturnEverything: true, now: NOW };
  assert.match(stepProblem(1, { ...EMPTY_FORM, selected: { a: 2 } }, lines, all), /refunded in full/);
  assert.equal(stepProblem(1, { ...EMPTY_FORM, selected: { a: 2, b: 1 } }, lines, all), '');
});

test('step 2: reason, description, and the unused promise for the customer\'s own reason', () => {
  const lines = returnableLines(order(), [], NOW);
  const base = { ...EMPTY_FORM, selected: { a: 1 } };
  assert.match(stepProblem(2, base, lines, OPTS), /Select a reason/);
  assert.match(stepProblem(2, { ...base, reason: 'wrong_item' }, lines, OPTS), /Describe/);
  assert.equal(stepProblem(2, { ...base, reason: 'wrong_item', description: 'Got the wrong part' }, lines, OPTS), '');
  assert.match(stepProblem(2, { ...base, reason: 'changed_mind', description: 'x' }, lines, OPTS), /unused/);
  assert.equal(stepProblem(2, { ...base, reason: 'changed_mind', description: 'x', unusedDeclared: true }, lines, OPTS), '');
  assert.match(stepProblem(2, { ...base, reason: 'wrong_item', description: 'x'.repeat(2001) }, lines, OPTS), /2000/);
});

test('step 2: own-reason is refused after 4 days, our-fault is still fine', () => {
  const lines = returnableLines(order({ deliveredAt: ago(5) }), [], NOW);
  const form = { ...EMPTY_FORM, selected: { a: 1 }, description: 'x', unusedDeclared: true };
  assert.equal(customerReasonClosed(form, lines, NOW), true);
  assert.match(stepProblem(2, { ...form, reason: 'ordered_wrong' }, lines, OPTS), /within 4 days/);
  assert.equal(stepProblem(2, { ...form, reason: 'transit_damage' }, lines, OPTS), '');
});

test('step 3: a photo and the unboxing video (upload or an allowed link) are required', () => {
  const lines = returnableLines(order(), [], NOW);
  const f = { ...EMPTY_FORM, selected: { a: 1 } };
  assert.match(stepProblem(3, f, lines, OPTS), /at least one photo/);
  const withPhoto = { ...f, photos: [UP('image')] };
  assert.match(stepProblem(3, withPhoto, lines, OPTS), /unboxing video is required/);
  assert.match(stepProblem(3, { ...withPhoto, videoLink: 'http://evil.example/v' }, lines, OPTS), /Google Drive or YouTube/);
  assert.equal(stepProblem(3, { ...withPhoto, videoLink: 'https://youtu.be/abc' }, lines, OPTS), '');
  assert.equal(stepProblem(3, { ...withPhoto, video: UP('video') }, lines, OPTS), '');
});

test('step 4 and the whole form', () => {
  const lines = returnableLines(order(), [], NOW);
  const ready = { ...EMPTY_FORM, selected: { a: 1 }, reason: 'wrong_item', description: 'Wrong part', photos: [UP('image')], video: UP('video') };
  assert.equal(firstProblemStep(ready, lines, OPTS), 4);
  assert.equal(firstProblemStep({ ...ready, policyAccepted: true }, lines, OPTS), 0);
  assert.equal(firstProblemStep({ ...ready, policyAccepted: true, reason: '' }, lines, OPTS), 2);
});

test('video links: https and a known host only', () => {
  for (const ok of ['https://drive.google.com/file/d/1', 'https://youtu.be/x', 'https://www.youtube.com/watch?v=1', ' https://photos.app.goo.gl/x ']) {
    assert.equal(isAllowedVideoLink(ok), true, ok);
  }
  for (const bad of ['http://youtu.be/x', 'https://youtu.be.evil.com/x', 'https://user:pw@youtu.be/x', 'youtu.be/x', '', 'javascript:alert(1)']) {
    assert.equal(isAllowedVideoLink(bad), false, bad);
  }
});

test('request bodies carry ids, quantities and file refs, and no money', () => {
  const form = {
    ...EMPTY_FORM, selected: { a: 2, b: 0 }, reason: 'changed_mind', description: '  Changed my mind  ', unusedDeclared: true,
    photos: [UP('image')], video: null, videoLink: ' https://youtu.be/abc ', policyAccepted: true,
  };
  assert.deepEqual(estimateBody('o1', form), { orderId: 'o1', items: [{ itemId: 'a', quantity: 2, reason: 'changed_mind' }] });
  assert.deepEqual(returnBody('o1', form), {
    orderId: 'o1',
    items: [{ itemId: 'a', quantity: 2, reason: 'changed_mind' }],
    problemDescription: 'Changed my mind',
    unusedDeclared: true,
    videoLink: 'https://youtu.be/abc',
    images: [UP('image')],
  });
  const uploaded = returnBody('o1', { ...form, reason: 'wrong_item', video: UP('video') });
  assert.deepEqual(uploaded.video, UP('video'));
  assert.equal('videoLink' in uploaded, false);
  assert.equal('unusedDeclared' in uploaded, false);
});

test('file size guard: over-size is refused, unknown size is left to the server', () => {
  assert.equal(fileProblem('video', VIDEO_MAX_BYTES), '');
  assert.match(fileProblem('video', VIDEO_MAX_BYTES + 1), /over 100 MB/);
  assert.equal(fileProblem('photo', PHOTO_MAX_BYTES), '');
  assert.match(fileProblem('photo', PHOTO_MAX_BYTES + 1), /too large/);
  assert.equal(fileProblem('video', null), '');
  assert.equal(fileProblem('photo', undefined), '');
});

test('status words', () => {
  assert.equal(returnStatusText('pending'), 'We are checking your photos');
  assert.equal(returnStatusText('refunded'), 'Refunded');
  assert.equal(returnStatusText('something_new'), 'In progress');
});

const ret = (status, refund, inspectionPassed = null) => ({ status, inspectionPassed, refund: { status: '', finalAmount: null, method: 'original_payment', ...refund } });

test('a return says "Refunded" only when the money has arrived', () => {
  const at = (s) => returnHeading(ret('refunded', { status: s }));
  assert.equal(at('completed'), 'Refunded');
  assert.equal(at(''), 'Refunded'); // older returns carry no refund status
  assert.equal(at('pending'), 'Refund being arranged');
  assert.equal(at('processing'), 'Refund on its way');
  assert.match(at('failed'), /^Refund delayed/);
  for (const s of ['pending', 'processing', 'failed']) assert.equal(refundArrived(ret('refunded', { status: s })), false, s);
  assert.equal(returnHeading(ret('received', { status: 'pending' })), returnStatusText('received'));
});

test('return progress: the last step is ticked only when the refund arrived', () => {
  const steps = (s, r = {}, i = null) => returnStepsDone(ret(s, r, i));
  assert.equal(steps('pending'), 1);
  assert.equal(steps('approved'), 2);
  assert.equal(steps('courier_booked'), 2);
  assert.equal(steps('received'), 3);
  assert.equal(steps('received', {}, false), 3);
  assert.equal(steps('received', {}, true), 4);
  assert.equal(steps('refunded', { status: 'failed' }), 4);
  assert.equal(steps('refunded', { status: 'completed' }), 5);
  assert.equal(steps('rejected'), 0);
  assert.equal(steps('cancelled'), 0);
});

test('refund note: bank transfer never says original payment method', () => {
  assert.match(returnRefundNote({ status: 'processing', finalAmount: 5, method: 'original_payment' }), /original payment method/);
  assert.match(returnRefundNote({ status: 'failed', finalAmount: 5, method: 'original_payment' }), /did not go through/);
  for (const status of ['processing', 'failed', 'completed']) assert.equal(returnRefundNote({ status, finalAmount: 5, method: 'offline' }), 'Paid by bank transfer.');
  assert.equal(returnRefundNote({ status: 'completed', finalAmount: 5, method: 'original_payment' }), '');
  assert.equal(returnReasonLabel('installer_damage'), 'Damaged by our installer');
  assert.equal(returnReasonLabel('new_code'), 'new code');
});
