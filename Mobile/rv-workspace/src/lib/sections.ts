/**
 * Every section a person can open from Home, in one place: what it is called,
 * which group it sits in, and which ones are that team's MAIN folders.
 *
 * Pure (no React, no storage) so the rules are tested: a section shows only if
 * lib/roles.ts allows it — this file never widens access, it only arranges it.
 */
import type { Href } from 'expo-router';
import type { Me } from '../api/types';
import { WORK_QUEUE_LABELS, type Access } from './roles';

export type GroupId = 'sales' | 'orders' | 'money' | 'suppliers' | 'team' | 'tools';

export const GROUPS: { id: GroupId; title: string; icon: string }[] = [
  { id: 'sales', title: 'Sales', icon: 'trending-up-outline' },
  { id: 'orders', title: 'Orders and delivery', icon: 'cube-outline' },
  { id: 'money', title: 'Money', icon: 'wallet-outline' },
  { id: 'suppliers', title: 'Suppliers', icon: 'business-outline' },
  { id: 'team', title: 'Team', icon: 'people-outline' },
  { id: 'tools', title: 'Tools and learning', icon: 'construct-outline' },
];

export type Section = {
  /** Stable id: saved in shortcuts on the phone, so never rename one. */
  id: string;
  label: string;
  hint: string;
  icon: string;
  href: Href;
  group: GroupId;
};

type Who = Pick<Me, 'role' | 'staff'>;

const QUEUE_ICON = { procurement: 'cube-outline', deliveries: 'car-outline', decisions: 'call-outline', refunds: 'wallet-outline' } as const;
const QUEUE_HINT = {
  procurement: 'Stock checks, suppliers and shipping',
  deliveries: 'Parcels in transit, overdue first',
  decisions: 'Out-of-stock items waiting for the customer',
  refunds: 'Cancelled orders whose refund is due',
} as const;

