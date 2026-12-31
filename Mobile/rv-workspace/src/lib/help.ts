/**
 * Help (RV web: /team/help) on the phone: the same questions and answers
 * (lib/teamFaq.ts, copied from RV web), with each "go there" link turned into
 * the app screen that does it — shown only when this person's menu has it
 * (lib/roles.ts). A link whose page is not in the app is left out; the answer
 * still reads the same. Tested in tests/help.test.ts.
 */
import type { Access } from './roles';

export type HelpTarget =
  /** An app screen. */
  | { kind: 'screen'; route: HelpRoute }
  /** Team chat lives in the RV Chat app. */
  | { kind: 'chat' }
  /** Only on RV web (no app screen). */
  | { kind: 'web' };

export type HelpRoute =
  | '/payments' | '/quotations' | '/quotations/new' | '/work-queue' | '/approvals' | '/training' | '/tasks' | '/suppliers' | '/supplier-ratings' | '/orders'
  | '/refunds' | '/bank-transfers' | '/past-members' | '/password' | '/lessons' | '/leads' | '/handover' | '/extra-charges'
  | '/quotations/pay-first' | '/sales-inbox' | '/follow-ups' | '/whatsapp-chats' | '/calls' | '/sales-coupons' | '/returns' | '/google-reviews'
  | '/roav-points' | '/';

/** `route` may depend on the person: one RV web page can be two app screens. */
type Rule = { route: HelpRoute | ((a: Access) => HelpRoute); show: (a: Access, o: { companyLogin: boolean }) => boolean };

const RULES: Record<string, Rule> = {
  '/team/payments': { route: '/payments', show: (a) => a.payments },
  '/team/sales/quotations': { route: '/quotations', show: (a) => a.quotations },
  '/team/sales/new': { route: '/quotations/new', show: (a) => a.newQuotation },
  '/team/procurement': { route: '/work-queue', show: (a) => a.workQueues.includes('procurement') },
  '/team/deliveries': { route: '/work-queue', show: (a) => a.workQueues.includes('deliveries') },
  '/team/decisions': { route: '/work-queue', show: (a) => a.workQueues.includes('decisions') },
  // Accounts (and the admin) decide bank transfers under Approvals; a GTM seller follows their own on the Bank transfers list.
  '/team/bank-transfers': { route: (a) => (a.approvals ? '/approvals' : '/bank-transfers'), show: (a) => a.approvals || a.bankTransfers },
  '/team/training': { route: '/training', show: (a) => a.learning },
  '/team/lessons': { route: '/lessons', show: (a) => a.learning },
  '/team/tasks': { route: '/tasks', show: (a) => a.tasks },
  '/team/suppliers': { route: '/suppliers', show: (a) => a.suppliers },
  '/team/supplier-ratings': { route: '/supplier-ratings', show: (a) => a.supplierRatings },
  '/team/sales': { route: '/orders', show: (a) => a.orderLists.includes('mine') },
  '/team/orders': { route: '/orders', show: (a) => a.orderLists.includes('processing') },
  '/team/refunds': { route: '/refunds', show: (a) => a.refunds },
  '/team/past-members': { route: '/past-members', show: (a) => a.myTeam },
  '/team/password': { route: '/password', show: (_a, o) => !o.companyLogin },
  '/team/leads': { route: '/leads', show: (a) => a.websiteLeads },
  '/team/handover': { route: '/handover', show: (a) => a.handover },
  '/team/extra-charges': { route: '/extra-charges', show: (a) => a.extraCharges },
  // The Sales playbook's links (lib/salesPlaybook.ts PANEL_STEPS).
  '/team/sales/pay-first': { route: '/quotations/pay-first', show: (a) => a.newQuotation },
  '/team/meta-leads': { route: '/leads', show: (a) => a.metaLeads },
  '/team/sales-inbox': { route: '/sales-inbox', show: (a) => a.salesInbox },
  '/team/follow-ups': { route: '/follow-ups', show: (a) => a.followUps },
  '/team/whatsapp-chats': { route: '/whatsapp-chats', show: (a) => a.whatsappChats },
  '/team/calls': { route: '/calls', show: (a) => a.calls },
  '/team/sales/coupons': { route: '/sales-coupons', show: (a) => a.salesCoupons },
  '/team/returns': { route: '/returns', show: (a) => a.returnQueues.length > 0 },
  '/team/google-reviews': { route: '/google-reviews', show: (a) => a.googleReviews },
  '/team/roav-points': { route: '/roav-points', show: (a) => a.roavPoints },
  '/team': { route: '/', show: () => true },
};

/** RV web pages the Help links to that have no app screen (they stay on RV web). */
export const HELP_WEB_ONLY: string[] = [];

/** Where a Help link goes for this person, or null when their menu does not have it. */
export function helpTarget(href: string, access: Access, o: { companyLogin: boolean }): HelpTarget | null {
  if (href === '/team/chat') return { kind: 'chat' };
  const rule = RULES[href];
  if (!rule) return HELP_WEB_ONLY.includes(href) ? { kind: 'web' } : null;
  if (!rule.show(access, o)) return null;
  return { kind: 'screen', route: typeof rule.route === 'function' ? rule.route(access) : rule.route };
}

/** Every RV web path the mapping knows (for the test that no Help link is left unmapped). */
export const knownHelpHrefs = (): string[] => ['/team/chat', ...Object.keys(RULES), ...HELP_WEB_ONLY];
