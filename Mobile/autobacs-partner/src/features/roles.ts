/**
 * What this Partner account may do (server: utils/partnerRoles.js). Procurement
 * switches each role on or off; the server refuses the other role's routes with
 * 403 SUPPLIER_ROLE, so hiding a tab here is for tidiness, not safety.
 *
 *   warehouse — their own stock: products, labels, scanning, enquiries, payments
 *   buyer     — bulk buying from Carkart (our wholesale brand)
 *
 * An older server sends no `roles`: every account then was a warehouse partner.
 */
import type { SupplierAccount } from '../api/types';

export type PartnerRoles = { warehouse: boolean; buyer: boolean };

export function rolesOf(account: Pick<SupplierAccount, 'roles'> | null | undefined): PartnerRoles {
  const r = account?.roles;
  return { warehouse: r?.warehouse !== false, buyer: r?.buyer === true };
}
