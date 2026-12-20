/**
 * The signed-in customer's wishlist — the same one the website's /wishlist page
 * shows (server: routes/wishlist.js). Every route is keyed on the signed-in user.
 */
import { api, ApiError } from './client';
import { DEFAULT_WISHLIST, readWishlist, readWishlists } from '../product/savedRules';

type RawList = { _id?: unknown; items?: { product?: unknown }[] };

export async function fetchWishlist(signal?: AbortSignal): Promise<{ listId: string | null; ids: string[] }> {
  return readWishlists(await api.get<{ wishlists?: RawList[] }>('/wishlist', signal));
}

/**
 * The list id to add to, creating the website's default list when there is none.
 * Two phones creating it at once: the second gets 409 and uses the first one's.
 */
export async function ensureWishlist(): Promise<string> {
  try {
    const res = await api.post<{ wishlist?: RawList }>('/wishlist', { ...DEFAULT_WISHLIST, privacy: 'private' });
    const id = readWishlist(res.wishlist).listId;
    if (id) return id;
  } catch (err) {
    if ((err as ApiError)?.status !== 409) throw err;
  }
  const again = await fetchWishlist();
  if (!again.listId) throw new ApiError('Could not open your saved items. Please try again.', 500);
  return again.listId;
}

export async function addToWishlist(listId: string, productId: string): Promise<void> {
  await api.post(`/wishlist/${encodeURIComponent(listId)}/items`, { productId });
}

export async function removeFromWishlist(listId: string, productId: string): Promise<void> {
  await api.del(`/wishlist/${encodeURIComponent(listId)}/items/${encodeURIComponent(productId)}`);
}
