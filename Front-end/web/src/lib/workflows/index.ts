/** Which guides a person sees. The one place that decides; pages call it on the server. */
import type { Audience, Viewer, Workflow } from './types';
import { ACCOUNTS_WORKFLOWS } from './accounts';
import { ADMIN_WORKFLOWS } from './admin';
import { DEVELOPER_WORKFLOWS } from './developer';
import { HR_WORKFLOWS } from './hr';
import { MARKETING_WORKFLOWS } from './marketing';
import { OPERATIONS_WORKFLOWS } from './operations';
import { PROCUREMENT_WORKFLOWS } from './procurement';
import { SALES_WORKFLOWS } from './sales';
import { SHARED_WORKFLOWS } from './shared';

export const ALL_WORKFLOWS: readonly Workflow[] = [
  // The team's own work first, then what everyone shares.
  ...SALES_WORKFLOWS,
  ...PROCUREMENT_WORKFLOWS,
  ...OPERATIONS_WORKFLOWS,
  ...ACCOUNTS_WORKFLOWS,
  ...HR_WORKFLOWS,
  ...MARKETING_WORKFLOWS,
  ...DEVELOPER_WORKFLOWS,
  ...ADMIN_WORKFLOWS,
  ...SHARED_WORKFLOWS,
];

function allows(a: Audience, v: Viewer): boolean {
  if (v.role === 'admin') return a.team === 'admin';
  if (a.team !== '*' && a.team !== v.team) return false;
  if (a.only === 'head') return v.isHead;
  if (a.only === 'seller') return v.canSell;
  return true;
}

export const workflowsFor = (viewer: Viewer): Workflow[] =>
  ALL_WORKFLOWS.filter((w) => w.for.some((a) => allows(a, viewer)));

/**
 * HR's guides for an admin standing in for HR. The calendar and handover pages
 * have their own admin address, because an admin cannot open the staff panel.
 */
const ADMIN_PAGE: Record<string, string> = { '/team/company-calendar': '/admin/company-calendar', '/hr/calendar': '/admin/company-calendar', '/team/handover': '/admin/handover' };
const adminHref = (href: string) => ADMIN_PAGE[href] ?? href;
export const HR_GUIDES_FOR_ADMIN: readonly Workflow[] = HR_WORKFLOWS.map((w) => ({
  ...w,
  page: adminHref(w.page),
  steps: w.steps.map((s) => (s.link ? { ...s, link: { ...s.link, href: adminHref(s.link.href) } } : s)),
}));

/** One guide, or null when it does not exist or is another role's. */
export const workflowFor = (viewer: Viewer, id: string): Workflow | null =>
  workflowsFor(viewer).find((w) => w.id === id) ?? null;