/** Every section this person may open, in menu order. */
export function sectionsFor(access: Access, me: Who): Section[] {
  const head = !!me.staff?.isHead;
  const team = me.staff?.team;
  const all: (Section & { show: boolean })[] = [
    // ── sales ──
    { id: 'quotations', group: 'sales', icon: 'document-text-outline', label: 'Quotations', hint: head ? 'Your team’s quotes and discount requests' : 'Your quotes, on hold and accepted', href: '/quotations', show: access.quotations },
    { id: 'quotation-new', group: 'sales', icon: 'add-circle-outline', label: 'New quotation', hint: 'For a customer who called or messaged', href: '/quotations/new', show: access.newQuotation },
    { id: 'pay-first', group: 'sales', icon: 'cash-outline', label: 'Payment first', hint: 'A customer ready to pay now — order first, then how to pay', href: '/quotations/pay-first', show: access.newQuotation },
    { id: 'sales-playbook', group: 'sales', icon: 'book-outline', label: 'Sales playbook', hint: 'How we talk to customers and close a sale: steps, answers, example chats', href: '/sales-playbook', show: access.salesPlaybook },
    { id: 'leads', group: 'sales', icon: 'call-outline', label: 'Leads', hint: 'Follow-ups and next dates', href: '/leads', show: access.websiteLeads || access.metaLeads },
    { id: 'sales-inbox', group: 'sales', icon: 'chatbubbles-outline', label: 'Sales inbox', hint: access.metaLeads ? 'Every lead in one list: WhatsApp, Meta ads, calls, website, partners, reviews' : 'Every lead in one list: WhatsApp, calls, website, partners, reviews', href: '/sales-inbox', show: access.salesInbox },
    { id: 'whatsapp-chats', group: 'sales', icon: 'logo-whatsapp', label: 'WhatsApp chats', hint: 'Read and reply to customers’ WhatsApp chats', href: '/whatsapp-chats', show: access.whatsappChats },
    { id: 'follow-ups', group: 'sales', icon: 'flag-outline', label: 'Follow-ups', hint: 'Today’s target, every lead source in one place, customers who didn’t pay', href: '/follow-ups', show: access.followUps },
    { id: 'calendar', group: 'sales', icon: 'calendar-outline', label: 'Sales calendar', hint: 'Follow-ups, dues, meetings and tasks by date', href: '/calendar', show: access.calendar },
    { id: 'calls', group: 'sales', icon: 'call-outline', label: 'Calls', hint: 'Customers’ calls to the business number: to call back, answered, missed', href: '/calls', show: access.calls },
    { id: 'sales-coupons', group: 'sales', icon: 'pricetags-outline', label: 'Gift coupons', hint: 'A one-time website code for one customer’s mobile number', href: '/sales-coupons', show: access.salesCoupons },
    { id: 'qr-coupons', group: 'sales', icon: 'qr-code-outline', label: 'QR coupons', hint: 'Show the QR, see who scanned it and who bought', href: '/qr-coupons', show: access.qrCoupons },
    { id: 'product-questions', group: 'sales', icon: 'help-circle-outline', label: 'Product questions', hint: 'Answer what customers ask on product pages', href: '/product-questions', show: access.productQuestions },
    { id: 'sales-report', group: 'sales', icon: 'bar-chart-outline', label: 'Sales team report', hint: 'Each person’s follow-ups, messages, calls, reply time and closing rate', href: '/sales-report', show: access.salesReport },
    { id: 'customers', group: 'sales', icon: 'people-outline', label: 'Customers · B2B / B2C', hint: 'Website customers: business or personal, GST details', href: '/customers', show: access.customers },
    { id: 'past-sales', group: 'sales', icon: 'time-outline', label: 'Past sales', hint: 'Offline sales entered from bills', href: '/past-sales', show: access.pastSales },
    { id: 'sales-ratings', group: 'sales', icon: 'star-outline', label: 'Service ratings', hint: 'How customers rated each salesperson, by month', href: '/sales-ratings', show: access.salesRatings },
    { id: 'google-reviews', group: 'sales', icon: 'star-half-outline', label: 'Google reviews', hint: team === 'sales' ? 'Review screenshots you sent and their points' : 'Check review screenshots from GTM', href: '/google-reviews', show: access.googleReviews },
    { id: 'order-claims', group: 'sales', icon: 'hand-left-outline', label: team === 'sales' ? 'Claim a website order' : 'Claimed website orders', hint: team === 'sales' ? 'A customer called you about a website order: send it for Roav Points' : 'Approve or reject the website orders GTM handled by phone', href: '/order-claims', show: access.orderClaims },
    { id: 'customer-messages', group: 'sales', icon: 'mail-open-outline', label: 'Messages to customers', hint: 'Every email and WhatsApp to a customer — sent, failed or not sent, and why', href: '/customer-messages', show: access.marketing },
    { id: 'marketing', group: 'sales', icon: 'megaphone-outline', label: 'Marketing', hint: 'Products, coupons, banners, festival look, leads, orders', href: '/marketing', show: access.marketing },
    { id: 'support', group: 'sales', icon: 'headset-outline', label: 'Support', hint: 'Customer support tickets: read, reply, change status', href: '/support', show: access.adminDesk },
    { id: 'product-reviews', group: 'sales', icon: 'star-outline', label: 'Product reviews', hint: 'Approve or reject what customers wrote about a product', href: '/product-reviews', show: access.adminDesk },
    { id: 'stock-requests', group: 'sales', icon: 'notifications-outline', label: 'Stock requests', hint: 'Customers waiting for a product to come back', href: '/stock-requests', show: access.adminDesk },
    { id: 'reels', group: 'sales', icon: 'videocam-outline', label: 'Customer reels', hint: 'Watch, approve or reject customers’ videos', href: '/reels', show: access.adminDesk },
    { id: 'press', group: 'sales', icon: 'newspaper-outline', label: 'Press coverage', hint: 'News stories on the website’s Media page', href: '/press', show: access.adminDesk },
    // ── orders and delivery ──
    { id: 'orders', group: 'orders', icon: 'receipt-outline', label: 'Orders', hint: 'Status, parcels and tracking', href: '/orders', show: access.orderLists.length > 0 || access.marketing },
    ...access.workQueues.filter((q) => q !== 'refunds').map((q) => ({
      id: `queue-${q}`, group: 'orders' as const, icon: QUEUE_ICON[q], label: WORK_QUEUE_LABELS[q], hint: QUEUE_HINT[q],
      href: { pathname: '/work-queue', params: { queue: q } } as Href, show: true,
    })),
    { id: 'returns', group: 'orders', icon: 'return-down-back-outline', label: 'Returns', hint: 'Check, pick up, inspect and chase the supplier', href: '/returns', show: access.returnQueues.length > 0 },
    { id: 'delivery-fees', group: 'orders', icon: 'pricetag-outline', label: 'Delivery fees', hint: 'The courier rates customers are charged at checkout', href: '/delivery-fees', show: access.deliveryFees },
    { id: 'feature-switches', group: 'tools', icon: 'toggle-outline', label: 'Feature switches', hint: 'Turn parts of any app on or off', href: '/feature-switches', show: access.featureSwitches },
    { id: 'site-errors', group: 'orders', icon: 'bug-outline', label: 'Website errors', hint: 'Problems customers hit on the website', href: '/site-errors', show: access.siteErrors },
    // ── money ──
    { id: 'approvals', group: 'money', icon: 'shield-checkmark-outline', label: 'Waiting for approval', hint: access.approvals ? 'Supplier payments, expenses, bank transfers, supplier credit and changes' : 'Everything waiting for your decision: task dates, leave and more', href: '/approvals', show: access.approvals || access.approvalsTab },
    { id: 'refunds', group: 'money', icon: 'arrow-undo-circle-outline', label: 'Refunds', hint: 'Cancelled orders and returned items — money going back to customers', href: '/refunds', show: access.refunds },
    ...access.workQueues.filter((q) => q === 'refunds').map((q) => ({
      id: `queue-${q}`, group: 'money' as const, icon: QUEUE_ICON[q], label: WORK_QUEUE_LABELS[q], hint: QUEUE_HINT[q],
      href: { pathname: '/work-queue', params: { queue: q } } as Href, show: true,
    })),
    { id: 'payments', group: 'money', icon: 'wallet-outline', label: 'Payments', hint: access.paymentsDesk ? 'Every team’s requests, hold or release, supplier credit' : 'Pay a supplier, raise an expense, follow what you raised', href: '/payments', show: access.payments },
    { id: 'all-payments', group: 'money', icon: 'eye-outline', label: 'All payments', hint: 'What we pay, what customers paid, and refunds. To look at only', href: '/all-payments', show: access.allPayments },
    { id: 'bank-transfers', group: 'money', icon: 'swap-vertical-outline', label: 'Bank transfers', hint: 'Customers who paid by bank transfer, and what Accounts decided', href: '/bank-transfers', show: access.bankTransfers },
    { id: 'gst-invoices', group: 'money', icon: 'document-attach-outline', label: 'GST invoices', hint: 'Dispatched orders waiting for their GST invoice', href: '/gst-invoices', show: access.gstInvoices },
    { id: 'extra-charges', group: 'money', icon: 'cash-outline', label: 'Extra charges', hint: 'Extra amounts on paid orders', href: '/extra-charges', show: access.extraCharges },
    { id: 'extra-received', group: 'money', icon: 'download-outline', label: 'Extra payments received', hint: 'Money customers paid outside the website', href: '/extra-received', show: access.extraReceived },
    { id: 'pay-later', group: 'money', icon: 'hourglass-outline', label: 'B2B / B2C · Pay later', hint: 'Approve B2B / B2C, ship before payment, and what is owed', href: '/pay-later', show: access.payLater },
    // ── suppliers ──
    { id: 'suppliers', group: 'suppliers', icon: 'business-outline', label: 'Suppliers', hint: access.supplierEdit ? 'Add, edit and how we pay them' : 'Contacts and how we pay them', href: '/suppliers', show: access.suppliers },
    { id: 'supplier-ratings', group: 'suppliers', icon: 'star-outline', label: 'Supplier ratings', hint: access.supplierRate ? 'Rate suppliers on past orders, see who does well' : 'How each supplier did on past orders', href: '/supplier-ratings', show: access.supplierRatings },
    { id: 'enquiries', group: 'suppliers', icon: 'chatbox-ellipses-outline', label: 'Supplier enquiries', hint: 'Ask suppliers for prices, see replies, close', href: '/enquiries', show: access.enquiries },
    { id: 'partners', group: 'suppliers', icon: 'people-circle-outline', label: 'Supplier partners', hint: 'Partner sign-ups, their products, stock and price changes', href: '/partners', show: access.partners },
    // ── ops parity: couriers, installers, set up training ──
    { id: 'couriers', group: 'suppliers', icon: 'bicycle-outline', label: 'Courier partners', hint: access.courierAdd ? 'Couriers we pay: add them, record what we owe' : 'What we owe each courier', href: '/couriers', show: access.couriers },
    { id: 'installer-requests', group: 'orders', icon: 'construct-outline', label: 'Installer needed', hint: 'Orders whose customer needs someone to fit the parts', href: '/installer-requests', show: access.installerSteps },
    { id: 'installers', group: 'orders', icon: 'location-outline', label: 'Installers', hint: 'Fitting partners on the website’s installer map', href: '/installers', show: access.installers },
    { id: 'revenue', group: 'money', icon: 'bar-chart-outline', label: 'Company revenue', hint: 'Every sale counted once, month by month', href: '/revenue', show: access.adminDesk },
    // ── team ──
    { id: 'overview', group: 'team', icon: 'business-outline', label: 'Company overview', hint: 'Today’s numbers, money waiting and every team', href: '/overview', show: access.adminDesk },
    { id: 'team-activity', group: 'team', icon: 'pulse-outline', label: 'Team activity', hint: 'What each team holds, and how long each step took', href: '/team-activity', show: access.adminDesk },
    { id: 'staff-teams', group: 'team', icon: 'people-circle-outline', label: 'Staff and teams', hint: 'Change someone’s team or role, or remove their login', href: '/staff-teams', show: access.adminDesk },
    { id: 'team-summary', group: 'team', icon: 'stats-chart-outline', label: 'Team summary', hint: 'Open, late and done this week, by person', href: '/team', show: access.teamSummary },
    { id: 'delays', group: 'team', icon: 'alarm-outline', label: 'My delays', hint: 'What you own that is late, due today or coming up', href: '/delays', show: access.delays },
    { id: 'hot-soup', group: 'team', icon: 'flame-outline', label: 'Hot soup', hint: access.hotSoup ? 'Your team’s waiting work, and yours, hottest first' : 'Every team’s waiting work, hottest first', href: '/hot-soup', show: access.teamSummary },
    { id: 'scorecard', group: 'team', icon: 'clipboard-outline', label: 'Weekly scorecard', hint: access.teamSummary ? 'Each person’s week: work done, late items, sales' : 'Your week: work done, late items, sales', href: '/scorecard', show: access.delays },
    { id: 'roav-points', group: 'team', icon: 'trophy-outline', label: 'My Roav Points', hint: 'This month’s points, slab and payout', href: '/roav-points', show: access.roavPoints },
    { id: 'roav-points-all', group: 'team', icon: 'podium-outline', label: 'Roav Points', hint: 'Everyone’s points, each entry and the month totals — view only', href: '/roav-points-all', show: access.roavPointsAll },
    { id: 'members', group: 'team', icon: 'people-outline', label: 'My team', hint: head ? 'Members and invites; add or remove people' : 'Who is on your team', href: '/members', show: access.myTeam },
    { id: 'past-members', group: 'team', icon: 'person-remove-outline', label: 'Past members', hint: 'People who left, their work and handover note', href: '/past-members', show: access.myTeam },
    { id: 'handover', group: 'team', icon: 'swap-horizontal-outline', label: 'Handover', hint: 'Someone leaving: last day, note and open work', href: '/handover', show: access.handover },
    // ── tools and learning ──
    { id: 'sprocket', group: 'tools', icon: 'sparkles-outline', label: 'Sprocket', hint: 'Your work assistant: today’s briefing and quick look-ups', href: '/sprocket', show: access.sprocket },
    { id: 'price-calculator', group: 'tools', icon: 'calculator-outline', label: 'Price calculator', hint: 'Landed cost, selling price, GST and profit (estimate)', href: '/price-calculator', show: access.priceTools },
    { id: 'shipping-calculator', group: 'tools', icon: 'navigate-outline', label: 'Shipping calculator', hint: 'Estimated delivery charge to a pincode', href: '/shipping-calculator', show: access.priceTools },
    { id: 'workflows', group: 'tools', icon: 'git-branch-outline', label: 'Workflows', hint: 'How each of your jobs is done, step by step', href: '/workflows', show: access.sprocket },
    { id: 'lessons', group: 'tools', icon: 'school-outline', label: 'Lessons', hint: 'How the work is done here: notes, videos, PDFs', href: '/lessons', show: access.learning },
    { id: 'training', group: 'tools', icon: 'ribbon-outline', label: 'Training', hint: 'Lessons in order, a test, then sign-off', href: '/training', show: access.learning },
    { id: 'training-paths', group: 'tools', icon: 'construct-outline', label: 'Set up training', hint: 'Write a training for a job: lessons in order and the test', href: '/training/paths', show: access.learning && access.trainingPaths },
    { id: 'problems', group: 'tools', icon: 'bulb-outline', label: 'Problems log', hint: 'Report a problem, record what you tried', href: '/problems', show: true },
  ];
  return all.filter((s) => s.show).map(({ show: _show, ...s }) => s);
}

