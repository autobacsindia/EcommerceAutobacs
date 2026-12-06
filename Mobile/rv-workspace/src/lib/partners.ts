/**
 * Supplier partners — the words and number formats RV web prints
 * (components/procurement/partners/api.ts). Formatting only: no price or margin
 * is ever worked out here; every figure is the server's. Pure, tested.
 */
import type {
  PartnerAccountStatus, PartnerAvailability, PartnerListingStatus, PartnerStockMove, PartnerStockState, PriceOverride,
} from '../api/partners';
import { rupees } from './format';

export const ACCOUNT_TABS: { value: PartnerAccountStatus; label: string }[] = [
  { value: 'approved', label: 'Active' }, { value: 'in_review', label: 'Waiting' }, { value: 'changes_requested', label: 'Asked to fix' },
  { value: 'suspended', label: 'Disabled' }, { value: 'rejected', label: 'Rejected' },
];
export const LISTING_TABS: { value: PartnerListingStatus; label: string }[] = [
  { value: 'submitted', label: 'Waiting' }, { value: 'changes_requested', label: 'Asked to fix' }, { value: 'live', label: 'Live' },
  { value: 'rejected', label: 'Rejected' }, { value: 'withdrawn', label: 'Withdrawn' },
];
export const ACCOUNT_STATUS_LABEL: Record<PartnerAccountStatus, string> = {
  in_review: 'Waiting for review', changes_requested: 'Asked to fix', approved: 'Approved', suspended: 'Paused', rejected: 'Rejected',
};
export const LISTING_STATUS_LABEL: Record<PartnerListingStatus | 'draft', string> = {
  submitted: 'Waiting for review', changes_requested: 'Asked to fix', live: 'Live', rejected: 'Rejected', withdrawn: 'Withdrawn', draft: 'Draft',
};
export const AVAILABILITY_LABEL: Record<PartnerAvailability, string> = { in: 'In stock', low: 'Low stock', out: 'Out of stock' };
export const STOCK_LABEL: Record<PartnerStockState, string> = { ok: 'In stock', low: 'Running low', out: 'Out of stock', untracked: 'Not counted' };

/** The server's paise, printed as rupees: 180000 → "₹1,800". */
export const paiseText = (p: number | null | undefined): string => (typeof p === 'number' && Number.isFinite(p) ? rupees(p / 100) : '—');
/** The server's basis points, printed as a percent: 3000 → "30%", 1250 → "12.5%". */
export const pctText = (bp: number | null | undefined): string =>
  (typeof bp === 'number' && Number.isFinite(bp) ? `${(bp / 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%` : '—');

const MOVE_LABEL: Record<string, string> = { received: 'Received', sold: 'Sold', returned: 'Returned', damaged: 'Damaged', count: 'Counted', opening: 'Opening stock', adjust: 'Corrected' };
export const moveLabel = (m: Pick<PartnerStockMove, 'reason' | 'delta' | 'variantName' | 'qtyAfter'>): string =>
  `${MOVE_LABEL[m.reason] ?? m.reason} ${m.delta > 0 ? '+' : ''}${m.delta}${m.variantName ? ` (${m.variantName})` : ''} → ${m.qtyAfter}`;

/**
 * What was typed as the new website price → whole rupees to SEND, or null when
 * it is not a whole number of rupees (the server's own rule: cleanPrice). This
 * only checks the shape; whether the price is allowed is the server's call.
 */
export function typedPrice(text: string): number | null {
  const n = Number(text.replace(/[₹,\s]/g, ''));
  return text.trim() !== '' && Number.isInteger(n) && n >= 1 ? n : null;
}

/** The server needs a reason of 5+ characters to sell below the floor (shared.priceDecision). */
export const OVERRIDE_REASON_MIN = 5;

/** The override fields RV web sends — only when staff ticked "allow it", never otherwise. */
export function overrideFields(allow: boolean, reason: string): PriceOverride {
  return allow ? { override: true, overrideReason: reason.trim() } : {};
}
