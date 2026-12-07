import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { PRODUCTS_QUERY_HEADER, requestsPagePastEnd } from '@/lib/productsListGate';

/**
 * Status gate for /products: a page past the last one answers a REAL 404.
 *
 * This layout exists only because it renders ABOVE `loading.tsx`. The page below
 * also calls notFound(), but by then the skeleton's Suspense boundary has committed
 * HTTP 200. See lib/productsListGate.ts for the whole mechanism.
 *
 * ⚠ Do not wrap `children` in anything that suspends, and do not add a loading.tsx
 * to an ancestor segment: either one puts a boundary above this await and the
 * status goes back to 200 (src/app/soft404.test.ts).
 *
 * Page 1 — and any request the middleware forwarded nothing for — returns at once,
 * so the listing skeleton streams exactly as it did before.
 */
export default async function ProductsListLayout({ children }: { children: React.ReactNode }) {
  const forwarded = (await headers()).get(PRODUCTS_QUERY_HEADER);
  if (await requestsPagePastEnd(forwarded)) notFound();
  return children;
}