/**
 * Each team's MAIN folders, most important first. Only the ones this person is
 * allowed to open are shown, so a list here can safely name a head-only section.
 */
const MAIN: Record<string, string[]> = {
  admin: ['approvals', 'overview', 'orders', 'refunds', 'payments', 'team-summary', 'quotations', 'roav-points-all', 'returns'],
  sales: ['quotations', 'quotation-new', 'leads', 'follow-ups', 'calendar', 'pay-first', 'orders', 'sales-playbook', 'roav-points', 'queue-decisions', 'past-sales'],
  accounts: ['approvals', 'refunds', 'payments', 'bank-transfers', 'gst-invoices', 'pay-later', 'extra-charges', 'orders'],
  procurement: ['queue-procurement', 'enquiries', 'suppliers', 'queue-deliveries', 'partners', 'returns', 'payments', 'price-calculator'],
  operations: ['queue-deliveries', 'installer-requests', 'returns', 'orders', 'couriers', 'payments', 'installers'],
  marketing: ['marketing', 'approvals', 'leads', 'customer-messages', 'site-errors', 'extra-received', 'google-reviews', 'returns', 'payments', 'orders'],
  developer: ['site-errors', 'feature-switches', 'problems', 'payments', 'delays', 'sprocket'],
};
const MAIN_FALLBACK = ['orders', 'payments', 'delays', 'team-summary', 'problems', 'sprocket'];
export const MAIN_MAX = 6;

