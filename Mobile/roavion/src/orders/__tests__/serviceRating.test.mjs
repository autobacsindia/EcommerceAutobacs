/** Rate our service card: parsing and what is sent. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ratingBody, ratingEditNote, ratingWanted, toRatingState, RATING_COMMENT_MAX } from '../serviceRating.ts';

test('state from the server', () => {
  assert.deepEqual(toRatingState({ success: true, rateable: false, rating: null }), { rateable: false, rating: null });
  const s = toRatingState({ rateable: true, rating: { stars: 4, comment: 'Quick', createdAt: '2026-12-01', editableUntil: '2026-12-08', locked: false } });
  assert.equal(s.rateable, true);
  assert.deepEqual(s.rating, { stars: 4, comment: 'Quick', updatedAt: '2026-12-01', editableUntil: '2026-12-08', locked: false });
  assert.equal(toRatingState({ rateable: true, rating: { stars: 9 } }).rating, null);
  assert.deepEqual(toRatingState(null), { rateable: false, rating: null });
});

test('only delivered orders are asked', () => {
  assert.equal(ratingWanted('delivered'), true);
  assert.equal(ratingWanted('shipped'), false);
});

test('edit note', () => {
  assert.equal(ratingEditNote({ locked: true, editableUntil: '' }), 'Your rating is saved. Thank you!');
  assert.match(ratingEditNote({ locked: false, editableUntil: '2026-11-18T00:00:00Z' }), /^You can change it until 1[78] Nov\.$/);
  assert.equal(ratingEditNote({ locked: false, editableUntil: 'garbage' }), 'You can still change it.');
});

test('body: 1–5 whole stars, trimmed and capped comment', () => {
  assert.deepEqual(ratingBody(5, '  great  '), { stars: 5, comment: 'great' });
  assert.equal(ratingBody(0, ''), null);
  assert.equal(ratingBody(6, ''), null);
  assert.equal(ratingBody(2.5, ''), null);
  assert.equal(ratingBody(3, 'x'.repeat(900)).comment.length, RATING_COMMENT_MAX);
});
