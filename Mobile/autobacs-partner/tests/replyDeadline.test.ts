import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPLY_HOURS, deadlineLabel, replyByMs, replyByText, timeLeft } from '../src/lib/replyDeadline.ts';

const now = Date.parse('2026-11-29T10:00:00Z');
const sentAgo = (h: number) => new Date(now - h * 3600_000).toISOString();
const waiting = (h: number) => ({ state: 'waiting' as const, createdAt: sentAgo(h) });

test('due 24 hours after the enquiry was sent; a server time wins', () => {
  assert.equal(REPLY_HOURS, 24);
  assert.equal(replyByMs({ createdAt: '2026-11-29T10:00:00Z' }), Date.parse('2026-11-30T10:00:00Z'));
  assert.equal(replyByMs({ createdAt: '2026-11-29T10:00:00Z', replyBy: '2026-11-29T18:00:00Z' }), Date.parse('2026-11-29T18:00:00Z'));
  assert.equal(replyByMs({ createdAt: '2026-11-29T10:00:00Z', replyBy: 'garbage' }), Date.parse('2026-11-30T10:00:00Z'));
  assert.equal(replyByMs({ createdAt: 'garbage' }), null);
});

test('countdown wording and colours', () => {
  assert.deepEqual(deadlineLabel(waiting(4), now), { text: 'Reply within 20 h', tone: 'ok' });
  assert.deepEqual(deadlineLabel(waiting(20.5), now), { text: 'Reply within 3 h 30 min', tone: 'soon' });
  assert.deepEqual(deadlineLabel(waiting(23.75), now), { text: 'Reply within 15 min', tone: 'soon' });
  assert.deepEqual(deadlineLabel(waiting(20), now), { text: 'Reply within 4 h', tone: 'soon' }); // boundary is amber
  assert.deepEqual(deadlineLabel(waiting(24), now), { text: 'Overdue — please reply now', tone: 'late' }); // exactly due
  assert.equal(deadlineLabel(waiting(60), now)?.tone, 'late');
  // A phone clock behind the enquiry time still gives a sane countdown.
  assert.deepEqual(deadlineLabel(waiting(-1), now), { text: 'Reply within 1 d 1 h', tone: 'ok' });
});

test('no chip once answered or closed, or when the date is unreadable', () => {
  assert.equal(deadlineLabel({ state: 'replied', createdAt: sentAgo(60) }, now), null);
  assert.equal(deadlineLabel({ state: 'closed', createdAt: sentAgo(60) }, now), null);
  assert.equal(deadlineLabel({ state: 'waiting', createdAt: '' }, now), null);
});

test('small helpers', () => {
  assert.equal(timeLeft(30_000), 'less than a minute');
  assert.equal(timeLeft(59 * 60_000), '59 min');
  assert.equal(timeLeft(50 * 3600_000), '2 d 2 h');
  assert.match(replyByText({ createdAt: '2026-11-29T10:00:00Z' }), /30 Nov/); // 3:30 pm IST next day
  assert.equal(replyByText({ createdAt: 'x' }), '');
});
