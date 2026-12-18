/// <reference types="node" />
// Run: npm test. Cache writes after a server-confirmed save (src/features/listingCache.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/query-core';
import type { Listing } from '../src/api/types.ts';
import { afterStockMove, listingKey, storeListing } from '../src/features/listingCache.ts';

const l = (over: Partial<Listing> = {}) => ({ id: 'a', title: 'Brake pads', rev: 2, ...over }) as Listing;

// Regression (bug 1): a plain (non-paged) page under ['listings', …] crashed every save.
test('storeListing skips non-paged data under the listings key instead of throwing', () => {
  const qc = new QueryClient();
  qc.setQueryData(['listings', 'label-search', 'pad'], { items: [l({ rev: 1 })], nextCursor: null });
  qc.setQueryData(['listings', 'all', '', ''], { pages: [{ items: [l({ rev: 1 }), l({ id: 'b' })], nextCursor: null }], pageParams: [null] });
  assert.doesNotThrow(() => storeListing(qc, l({ rev: 3 })));
  const paged = qc.getQueryData<{ pages: { items: Listing[] }[] }>(['listings', 'all', '', ''])!;
  assert.equal(paged.pages[0].items[0].rev, 3, 'paged lists get the server copy');
  assert.equal(paged.pages[0].items[1].id, 'b');
  assert.equal(qc.getQueryData<Listing>(listingKey('a'))!.rev, 3);
});

// Regression (bug 5): the scan lookup kept showing the quantity from before the save.
test('a stock move marks scan lookups stale', () => {
  const qc = new QueryClient();
  qc.setQueryData(['scan', '8901234567890'], { matches: [] });
  afterStockMove(qc);
  assert.equal(qc.getQueryState(['scan', '8901234567890'])!.isInvalidated, true);
});
