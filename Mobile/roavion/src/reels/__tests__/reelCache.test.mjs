/**
 * Reels — optimistic like/save updates to the cached feed and saved lists.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { patchReelInPages, withLike, withSaved } from '../reelCache.ts';

const reel = (id, o = {}) => ({ id, likeCount: 5, viewerLiked: false, viewerSaved: false, ...o });
const data = () => ({
  pages: [{ reels: [reel('a'), reel('b')], nextCursor: 'x' }, { reels: [reel('c')], nextCursor: null }],
  pageParams: [null, 'x'],
});

test('patches only the matching reel; other pages keep their identity', () => {
  const before = data();
  const after = patchReelInPages(before, 'c', (r) => withSaved(r, true));
  assert.equal(after.pages[1].reels[0].viewerSaved, true);
  assert.equal(after.pages[0], before.pages[0]);
  assert.deepEqual(after.pageParams, before.pageParams);
});

test('a reel not in the cache leaves the data untouched; no cache stays no cache', () => {
  const before = data();
  assert.equal(patchReelInPages(before, 'zzz', (r) => withSaved(r, true)), before);
  assert.equal(patchReelInPages(undefined, 'a', (r) => r), undefined);
});

test('save / unsave is idempotent', () => {
  const r = reel('a');
  assert.equal(withSaved(r, false), r);
  const on = withSaved(r, true);
  assert.equal(on.viewerSaved, true);
  assert.equal(withSaved(on, true), on);
  assert.equal(withSaved(on, false).viewerSaved, false);
});

test('saving does not touch likes, and liking does not touch saves', () => {
  const r = withSaved(reel('a', { viewerLiked: true, likeCount: 9 }), true);
  assert.equal(r.viewerLiked, true);
  assert.equal(r.likeCount, 9);
  assert.equal(withLike(r, false).viewerSaved, true);
});

test('like count: ±1, never below zero, exact server count wins', () => {
  assert.equal(withLike(reel('a'), true).likeCount, 6);
  assert.equal(withLike(reel('a', { viewerLiked: true, likeCount: 0 }), false).likeCount, 0);
  assert.equal(withLike(reel('a'), true, 42).likeCount, 42);
  const same = reel('a', { viewerLiked: true });
  assert.equal(withLike(same, true), same);
});
