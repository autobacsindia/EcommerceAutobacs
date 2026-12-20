/**
 * Saved items (the product heart) — pure rules, shared by the phone list and the
 * account's wishlist (server: routes/wishlist.js, the same list the website's
 * /wishlist page shows).
 *
 * The website keeps one wishlist per customer in practice: it uses the FIRST of
 * GET /wishlist and creates "My Wishlist" when there is none. The app does the
 * same, so a heart tapped on the phone shows on the website and back.
 */

export const SAVED_LIMIT = 200;
/** What the website names the list it creates on the first heart. */
export const DEFAULT_WISHLIST = { name: 'My Wishlist', description: 'My default wishlist' } as const;

const OBJECT_ID = /^[a-f0-9]{24}$/i;
export const isProductId = (v: unknown): v is string => typeof v === 'string' && OBJECT_ID.test(v);

/** Add (newest first, capped) or remove one id. */
export function toggleId(ids: string[], id: string, limit = SAVED_LIMIT): { next: string[]; saved: boolean } {
  if (ids.includes(id)) return { next: ids.filter((x) => x !== id), saved: false };
  return { next: [id, ...ids].slice(0, limit), saved: true };
}

type RawItem = { product?: unknown };
type RawList = { _id?: unknown; items?: RawItem[] };

/**
 * GET /wishlist → the list the app uses and its product ids, newest first.
 * The server appends new items, so its order is reversed. A product deleted from
 * the shop comes back unpopulated (null) and is skipped.
 */
export function readWishlists(res: { wishlists?: RawList[] } | null | undefined): { listId: string | null; ids: string[] } {
  const first = Array.isArray(res?.wishlists) ? res.wishlists[0] : undefined;
  return readWishlist(first);
}

/** One wishlist document (also what add/remove answer with) → id + ids. */
export function readWishlist(list: RawList | null | undefined): { listId: string | null; ids: string[] } {
  if (!list || typeof list._id !== 'string') return { listId: null, ids: [] };
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of [...(list.items ?? [])].reverse()) {
    const p = item?.product;
    const id = typeof p === 'string' ? p : p && typeof p === 'object' ? (p as { _id?: unknown })._id : null;
    if (isProductId(id) && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return { listId: list._id, ids };
}

/**
 * Which of the phone's hearts still need adding to the account, in the order to
 * send them: oldest first, so the account ends up newest-first like the phone.
 */
export function idsToMerge(local: string[], server: string[]): string[] {
  const have = new Set(server);
  return local.filter((id) => isProductId(id) && !have.has(id)).reverse();
}

export type AddOutcome = 'added' | 'gone' | 'retry';

/**
 * What one "add to wishlist" answer means for the phone's copy.
 *  - added: it is in the account now (also "already in wishlist")
 *  - gone:  the shop no longer sells it, or the id is not a product — drop it
 *  - retry: offline, signed out, rate-limited, server trouble — keep it on the phone
 */
export function addOutcome(err: { status?: number; message?: string } | null | undefined): AddOutcome {
  if (!err) return 'added';
  const status = err.status ?? 0;
  const msg = String(err.message ?? '');
  if (status === 400 && /already/i.test(msg)) return 'added';
  if (status === 400) return 'gone';
  if (status === 404 && /product/i.test(msg)) return 'gone';
  return 'retry';
}

/** The phone list after a merge: only what could not be moved yet. */
export function leftAfterMerge(local: string[], outcomes: Record<string, AddOutcome>): string[] {
  return local.filter((id) => isProductId(id) && (outcomes[id] ?? 'retry') === 'retry');
}

/** The account list after a merge: what it had plus what was added, newest first. */
export function accountAfterMerge(server: string[], sentOldestFirst: string[], outcomes: Record<string, AddOutcome>): string[] {
  const added = sentOldestFirst.filter((id) => outcomes[id] === 'added').reverse();
  const out = [...added, ...server.filter((id) => !added.includes(id))];
  return out.slice(0, Math.max(SAVED_LIMIT, server.length));
}
