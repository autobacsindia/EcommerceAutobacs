/**
 * How each team's menu is laid out: the order of the links and the small
 * headings between them, by what that team does every day (owner-approved
 * 2026-12-09). The admin menu is separate (app/admin/adminNav.ts) and is not
 * touched by this file.
 *
 * Ordering and grouping ONLY. `navFor` in TeamLayoutClient still decides who
 * may see what; this runs after it and can only move a link it was given:
 *   - a group lists more hrefs than any one person has (a member simply has
 *     fewer of them), and a group nobody has links for is dropped;
 *   - a link no group names is never lost — it lands in "Other", in the order
 *     `navFor` gave it. So a new page added to `navFor` shows up even if
 *     nobody remembers this file.
 */
import { MARKETING_BASE } from '@/lib/usePanel';

type Group = { title: string; hrefs: readonly string[] };

/** Same for every team: the less-used pages fold under "More". */
export const TEAM_MORE_HREFS = [
  '/team/lessons',
  '/team/training',
  '/team/handover',
  '/team/past-members',
  '/team/sales-ratings',
  '/team/members',
  '/team/help',
] as const;

/** Team pages that are rarely opened: under "More" too, ahead of the shared ones. */
const TEAM_EXTRA_MORE: Record<string, readonly string[]> = {
  // Sales made before the website: entered once, then only looked up.
  sales: ['/team/past-sales'],
  accounts: ['/team/past-sales'],
  // Courier rates change rarely.
  procurement: ['/team/delivery-fees'],
};

/**
 * The top of every menu, no heading. Hot soup is second: it is each person's
 * "what am I holding" list. `/hr` is only ever given to the HR team, whose whole
 * job is in that panel.
 */
const TOP: readonly string[] = ['/team', '/hr', '/team/hot-soup', '/team/tasks', '/team/delays', '/team/scorecard', '/team/chat', '/team/sprocket', '/team/workflows'];

/** The bottom of every menu, just above "More". Anything unplaced follows these. */
const OTHER_TITLE = 'Other';
const OTHER: readonly string[] = ['/team/problems', '/team/payments'];

const m = (page: string) => `${MARKETING_BASE}/${page}`;

/** Each team's own work, in the order the work flows. */
/** Team heads only: leave and task dates to decide (a member has no such link). */
const HEAD_ACTION = { title: 'Needs my action', hrefs: ['/team/approvals'] };

