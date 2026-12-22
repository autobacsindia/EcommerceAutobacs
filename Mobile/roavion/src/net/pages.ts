/**
 * Joining "load more" pages (2026-12-18).
 *
 * Page-number paging can hand back the same item on two pages when the list
 * shifts between requests (a new order lands, a product is re-priced). Joined
 * blindly, that renders the item twice with a duplicate list key. Keep the
 * first copy of every id, in page order.
 */
export function joinPages<T>(pages: readonly (readonly T[])[], idOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const page of pages) {
    for (const item of page) {
      const id = idOf(item);
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(item);
    }
  }
  return out;
}

/** Next page number, or undefined when the server says there is no more. */
export function nextPageParam(page: number, hasNext: boolean | undefined, got: number, pageSize: number): number | undefined {
  // `hasNext` is the server's word; without it, a short page means the end.
  if (hasNext === false) return undefined;
  if (hasNext === true) return page + 1;
  return got >= pageSize ? page + 1 : undefined;
}

/**
 * The error that should replace the screen: only when there is nothing to show.
 *
 * React Query sets `error` while KEEPING `data` when a refresh or a "load more"
 * fails. Testing `error` alone threw away the products or orders already on screen
 * because page 3 did not load.
 */
export function blockingError(q: { error: unknown; data: unknown }): unknown {
  return q.error && q.data === undefined ? q.error : null;
}
