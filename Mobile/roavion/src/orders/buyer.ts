/**
 * Who a business order was billed to: the snapshot stored on the order, never the
 * account's current details. Absent on personal and older orders. Pure.
 */
export interface Buyer { legalName: string; gstin: string; address: string[] }

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

export const isBusinessBuyer = (raw: unknown): boolean => (raw as { type?: unknown } | null | undefined)?.type === 'enterprise';

export function toBuyer(raw: unknown): Buyer | null {
  if (!isBusinessBuyer(raw)) return null;
  const b = raw as { legalName?: unknown; gstin?: unknown; billingAddress?: Record<string, unknown> | null };
  const a = b.billingAddress ?? {};
  const address = str(a.addressLine1)
    ? [str(a.addressLine1), str(a.addressLine2), [str(a.city), str(a.state)].filter(Boolean).join(', '), str(a.postalCode)].filter(Boolean)
    : [];
  return { legalName: str(b.legalName), gstin: str(b.gstin), address };
}
