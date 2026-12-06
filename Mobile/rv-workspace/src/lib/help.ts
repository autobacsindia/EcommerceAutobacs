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
  /** Team chat lives in the RV Chats app. */
  | { kind: 'chat' }
  /** Only on RV web (no app screen). */
  | { kind: 'web' };

export type HelpRoute =
  | '/payments' | '/quotations' | '/quotations/new' | '/work-queue' | '/approvals' | '/training' | '/tasks' | '/suppliers' | '/orders'
  | '/refunds' | '/past-members' | '/password' | '/lessons' | '/leads' | '/handover' | '/extra-charges';

type Rule = { route: HelpRoute; show: (a: Access, o: { companyLogin: boolean }) => boolean };

const RULES: Record<string, Rule> = {
  '/team/payments': { route: '/payments', show: (a) => a.payments },
  '/team/sales/quotations': { route: '/quotations', show: (a) => a.quotations },
  '/team/sales/new': { route: '/quotations/new', show: (a) => a.newQuotation },
  '/team/procurement': { route: '/work-queue', show: (a) => a.workQueues.includes('procurement') },
  '/team/deliveries': { route: '/work-queue', show: (a) => a.workQueues.includes('deliveries') },
  '/team/decisions': { route: '/work-queue', show: (a) => a.workQueues.includes('decisions') },
  // The app has accounts' side of bank transfers (Waiting for approval); a seller follows theirs on RV web.
  '/team/bank-transfers': { route: '/approvals', show: (a) => a.approvals },
  '/team/training': { route: '/training', show: (a) => a.learning },
  '/team/lessons': { route: '/lessons', show: (a) => a.learning },
  '/team/tasks': { route: '/tasks', show: (a) => a.tasks },
  '/team/suppliers': { route: '/suppliers', show: (a) => a.suppliers },
  '/team/sales': { route: '/orders', show: (a) => a.orderLists.includes('mine') },
  '/team/orders': { route: '/orders', show: (a) => a.orderLists.includes('processing') },
  '/team/refunds': { route: '/refunds', show: (a) => a.refunds },
  '/team/past-members': { route: '/past-members', show: (a) => a.myTeam },
  '/team/password': { route: '/password', show: (_a, o) => !o.companyLogin },
  '/team/leads': { route: '/leads', show: (a) => a.websiteLeads },
  '/team/handover': { route: '/handover', show: (a) => a.handover },
  '/team/extra-charges': { route: '/extra-charges', show: (a) => a.extraCharges },
};

/** RV web pages the Help links to that have no app screen (they stay on RV web). */
export const HELP_WEB_ONLY = ['/team/sales/pay-first'];

/** Where a Help link goes for this person, or null when their menu does not have it. */
export function helpTarget(href: string, access: Access, o: { companyLogin: boolean }): HelpTarget | null {
  if (href === '/team/chat') return { kind: 'chat' };
  const rule = RULES[href];
  if (!rule) return HELP_WEB_ONLY.includes(href) ? { kind: 'web' } : null;
  return rule.show(access, o) ? { kind: 'screen', route: rule.route } : null;
}

/** Every RV web path the mapping knows (for the test that no Help link is left unmapped). */
export const knownHelpHrefs = (): string[] => ['/team/chat', ...Object.keys(RULES), ...HELP_WEB_ONLY];
