/**
 * The Approvals tab's routing (lib/approvals.ts): each kind the server lists is
 * decided on the screen that already decides it — never on a screen the person
 * cannot open — and kinds with no phone screen say "RV web".
 */
import { approvalTarget, countLabel, otherSections, waitedFor, type ApprovalSection } from '../src/lib/approvals';
import { accessFor } from '../src/lib/roles';
import type { Me, StaffProfile } from '../src/api/types';

const staff = (p: Partial<StaffProfile> & { team: StaffProfile['team'] }): Pick<Me, 'role' | 'staff'> => ({
  role: 'staff', staff: { teamLabel: p.team, isHead: false, canSell: false, ...p },
});
const section = (key: string, count: number | null = 1): ApprovalSection => ({ key, group: 'orders', label: key, hint: '', href: '', count, oldestAt: null });

/** What services/approvalsHubService.js gives the marketing head (approvalsHub.test.js on the server). */
const MARKETING_HEAD_KINDS = ['customer_decisions', 'google_reviews', 'order_claims', 'task_dates', 'leave'];

describe('approvalTarget', () => {
  const marketingHead = accessFor(staff({ team: 'marketing', isHead: true }));
  const accounts = accessFor(staff({ team: 'accounts' }));
  const admin = accessFor({ role: 'admin', staff: null });

  test('marketing head: decisions and Google reviews open their app screens; the rest is RV web', () => {
    expect(approvalTarget('customer_decisions', marketingHead)).toEqual({ kind: 'screen', href: { pathname: '/work-queue', params: { queue: 'decisions' } } });
    expect(approvalTarget('google_reviews', marketingHead)).toEqual({ kind: 'screen', href: '/google-reviews' });
    expect(approvalTarget('order_claims', marketingHead)).toEqual({ kind: 'screen', href: '/order-claims' });
    expect(approvalTarget('task_dates', marketingHead)).toEqual({ kind: 'screen', href: { pathname: '/tasks', params: { view: 'approvals' } } });
    expect(approvalTarget('leave', marketingHead)).toEqual({ kind: 'web' });
    // Accounts' money kinds never become a tab for someone without those lists.
    expect(approvalTarget('payments', marketingHead)).toEqual({ kind: 'web' });
    expect(otherSections(MARKETING_HEAD_KINDS.map((k) => section(k)), marketingHead).map((s) => s.key)).toEqual(MARKETING_HEAD_KINDS);
  });

  test('accounts: the four money queues are the screen’s own tabs; the others link out', () => {
    expect(approvalTarget('payments', accounts)).toEqual({ kind: 'tab', tab: 'payments' });
    expect(approvalTarget('bank_transfers', accounts)).toEqual({ kind: 'tab', tab: 'transfers' });
    expect(approvalTarget('supplier_credit', accounts)).toEqual({ kind: 'tab', tab: 'credit' });
    expect(approvalTarget('supplier_changes', accounts)).toEqual({ kind: 'tab', tab: 'changes' });
    expect(approvalTarget('extra_charges', accounts)).toEqual({ kind: 'screen', href: '/extra-charges' });
    expect(approvalTarget('sales_type', accounts)).toEqual({ kind: 'screen', href: { pathname: '/pay-later', params: { view: 'check' } } });
    expect(approvalTarget('ship_before_payment', accounts)).toEqual({ kind: 'screen', href: { pathname: '/pay-later', params: { view: 'b2b_unpaid' } } });
    expect(approvalTarget('return_refunds', accounts)).toEqual({ kind: 'screen', href: '/refunds' });
    expect(approvalTarget('out_of_stock_refunds', accounts)).toEqual({ kind: 'screen', href: { pathname: '/work-queue', params: { queue: 'refunds' } } });
    expect(approvalTarget('price_corrections', accounts)).toEqual({ kind: 'screen', href: '/price-corrections' });
    const kinds = ['payments', 'bank_transfers', 'extra_charges', 'price_corrections'].map((k) => section(k));
    expect(otherSections(kinds, accounts).map((s) => s.key)).toEqual(['extra_charges', 'price_corrections']);
  });

  test('never links to a screen the person cannot open', () => {
    const member = accessFor(staff({ team: 'operations' }));
    expect(approvalTarget('google_reviews', member)).toEqual({ kind: 'web' });
    expect(approvalTarget('customer_decisions', member)).toEqual({ kind: 'web' });
    expect(approvalTarget('return_checks', member)).toEqual({ kind: 'screen', href: '/returns' });
  });

  test('admin-only and unknown kinds go to RV web', () => {
    expect(approvalTarget('reels', admin)).toEqual({ kind: 'screen', href: '/reels' });
    for (const k of ['affiliates', 'attendance_punches', 'something_new']) expect(approvalTarget(k, admin)).toEqual({ kind: 'web' });
  });
});

test('countLabel and waitedFor', () => {
  expect(countLabel({ count: null })).toBeNull();
  expect(countLabel({ count: 0 })).toBe('0');
  expect(countLabel({ count: 999, capped: true })).toBe('999+');
  const now = Date.parse('2026-12-19T12:00:00Z');
  expect(waitedFor(null, now)).toBeNull();
  expect(waitedFor('not a date', now)).toBeNull();
  expect(waitedFor('2026-12-19T11:59:30Z', now)).toBe('a minute');
  expect(waitedFor('2026-12-19T11:30:00Z', now)).toBe('30 minutes');
  expect(waitedFor('2026-12-19T11:00:00Z', now)).toBe('1 hour');
  expect(waitedFor('2026-12-18T12:00:00Z', now)).toBe('1 day');
  expect(waitedFor('2026-12-16T11:00:00Z', now)).toBe('3 days');
  // A clock a little ahead of the server's never shows a negative wait.
  expect(waitedFor('2026-12-19T12:05:00Z', now)).toBe('a minute');
});
