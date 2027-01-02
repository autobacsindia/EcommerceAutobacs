/**
 * The admin menu config: every page the old menu had is still reachable, no
 * link is listed twice, every group says what it holds, and the current page
 * lights exactly one link.
 */
import fs from 'fs';
import path from 'path';
import { HR_NAV } from '@/components/hr/hrNav';
import { ADMIN_NAV, activeAdminHref, allAdminNavItems, readOpenGroups, writeOpenGroups } from './adminNav';

// The menu before the regroup (Dec 2026). Nothing may drop out.
const OLD_MENU = [
  '/admin', '/admin/overview', '/admin/lookup', '/admin/chat', '/admin/tasks', '/admin/problems', '/admin/lessons',
  '/admin/training', '/admin/handover', '/admin/past-members', '/admin/analytics', '/admin/revenue', '/admin/margins',
  '/admin/products', '/admin/brands', '/admin/categories', '/admin/vehicles', '/admin/coupons', '/admin/qr-campaigns', '/admin/campaigns',
  '/admin/loyalty', '/admin/stock-requests', '/admin/orders', '/admin/returns', '/admin/returns-workflow',
  '/admin/refunds', '/admin/spin', '/admin/support', '/admin/leads', '/admin/meta-leads', '/admin/sales-reps', '/admin/scorecard',
  '/admin/incentives', '/admin/google-reviews', '/admin/past-sales', '/admin/affiliates',
  '/admin/affiliates/payout-queue', '/admin/affiliates/payouts', '/admin/users', '/admin/reviews',
  '/admin/sales-ratings', '/admin/sales-report', '/admin/consultation', '/admin/reels', '/admin/blog', '/admin/promo-banners',
  '/admin/festival-theme', '/admin/media', '/admin/careers', '/admin/seo', '/admin/staff', '/admin/slip-templates',
  '/admin/team-activity', '/admin/delays', '/admin/hot-soup', '/admin/pop-ups', '/admin/site-errors', '/admin/payments',
  '/admin/approvals', '/admin/suppliers', '/admin/supplier-partners', '/admin/supplier-enquiries',
  '/admin/price-calculator', '/admin/shipping-calculator', '/admin/delivery-fees', '/admin/bank-transfers',
  '/admin/extra-charges', '/admin/extra-received', '/admin/gst-invoices', '/admin/pay-later', '/admin/customer-types', '/admin/discount-approvals', '/admin/workflows', '/admin/sprocket',
  '/admin/customer-behaviour',
  // Added Dec 2026: courier partners and their payments (kept apart from suppliers).
  '/admin/couriers',
  // Added Dec 2026: results of the anonymous year-end staff survey.
  '/admin/staff-survey',
  // Added Dec 2026: customer WhatsApp chats answered by the assistant.
  '/admin/whatsapp-chats',
  // Added Dec 2026: customer phone calls from Exotel (to call back, recordings).
  '/admin/calls',
  // Added Dec 2026: every email / WhatsApp message to a customer, and whether it went.
  '/admin/customer-messages',
  // Added Dec 2026: the business facts Sprocket reads out on customer calls.
  '/admin/sprocket/facts',
  // Added Dec 2026: fitting partners on the public Installer Finder map.
  '/admin/installers',
  // Added Dec 2026: orders whose customer needs an installer.
  '/admin/installer-requests',
  // Added Dec 2026: Instagram comment keyword → automatic DM + GTM lead.
  '/admin/instagram-autodm',
  // Added Dec 2026: follow-ups, dues, meetings and tasks by date.
  '/admin/calendar',
  // Added Dec 2026: customer questions on product pages.
  '/admin/questions',
  // Added Dec 2026: website orders a GTM seller says they handled by phone.
  '/admin/order-claims',
  // Added Dec 2026: pre-order bookings, from token to balance.
  '/admin/pre-orders',
  // Added Dec 2026: how suppliers did on past orders, rated by Procurement.
  '/admin/supplier-ratings',
  // Added Jan 2027: everything in the HR panel, so an admin can run HR when HR is away.
  '/hr', '/hr/leave', '/hr/fixes', '/hr/reasons', '/hr/late-early', '/hr/workflows', '/hr/employees', '/hr/payroll',
  '/hr/announcements', '/hr/history', '/hr/leave-types', '/hr/holidays', '/hr/rules', '/hr/settings',
  // Added Jan 2027: every login in one place.
  '/hr/logins',
  // Added Jan 2027: department Google accounts and who may use them.
  '/admin/google-accounts',
];

