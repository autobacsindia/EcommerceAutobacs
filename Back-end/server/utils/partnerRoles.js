/**
 * What an Autobacs Partner account may do (owner, 2026-12-19). One account can
 * hold both roles; procurement switches each one on or off.
 *
 *   warehouse — keeps its own spare-parts stock in the app: products, labels,
 *               scanning, godowns, stock moves, enquiries and payments from us.
 *   buyer     — buys in bulk from Carkart (our wholesale brand) at trade prices.
 *
 * Accounts made before roles existed have no `roles` field and were all
 * warehouse partners, so a missing value means warehouse on, buyer off.
 */
export const PARTNER_ROLES = Object.freeze(['warehouse', 'buyer']);

export function rolesOf(account) {
  const r = account?.roles || {};
  return { warehouse: r.warehouse !== false, buyer: r.buyer === true };
}

export const hasPartnerRole = (account, role) => rolesOf(account)[role] === true;
