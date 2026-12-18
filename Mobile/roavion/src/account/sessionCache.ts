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

/**
 * Who is signed in, when the "who am I?" call failed (2026-12-18 fix).
 *
 * Only the server saying "not signed in" (401/403) signs the customer out. No
 * signal, a timeout or a server error says nothing about the session, so a
 * customer who still holds a session keeps their last-known profile instead
 * of being shown as signed out for the whole launch.
 */
export type MeOutcome = 'signed-out' | 'unknown';

export function meFailureOutcome(err: { status?: number } | null | undefined): MeOutcome {
  const status = err?.status;
  return status === 401 || status === 403 ? 'signed-out' : 'unknown';
}

/** The last-known profile, or null if it is missing, corrupt or from another shape. */
export function parseCachedCustomer(raw: string | null | undefined): { id: string; name: string; email: string; phone?: string; role: 'customer' | 'staff' | 'admin' } | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(raw);
    if (!c || typeof c.id !== 'string' || !c.id || typeof c.email !== 'string') return null;
    const role = c.role === 'staff' || c.role === 'admin' ? c.role : 'customer';
    return { id: c.id, name: typeof c.name === 'string' ? c.name : '', email: c.email, ...(typeof c.phone === 'string' ? { phone: c.phone } : {}), role };
  } catch {
    return null;
  }
}