export function mainSections(sections: Section[], me: Who): Section[] {
  const key = me.role === 'admin' ? 'admin' : me.staff?.team ?? '';
  const by = new Map(sections.map((s) => [s.id, s]));
  const picked = [...(MAIN[key] ?? []), ...MAIN_FALLBACK].map((id) => by.get(id)).filter((s): s is Section => !!s);
  return [...new Set(picked)].slice(0, MAIN_MAX);
}

/** Sections whose name or description contains every word typed. */
export function searchSections(sections: Section[], query: string): Section[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return sections;
  return sections.filter((s) => {
    const hay = `${s.label} ${s.hint}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export function groupSections(sections: Section[]): { id: GroupId; title: string; icon: string; items: Section[] }[] {
  return GROUPS.map((g) => ({ ...g, items: sections.filter((s) => s.group === g.id) })).filter((g) => g.items.length);
}

// ── shortcuts (pinned + most used) ───────────────────────────────────────────

export type Usage = { pinned: string[]; opens: Record<string, number> };
export const NO_USAGE: Usage = { pinned: [], opens: {} };
export const SHORTCUT_MAX = 8;
const PIN_MAX = 8;
const OPENS_CAP = 9999;

/** Reads what was saved; anything odd (old shape, hand-edited) becomes empty rather than a crash. */
export function parseUsage(raw: string | null | undefined): Usage {
  if (!raw) return NO_USAGE;
  try {
    const v = JSON.parse(raw) as Partial<Usage> | null;
    const pinned = Array.isArray(v?.pinned) ? v.pinned.filter((x): x is string => typeof x === 'string').slice(0, PIN_MAX) : [];
    const opens: Record<string, number> = {};
    if (v?.opens && typeof v.opens === 'object' && !Array.isArray(v.opens)) {
      for (const [k, n] of Object.entries(v.opens)) if (typeof n === 'number' && n > 0 && Number.isFinite(n)) opens[k] = Math.min(Math.floor(n), OPENS_CAP);
    }
    return { pinned, opens };
  } catch {
    return NO_USAGE;
  }
}

export const countOpen = (u: Usage, id: string): Usage => ({ ...u, opens: { ...u.opens, [id]: Math.min((u.opens[id] ?? 0) + 1, OPENS_CAP) } });

export function togglePin(u: Usage, id: string): Usage {
  if (u.pinned.includes(id)) return { ...u, pinned: u.pinned.filter((p) => p !== id) };
  if (u.pinned.length >= PIN_MAX) return u;
  return { ...u, pinned: [...u.pinned, id] };
}

/**
 * Pinned first (in the order pinned), then the most opened. A section opened
 * fewer than twice is not "most used" yet. Sections the person can no longer
 * open (role changed) drop out by themselves. `skip` leaves out the ones
 * already shown as main folders.
 */
export function shortcutsFor(sections: Section[], u: Usage, skip: string[] = []): Section[] {
  const by = new Map(sections.map((s) => [s.id, s]));
  const pinned = u.pinned.map((id) => by.get(id)).filter((s): s is Section => !!s);
  const used = Object.entries(u.opens)
    .filter(([id, n]) => n >= 2 && by.has(id) && !u.pinned.includes(id) && !skip.includes(id))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => by.get(id) as Section);
  return [...pinned, ...used].slice(0, SHORTCUT_MAX);
}

/**
 * Feature switches (Developer head, staff panel → Feature switches; app 'rv-workspace').
 * Which switch owns which screen: a prefix covers the screen and everything under it.
 * Keys must match Back-end/server/config/featureFlags.js.
 */
export const SECTION_FEATURES: readonly (readonly [prefix: string, key: string])[] = [
  ['/sprocket', 'sprocket'],
  ['/leads', 'leads'],
  ['/meta-leads', 'meta-leads'],
  ['/tasks', 'tasks'],
  ['/calendar', 'calendar'],
  ['/training', 'training'],
  ['/lessons', 'training'],
  ['/roav-points', 'roav-points'],
  ['/roav-points-all', 'roav-points'],
  ['/shipping-calculator', 'shipping-calculator'],
];

/** GTM and Procurement get "Installer needed" only while the installer journey is on; Operations and the admin always. */
export const withInstallerJourney = (sections: Section[], access: Access, on: boolean): Section[] =>
  (on || access.installers ? sections : sections.filter((s) => s.id !== 'installer-requests'));

/** Drop sections whose switch is explicitly off. Unknown (not loaded, server down) keeps them. */
export function withoutSwitchedOff(sections: Section[], flags: Record<string, boolean> | undefined): Section[] {
  if (!flags) return sections;
  return sections.filter((s) => {
    const href = String(s.href);
    const owner = SECTION_FEATURES.find(([prefix]) => href === prefix || href.startsWith(`${prefix}/`) || href.startsWith(`${prefix}?`));
    return !owner || flags[owner[1]] !== false;
  });
}
