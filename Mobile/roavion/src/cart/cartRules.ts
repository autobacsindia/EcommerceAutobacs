/**
 * What the server tells us about a cart besides its lines. Pure, unit-tested.
 *
 * GET /cart takes out a product that is no longer sold and says so in
 * `recentChanges` for five minutes. The app threw that away, so an item simply
 * vanished. Any read may be the one that removed it (launch, a background
 * refresh), so the notes are kept until the customer has seen them.
 */
export interface CartNote {
  /** The same removal has the same key on every read. */
  key: string;
  text: string;
}

interface RawChange { type?: string; productId?: unknown; productName?: string; message?: string; createdAt?: string }

/** The removals in a cart answer, newest last. Other change types need no words from us. */
export function cartNotes(changes: unknown): CartNote[] {
  if (!Array.isArray(changes)) return [];
  return (changes as RawChange[])
    .filter((c) => c?.type === 'REMOVED_OUT_OF_STOCK')
    .map((c) => ({
      key: `${String(c.productId ?? '')}|${c.createdAt ?? ''}`,
      text: c.productName
        ? `${c.productName} is no longer available, so it was taken out of your cart.`
        : 'An item is no longer available, so it was taken out of your cart.',
    }));
}

/** Add what a new answer says to what is still unread, leaving out what was dismissed. */
export function mergeNotes(shown: CartNote[], incoming: CartNote[], dismissed: ReadonlySet<string>): CartNote[] {
  const known = new Set(shown.map((n) => n.key));
  const fresh = incoming.filter((n) => !known.has(n.key) && !dismissed.has(n.key));
  return fresh.length ? [...shown, ...fresh] : shown;
}

/**
 * The unit price to show, and the price it was added at when that has moved.
 * The line keeps the old price until its quantity changes, while the subtotal is
 * priced from today's catalogue; the server says both in `priceChange`.
 */
export function linePrice(price: number | undefined, change: unknown): { price: number; was: number | null } {
  const c = change as { from?: unknown; to?: unknown } | null | undefined;
  if (c && typeof c.to === 'number' && typeof c.from === 'number' && c.to !== c.from) return { price: c.to, was: c.from };
  return { price: price ?? 0, was: null };
}