const TEAM_GROUPS: Record<string, readonly Group[]> = {
  // GTM: a lead comes in → quote → order → money and returns after the sale.
  sales: [
    HEAD_ACTION,
    // The playbook (how to talk to a lead) is every GTM member's, support included,
    // so it sits with the leads rather than under the sellers-only "Selling".
    { title: 'Leads', hrefs: ['/team/calendar', '/team/sales-inbox', '/team/follow-ups', '/team/sales-report', '/team/leads', '/team/meta-leads', '/team/whatsapp-chats', '/team/questions', '/team/calls', '/team/sales/qr-coupons', '/team/sales-playbook'] },
    { title: 'Selling', hrefs: ['/team/sales/new', '/team/sales/quotations', '/team/sales/coupons', '/team/sales/pay-first', '/team/sales', '/team/decisions', '/team/orders', '/team/orders/delivered'] },
    { title: 'After the sale', hrefs: ['/team/customer-calls', '/team/bank-transfers', '/team/extra-charges', '/team/pre-orders', '/team/installer-requests', '/team/returns', '/team/pay-later'] },
    { title: 'Rewards', hrefs: ['/team/roav-points', '/team/roav-points/calculator', '/team/order-claims', '/team/google-reviews'] },
  ],
  // Supplier enquiries carry their own hot-soup deadline, so they sit beside Orders.
  procurement: [
    HEAD_ACTION,
    { title: 'Orders', hrefs: ['/team/procurement', '/team/pre-orders', '/team/supplier-enquiries', '/team/deliveries', '/team/installer-requests', '/team/returns', '/team/orders/delivered'] },
    { title: 'Suppliers', hrefs: ['/team/suppliers', '/team/supplier-ratings', '/team/partners', '/team/couriers'] },
    { title: 'Tools', hrefs: ['/team/price-calculator', '/team/shipping-calculator'] },
  ],
  // "To do today" follows the hot-soup time limits: bank transfers and extra
  // charges have 4 office hours, the rest one office day (config/hotSoup.js).
  accounts: [
    { title: 'To do today', hrefs: ['/team/approvals', '/team/bank-transfers', '/team/extra-charges', '/team/refunds', '/team/gst-invoices', '/team/payments'] },
    { title: 'Orders', hrefs: ['/team/orders', '/team/returns', '/team/orders/delivered'] },
    { title: 'Money to follow', hrefs: ['/team/pre-orders', '/team/pay-later', '/team/extra-received', '/team/suppliers', '/team/couriers'] },
    { title: 'Records', hrefs: ['/team/customers', '/team/roav-points/all'] },
  ],
  // Returns need action; Delivered is a finished list.
  operations: [
    HEAD_ACTION,
    { title: 'Orders', hrefs: ['/team/deliveries', '/team/orders', '/team/pre-orders', '/team/installer-requests', '/team/returns', '/team/orders/delivered'] },
    { title: 'Couriers', hrefs: ['/team/couriers'] },
    { title: 'Website', hrefs: ['/team/installers'] },
  ],
  // "Needs my action" is the head's own work (a member has none of these links).
  marketing: [
    { title: 'Needs my action', hrefs: ['/team/approvals', '/team/decisions', '/team/returns', '/team/meta-leads', '/team/google-reviews', '/team/order-claims'] },
    { title: 'Check every day', hrefs: ['/team/calendar', m('orders'), m('customer-messages'), m('customer-behaviour'), m('site-errors'), m('leads'), m('consultation'), m('instagram-autodm')] },
    { title: 'Catalogue', hrefs: [m('products'), m('brands'), m('categories'), m('vehicles')] },
    { title: 'Offers', hrefs: [m('coupons'), m('qr-campaigns'), m('campaigns'), m('promo-banners'), m('festival-theme'), m('spin')] },
    { title: 'Content', hrefs: [m('blog'), m('seo')] },
    { title: 'Money', hrefs: [m('extra-received')] },
  ],
  hr: [HEAD_ACTION],
  developer: [
    HEAD_ACTION,
    { title: 'Website', hrefs: ['/team/site-errors', '/team/customer-behaviour', '/team/features'] },
  ],
};

export type TeamNavSection<T> = { title?: string; items: T[] };

/**
 * Lays out the links `navFor` allowed for one person: titled groups in daily-work
 * order, and what folds under "More". Every link given comes back exactly once.
 */
export function layoutTeamNav<T extends { href: string }>(
  items: readonly T[],
  team: string,
): { sections: TeamNavSection<T>[]; more: T[] } {
  const left = new Map<string, T>();
  for (const item of items) if (!left.has(item.href)) left.set(item.href, item);
  /** The named links this person has, in the order named; each is used once. */
  const take = (hrefs: readonly string[]): T[] => hrefs.flatMap((href) => {
    const item = left.get(href);
    if (!item) return [];
    left.delete(href);
    return [item];
  });

  const extraMore = take(TEAM_EXTRA_MORE[team] ?? []);
  const sharedMore = new Set<string>(TEAM_MORE_HREFS);
  // The shared "More" pages keep the order navFor gave them.
  const more = [...extraMore, ...take([...left.keys()].filter((href) => sharedMore.has(href)))];

  const sections: TeamNavSection<T>[] = [{ items: take(TOP) }];
  for (const { title, hrefs } of TEAM_GROUPS[team] ?? []) sections.push({ title, items: take(hrefs) });
  sections.push({ title: OTHER_TITLE, items: [...take(OTHER), ...left.values()] });
  return { sections: sections.filter((section) => section.items.length > 0), more };
}
