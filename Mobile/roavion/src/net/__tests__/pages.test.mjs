import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinPages, nextPageParam } from '../pages.ts';

const id = (x) => x.id;

test('joins pages in order and drops repeats (shifted page boundaries)', () => {
  const out = joinPages([[{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }]], id);
  assert.deepEqual(out.map(id), ['a', 'b', 'c']);
});

test('empty and single pages', () => {
  assert.deepEqual(joinPages([], id), []);
  assert.deepEqual(joinPages([[]], id), []);
  assert.deepEqual(joinPages([[{ id: 'a' }]], id).map(id), ['a']);
});

test('next page follows the server hasNext, else a full page', () => {
  assert.equal(nextPageParam(1, true, 5, 30), 2);
  assert.equal(nextPageParam(3, false, 30, 30), undefined);
  assert.equal(nextPageParam(1, undefined, 30, 30), 2);
  assert.equal(nextPageParam(1, undefined, 12, 30), undefined);
});
