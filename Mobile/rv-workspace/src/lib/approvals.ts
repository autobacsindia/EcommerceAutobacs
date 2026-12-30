/**
 * The Approvals tab (RV web /team/approvals, components/approvals/ApprovalsHub.tsx):
 * GET /approvals/summary answers with the kinds of approval THIS person may decide
 * (services/approvalsHubService.js — the server's own rule per kind, never wider),
 * each with a count and when the oldest arrived.
 *
 * This file only decides WHERE on the phone each kind is decided:
 *   tab     one of the Approvals screen's own lists (accounts' money queues)
 *   screen  the app screen that already decides it, through the same endpoint
 *   web     no phone screen yet: the person is told to use RV web
 * A screen is offered only if lib/roles.ts lets this person open it, so a link
 * never lands on a screen the router would refuse. Pure — tested.
 */
import type { Href } from 'expo-router';
import type { Access } from './roles';

/** One kind, as GET /approvals/summary sends it. `count: null` = not counted (the list works it out) or the count failed. */
export type ApprovalSection = {
  key: string;
  group: string;
  label: string;
  hint: string;
  href: string;
  count: number | null;
  capped?: boolean;
  oldestAt: string | null;
  failed?: boolean;
};
export type ApprovalSummary = { sections: ApprovalSection[]; total: number };

export type ApprovalTab = 'payments' | 'transfers' | 'credit' | 'changes';
export type ApprovalTarget =
  | { kind: 'tab'; tab: ApprovalTab }
  | { kind: 'screen'; href: Href }
  | { kind: 'web' };

type Who = Pick<Access, 'approvals' | 'workQueues' | 'googleReviews' | 'orderClaims' | 'extraCharges' | 'payLater' | 'refunds' | 'returnQueues' | 'quotations' | 'paymentsDesk' | 'tasks'> & Partial<Pick<Access, 'adminDesk'>>;

/** The Approvals screen's own lists (accounts and the admin: lib/roles.ts `approvals`). */
const TABS: Record<string, ApprovalTab> = {
  payments: 'payments',
  bank_transfers: 'transfers',
  supplier_credit: 'credit',
  supplier_changes: 'changes',
};

const WEB: ApprovalTarget = { kind: 'web' };

export function approvalTarget(key: string, access: Who): ApprovalTarget {
  const tab = TABS[key];
  if (tab) return access.approvals ? { kind: 'tab', tab } : WEB;
  const screen = (ok: boolean, href: Href): ApprovalTarget => (ok ? { kind: 'screen', href } : WEB);
  switch (key) {
    case 'customer_decisions':
      return screen(access.workQueues.includes('decisions'), { pathname: '/work-queue', params: { queue: 'decisions' } });
    case 'out_of_stock_refunds':
      return screen(access.workQueues.includes('refunds'), { pathname: '/work-queue', params: { queue: 'refunds' } });
    case 'google_reviews':
      return screen(access.googleReviews, '/google-reviews');
    case 'order_claims':
      return screen(access.orderClaims, '/order-claims');
    case 'extra_charges':
      return screen(access.extraCharges, '/extra-charges');
    case 'ship_before_payment':
      return screen(access.payLater, { pathname: '/pay-later', params: { view: 'b2b_unpaid' } });
    case 'sales_type':
      return screen(access.payLater, { pathname: '/pay-later', params: { view: 'check' } });
    case 'return_refunds':
      return screen(access.refunds, '/refunds');
    case 'return_checks':
      return screen(access.returnQueues.includes('review'), '/returns');
    // The admin's To pay list holds every bank refund waiting; each row opens the refund to record its UTR.
    case 'return_payouts':
      return screen(access.refunds && access.paymentsDesk, '/payments');
    case 'task_dates':
      return screen(access.tasks, { pathname: '/tasks', params: { view: 'approvals' } });
    case 'discounts':
      return screen(access.quotations, '/quotations');
    case 'price_corrections':
      return screen(access.approvals, '/price-corrections');
    case 'reels':
      return screen(!!access.adminDesk, '/reels');
    // Leave, attendance, affiliates: no screen here decides them (decidedElsewhere says where).
    default:
      return WEB;
  }
}

/** Where a kind with no screen in this app is decided. Leave has its own app; the rest is RV web. */
export const decidedElsewhere = (key: string): string => (key === 'leave'
  ? 'Decide this in the RV Team app, or on RV web under Approvals.'
  : 'Decide this on RV web, under Approvals.');

/** The kinds shown as rows above the lists: everything that is not one of the screen's own tabs. */
export function otherSections(sections: ApprovalSection[], access: Who): ApprovalSection[] {
  return sections.filter((s) => approvalTarget(s.key, access).kind !== 'tab');
}

/** "3", "999+", or null when not counted. */
export function countLabel(s: Pick<ApprovalSection, 'count' | 'capped'>): string | null {
  if (s.count === null || s.count === undefined) return null;
  return `${s.count}${s.capped ? '+' : ''}`;
}

/** How long the oldest item has waited: "2 hours", "3 days" (RV web's waitedFor). */
export function waitedFor(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  const mins = Math.max(0, Math.floor((now - t) / 60000));
  if (mins < 60) return mins <= 1 ? 'a minute' : `${mins} minutes`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? '1 hour' : `${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day' : `${days} days`;
}
