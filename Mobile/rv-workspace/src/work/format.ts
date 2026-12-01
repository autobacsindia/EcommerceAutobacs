/** Display-only formatting for work sections. Prints the server's figures; never works one out. */
import type { PaymentRequest } from '../api/work';
import { rupees } from '../lib/format';

/** A foreign bill not yet paid has no rupee figure yet: show the bill as the server sent it. */
export function paymentAmount(r: Pick<PaymentRequest, 'amount' | 'rupeesPending' | 'currency' | 'foreignAmount'>): string {
  if (r.rupeesPending && r.currency && r.foreignAmount != null) return `${r.currency} ${r.foreignAmount.toLocaleString('en-IN')}`;
  return rupees(r.amount);
}
