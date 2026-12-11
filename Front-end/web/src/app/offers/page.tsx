import OffersClient from './OffersClient';
import { getServerApiBase } from '@/lib/server-api';
import { normalizeProductsResponse, parsePageParam, type ProductsData } from '@/lib/productQuery';
import { OFFERS_PAGE_SIZE } from '@/lib/offersPage';

/**
 * /offers — the first page of deals comes with the HTML.
 *
 * It used to be fetched in the browser after all JavaScript had loaded: on a slow
 * phone the grid stayed a skeleton for 7–11 s (measured 11 Dec 2026), against ~2 s
 * for /products, which already renders server-side. Same pattern and cache as
 * /products: the backend response sits in Next's Data Cache for at most 300 s,
 * tagged 'product:list' so any product write (price, M.R.P., offer flag) purges it
 * on demand through the backend revalidator. Prices here are display only; the cart
 * and checkout recompute every amount on the server.
 *
 * A failed fetch is swallowed: the client grid fetches by itself and shows its own
 * error state, exactly as before this change.
 */
async function getOffersPage(page: number): Promise<ProductsData | undefined> {
  try {
    const res = await fetch(`${getServerApiBase()}/products/offers?page=${page}&limit=${OFFERS_PAGE_SIZE}`, {
      next: { revalidate: 300, tags: ['product:list'] },
    });
    if (!res.ok) return undefined;
    return normalizeProductsResponse(await res.json());
  } catch (error) {
    console.error('[offers/page] server fetch failed:', error);
    return undefined;
  }
}

export default async function OffersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = (await searchParams).page;
  const page = parsePageParam(Array.isArray(raw) ? raw[raw.length - 1] : raw);
  const initialData = await getOffersPage(page);
  return <OffersClient initialData={initialData} initialPage={page} />;
}
