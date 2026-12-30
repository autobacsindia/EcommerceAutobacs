/**
 * "What is waiting" on Home: the queues GET /notifications/summary says are this
 * person's (RV web's bell), each opening the screen that clears it. The counts and
 * the choice of queues are the server's. Pure, tested.
 */
import type { Href } from 'expo-router';
import type { WaitingItem } from '../api/notify';
import type { Me } from '../api/types';
import { panelScreen } from './panelLinks';
import type { Access } from './roles';

export type WaitingRow = { key: string; label: string; count: number; /** null: only on RV web for this person. */ href: Href | null };

/** Where a queue needs more than its page: the right tab, or another screen here. */
function special(key: string, access: Access): Href | null {
  switch (key) {
    case 'payments_to_approve': return access.approvals ? '/approvals' : null;
    case 'bank_transfers_to_verify': return access.approvals ? { pathname: '/approvals', params: { tab: 'transfers' } } : null;
    case 'pay_later_overdue': return access.payLater ? { pathname: '/pay-later', params: { view: 'due' } } : null;
    case 'extra_charge_refunds_due': return access.extraCharges ? '/extra-charges' : null;
    case 'returns_refund': case 'returns_payout': return access.refunds ? { pathname: '/refunds', params: { tab: 'returns' } } : null;
    case 'refunds_to_send': return access.refunds ? '/refunds' : null;
    default: return null;
  }
}

/**
 * Queues with something in them. Left out: what Home already shows above (`shown`), and
 * the quiet ones, which RV web does not count either.
 */
export function waitingRows(items: WaitingItem[], access: Access, me: Pick<Me, 'role' | 'staff'>, shown: readonly string[] = []): WaitingRow[] {
  return items
    .filter((i) => i.count > 0 && !i.quiet && !shown.includes(i.key))
    .map((i) => ({ key: i.key, label: i.label, count: i.count, href: special(i.key, access) ?? panelScreen(i.href, access, me) }));
}
