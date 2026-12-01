/**
 * Cart → festival effects bridge. CartContext announces an add; the lazily
 * loaded effects listen. A fire-and-forget DOM event, so the cart never waits
 * on, imports, or can be broken by animation code.
 */

export const CART_ADD_INTENT_EVENT = 'festival:cart-add-intent';
/** The server accepted the add (CartContext's success branch) — never fired on failure. */
export const CART_ADD_SUCCESS_EVENT = 'festival:cart-add-success';

function emit(name: string): void {
  try {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(name));
  } catch {
    /* decoration only — never let this throw into the cart */
  }
}

export function emitCartAddIntent(): void {
  emit(CART_ADD_INTENT_EVENT);
}

export function emitCartAddSuccess(): void {
  emit(CART_ADD_SUCCESS_EVENT);
}
