/**
 * When the signed-in customer changes, everything cached for the previous one
 * must go. Query keys like ['orders'], ['order', id], ['inbox'] are not keyed by
 * customer, and stay "fresh" for up to a minute — so without this, a second
 * person signing in on the same phone could see the first person's orders.
 *
 * Pure (no React), so `npm test` checks it.
 *
 * `undefined` = still finding out who is signed in (app launch). Learning the
 * first answer is not a change; anything after that is.
 */
export function shouldClearCustomerCache(prev: string | null | undefined, next: string | null | undefined): boolean {
  if (prev === undefined || next === undefined) return false;
  return prev !== next;
}
