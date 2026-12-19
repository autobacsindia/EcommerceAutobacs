/** Product reviews: mapping the server's answer and the write-a-review form. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  toReview, toSummary, distributionBars, reviewDate, reviewFormProblem, reviewBody, mergeReviewPages, plainText,
  REVIEW_COMMENT_MAX, REVIEW_TITLE_MAX, isOwnReview, reviewSortParams, REVIEW_SORTS, formFromReview,
} from '../rules.ts';

test('a review maps with safe fallbacks', () => {
  const r = toReview({
    id: 'r1', user: { id: 'u1', name: 'Asha' }, rating: 4, helpfulCount: 3, title: 'Fits <b>well</b>', comment: 'Good &amp; solid',
    images: [{ url: 'https://cdn.example/a.jpg' }, { url: 'http://insecure/b.jpg' }, null, 'https://cdn.example/c.jpg'],
    isVerifiedPurchase: true, createdAt: '2026-03-12T10:00:00.000Z',
  });
  assert.deepEqual(r, {
    id: 'r1', author: 'Asha', rating: 4, title: 'Fits well', comment: 'Good & solid',
    images: ['https://cdn.example/a.jpg', 'https://cdn.example/c.jpg'], verified: true, createdAt: '2026-03-12T10:00:00.000Z',
    userId: 'u1', helpful: 3,
  });
});

test('a review with no id is dropped; missing fields never crash', () => {
  assert.equal(toReview(null), null);
  assert.equal(toReview({ rating: 5 }), null);
  const r = toReview({ _id: 'x' });
  assert.equal(r.author, 'Customer');
  assert.equal(r.rating, 0);
  assert.deepEqual(r.images, []);
  assert.equal(r.verified, false);
});

test('rating is clamped to 0-5 whole stars', () => {
  assert.equal(toReview({ id: 'a', rating: 9 }).rating, 5);
  assert.equal(toReview({ id: 'a', rating: -2 }).rating, 0);
  assert.equal(toReview({ id: 'a', rating: '5' }).rating, 0);
});

test('summary and its bars', () => {
  const s = toSummary({ averageRating: 4.3, totalReviews: 10, ratingDistribution: { 5: 6, 4: 2, 3: 1, 2: 0, 1: 1 } });
  assert.deepEqual(s, { average: 4.3, total: 10, counts: [6, 2, 1, 0, 1] });
  const bars = distributionBars(s);
  assert.deepEqual(bars.map((b) => b.stars), [5, 4, 3, 2, 1]);
  assert.equal(bars[0].fraction, 0.6);
  assert.equal(bars[3].fraction, 0);
});

test('an empty or missing summary has no bars to fill and never divides by zero', () => {
  const s = toSummary(undefined);
  assert.deepEqual(s, { average: 0, total: 0, counts: [0, 0, 0, 0, 0] });
  assert.ok(distributionBars(s).every((b) => b.fraction === 0));
});

test('review date reads in India time, and a bad date is blank', () => {
  assert.equal(reviewDate('2026-03-12T20:00:00.000Z'), '13 Mar 2026');
  assert.equal(reviewDate(''), '');
  assert.equal(reviewDate('nonsense'), '');
});

test('the form needs a star and at least 10 characters', () => {
  assert.match(reviewFormProblem({ rating: 0, title: '', comment: 'A fine product indeed' }), /star/);
  assert.match(reviewFormProblem({ rating: 6, title: '', comment: 'A fine product indeed' }), /star/);
  assert.match(reviewFormProblem({ rating: 4, title: '', comment: '  short   ' }), /at least 10/);
  assert.equal(reviewFormProblem({ rating: 4, title: '', comment: '1234567890' }), '');
});

test('the form enforces the server limits on length', () => {
  assert.match(reviewFormProblem({ rating: 5, title: 'x'.repeat(REVIEW_TITLE_MAX + 1), comment: 'A fine product indeed' }), /title/);
  assert.equal(reviewFormProblem({ rating: 5, title: 'x'.repeat(REVIEW_TITLE_MAX), comment: 'A fine product indeed' }), '');
  assert.match(reviewFormProblem({ rating: 5, title: '', comment: 'x'.repeat(REVIEW_COMMENT_MAX + 1) }), /up to 1000/);
  assert.equal(reviewFormProblem({ rating: 5, title: '', comment: 'x'.repeat(REVIEW_COMMENT_MAX) }), '');
});

test('the request body trims, and leaves an empty title out', () => {
  assert.deepEqual(reviewBody({ rating: 5, title: '  ', comment: '  Great fit on my car  ' }), { rating: 5, comment: 'Great fit on my car' });
  assert.deepEqual(reviewBody({ rating: 3, title: ' Okay ', comment: 'It does the job.' }), { rating: 3, comment: 'It does the job.', title: 'Okay' });
});

test('pages join without repeating a review', () => {
  const a = toReview({ id: 'a' }); const b = toReview({ id: 'b' }); const c = toReview({ id: 'c' });
  assert.deepEqual(mergeReviewPages([[a, b], [b, c], []]).map((r) => r.id), ['a', 'b', 'c']);
  assert.deepEqual(mergeReviewPages([]), []);
});

test('plain text strips tags and decodes entities', () => {
  assert.equal(plainText('<p>It&#39;s &lt;great&gt;</p>'), "It's <great>");
  assert.equal(plainText(null), '');
});

test('only the author of an account-linked review may edit it', () => {
  const mine = toReview({ id: 'r', user: { id: 'u1', name: 'A' } });
  const imported = toReview({ id: 'r2', user: { id: null, name: 'Guest' } });
  assert.equal(isOwnReview(mine, 'u1'), true);
  assert.equal(isOwnReview(mine, 'u2'), false);
  assert.equal(isOwnReview(mine, null), false);
  assert.equal(isOwnReview(imported, 'u1'), false);
  assert.equal(toReview({ id: 'x', helpfulCount: -2 }).helpful, 0);
});

test('review sorts map to the server params it accepts', () => {
  const allowed = new Set(['createdAt', 'rating', 'helpfulCount']);
  for (const s of REVIEW_SORTS) assert.ok(allowed.has(reviewSortParams(s.key).sortBy));
  assert.deepEqual(reviewSortParams('helpful'), { sortBy: 'helpfulCount', order: 'desc' });
  assert.deepEqual(reviewSortParams('lowest'), { sortBy: 'rating', order: 'asc' });
  assert.deepEqual(reviewSortParams('nonsense'), { sortBy: 'createdAt', order: 'desc' });
});

test('the edit form starts from the review', () => {
  assert.deepEqual(formFromReview({ rating: 4, title: 'Good', comment: 'Fits my Hilux well' }), { rating: 4, title: 'Good', comment: 'Fits my Hilux well' });
});
