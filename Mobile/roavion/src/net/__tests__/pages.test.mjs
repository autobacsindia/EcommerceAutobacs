import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InfiniteQueryObserver, QueryClient } from '@tanstack/query-core';
import { blockingError, joinPages, nextPageParam } from '../pages.ts';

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

test('a failed "load more" or refresh keeps the list; only an empty screen shows the error', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let online = true;
  const observer = new InfiniteQueryObserver(client, {
    queryKey: ['listing'],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      if (!online) throw new Error('offline');
      return { page: pageParam };
    },
    getNextPageParam: (last) => last.page + 1,
  });
  const stop = observer.subscribe(() => {});
  await observer.refetch();
  online = false;
  await observer.fetchNextPage();
  let q = observer.getCurrentResult();
  assert.ok(q.error); // what the screens used to test
  assert.equal(q.data.pages.length, 1);
  assert.equal(blockingError(q), null);
  await observer.refetch();
  assert.equal(blockingError(observer.getCurrentResult()), null);
  stop();
  client.clear();

  const cold = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const first = new InfiniteQueryObserver(cold, {
    queryKey: ['listing'], initialPageParam: 1, queryFn: async () => { throw new Error('offline'); }, getNextPageParam: () => undefined,
  });
  await first.refetch();
  q = first.getCurrentResult();
  assert.equal(blockingError(q)?.message, 'offline');
  cold.clear();
});
