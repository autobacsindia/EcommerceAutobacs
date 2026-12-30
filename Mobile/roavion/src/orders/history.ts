/**
 * "Order timeline": the status changes the server recorded on the order, with the
 * reason and notes it sends the customer. Same wording as the website. Pure.
 */
import { orderStatusLabel } from './statusLabels';
import { parcelDate, stepTime } from './parcels';

export interface HistoryRow { key: string; label: string; when: string; reason: string; notes: string }

/** Website CANCELLATION_REASON_LABELS (customer wording wins where a code is shared). */
const REASONS: Record<string, string> = {
  payment_failed: 'Payment issues',
  out_of_stock: 'Out of stock',
  customer_request: 'Customer asked for it',
  duplicate_order: 'Duplicate order',
  fraud_suspected: 'Fraud suspected',
  payment_issue: 'Payment issues',
  quality_issue: 'Quality issue',
  changed_mind: 'Changed my mind',
  better_price: 'Found a better price elsewhere',
  ordered_by_mistake: 'Ordered by mistake',
  other: 'Other',
};

export function reasonLabel(code: string): string {
  if (!code) return '';
  if (REASONS[code]) return REASONS[code];
  const words = code.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** In the order the server sends them (oldest first). A row without a status is dropped. */
export function toHistory(raw: unknown): HistoryRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((r: Record<string, unknown> | null, i) => {
    const status = str(r?.status);
    if (!status) return [];
    const at = str(r?.timestamp);
    const day = parcelDate(at);
    return [{
      key: `${i}-${status}`,
      label: orderStatusLabel(status),
      when: day ? `${day}, ${stepTime(at).split(', ')[1]}` : '',
      reason: reasonLabel(str(r?.reason)),
      notes: str(r?.notes),
    }];
  });
}