const hrefs = allAdminNavItems().map((i) => i.href);

it('keeps every page the old menu had, and adds none that does not exist', () => {
  expect([...hrefs].sort()).toEqual([...OLD_MENU].sort());
});

it('the HR section has every screen of the HR panel (Careers by its admin address)', () => {
  const hr = ADMIN_NAV.find((g) => g.id === 'hr')!;
  expect(hr.title).toBe('HR');
  expect(hr.items.map((i) => i.href)).toEqual(HR_NAV.map((i) => (i.href === '/hr/careers' ? '/admin/careers' : i.href)));
});

it('every menu link is a real page', () => {
  for (const href of hrefs) {
    const dir = path.join(__dirname, '..', ...href.split('/').filter(Boolean));
    expect(fs.existsSync(path.join(dir, 'page.tsx'))).toBe(true);
  }
});

it('lists each link once, with a unique label', () => {
  expect(new Set(hrefs).size).toBe(hrefs.length);
  const labels = allAdminNavItems().map((i) => i.label);
  expect(new Set(labels).size).toBe(labels.length);
});

it('only the first group is untitled (always open); every other group has an icon and a hint', () => {
  const [home, ...rest] = ADMIN_NAV;
  expect(home.title).toBeUndefined();
  expect(home.items.map((i) => i.href)).toEqual(['/admin', '/admin/overview', '/admin/approvals', '/admin/lookup', '/admin/chat', '/admin/sprocket', '/admin/tasks']);
  for (const g of rest) {
    expect(g.title).toBeTruthy();
    expect(g.icon).toBeTruthy();
    expect(g.hint).toBeTruthy();
    expect(g.items.length).toBeGreaterThan(0);
  }
  expect(new Set(ADMIN_NAV.map((g) => g.id)).size).toBe(ADMIN_NAV.length);
});

it('every item has an icon', () => {
  for (const item of allAdminNavItems()) expect(item.icon).toBeTruthy();
});

describe('activeAdminHref', () => {
  it.each([
    ['/admin', '/admin'],
    ['/admin/dashboard', '/admin'],
    ['/admin/orders', '/admin/orders'],
    ['/admin/orders/abc123', '/admin/orders'],
    ['/admin/affiliates/payouts', '/admin/affiliates/payouts'],
    ['/admin/affiliates/123', '/admin/affiliates'],
    ['/admin/returns-workflow', '/admin/returns-workflow'],
    ['/admin/careers/applications', '/admin/careers'],
    ['/admin/profile', null],
    ['/admin/warehouses', null],
    ['/hr', '/hr'],
    ['/hr/employees/abc', '/hr/employees'],
    ['/hr/leave-types', '/hr/leave-types'],
    ['/hr/calendar', null],
    ['/team', null],
  ])('%s → %s', (pathname, expected) => {
    expect(activeAdminHref(pathname)).toBe(expected);
  });
});

describe('open-group storage', () => {
  afterEach(() => localStorage.clear());
  it('round-trips and ignores junk', () => {
    writeOpenGroups('k', { money: true, team: false });
    expect(readOpenGroups('k')).toEqual({ money: true, team: false });
    localStorage.setItem('k', '[1,2]');
    expect(readOpenGroups('k')).toEqual({});
    localStorage.setItem('k', '{"money":"yes","team":true}');
    expect(readOpenGroups('k')).toEqual({ team: true });
    localStorage.setItem('k', 'nope');
    expect(readOpenGroups('k')).toEqual({});
  });
});
