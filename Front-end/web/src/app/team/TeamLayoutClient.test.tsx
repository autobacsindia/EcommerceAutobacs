/**
 * The team panel shell: company accounts (password managed by the admin) get no
 * "Change password" link; staff on their own email do. No one is ever locked
 * out of the panel to change a password.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import TeamLayoutClient, { TEAM_MORE_HREFS } from './TeamLayoutClient';

let pathname = '/team';
jest.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({ replace: jest.fn(), push: jest.fn() }) }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ logout: jest.fn() }) }));
jest.mock('@/hooks/queries/useTeamChat', () => ({
  useChatUnreadTotal: () => 0,
  useCanChat: () => false,
  useChatUnreadSplit: () => ({ chat: 0, updates: 0, updatesChannelId: null }),
  useChatChannels: () => ({ data: [] }),
  countedUnread: () => ({ chat: 0, updates: 0 }),
}));
// The header now carries the notification bell. This file is about the NAV, so
// the bell's own data is stubbed — its behaviour is covered in
// components/notifications/NotificationBell.test.tsx.
jest.mock('@/hooks/queries/useNotifications', () => ({ useWaitingWork: () => ({ data: { items: [], total: 0 } }) }));
// Calls have their own tests (components/calls); here they are just a pass-through wrapper.
jest.mock('@/components/tasks/ProjectReminderPopup', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/notifications/NewWorkPopup', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/notifications/LiveWorkSync', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/staff/calls/IncomingCallCard', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/tasks/lateDates', () => ({ LateTasksPrompt: () => null }));
jest.mock('@/components/calls/CallProvider', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/incentives/ChampionBanner', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/incentives/MyLevelLink', () => ({ __esModule: true, default: () => null }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));

// Feature switches: none off unless a test says so.
let mockFlags: Record<string, boolean> | undefined;
jest.mock('@/lib/features/useFeature', () => ({ useFeatureFlags: () => mockFlags, useFeature: () => true }));
beforeEach(() => { mockFlags = undefined; pathname = '/team'; });

const shell = (canChangePassword: boolean, extra: { canSell?: boolean; roleLabel?: string } = { canSell: true }) => render(
  <TeamLayoutClient userName="Sam" team="sales" teamLabel="GTM" isHead={false} canChangePassword={canChangePassword} {...extra}>
    <p>panel content</p>
  </TeamLayoutClient>,
);

it('a company account goes straight to the panel, with no change-password link', () => {
  shell(false);
  expect(screen.getByText('panel content')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Change password/ })).toBeNull();
});

it('staff on their own email get the change-password link', () => {
  shell(true);
  expect(screen.getByText('panel content')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Change password/ })).toHaveAttribute('href', '/team/password');
});

// The server sends canSell: true for the GTM head, leads and (for now) executives
// (Back-end config/staff.js GTM_SELLER_ROLES); customer support gets false.
const navHrefs = () => screen.getAllByRole('link').map((a) => a.getAttribute('href')).sort();

it('a GTM lead and a GTM executive get exactly the same menu, Quotations included', () => {
  const { unmount } = shell(false, { canSell: true, roleLabel: 'GTM lead' });
  expect(screen.getByRole('link', { name: /New quotation/ })).toBeInTheDocument();
  expect(screen.getByText('GTM lead')).toBeInTheDocument();
  const leadMenu = navHrefs();
  unmount();
  shell(false, { canSell: true, roleLabel: 'GTM executive' });
  expect(screen.getByText('GTM executive')).toBeInTheDocument();
  for (const name of [/^Quotations/, /New quotation/, /Payment first/, /My orders/, /Customer decisions/]) {
    expect(screen.getByRole('link', { name })).toBeInTheDocument();
  }
  expect(navHrefs()).toEqual(leadMenu);
});

it('customer support gets no selling tools', () => {
  shell(false, { canSell: false, roleLabel: 'Customer support' });
  expect(screen.queryByRole('link', { name: /New quotation/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /Customer decisions/ })).toBeNull();
  expect(screen.getByRole('link', { name: /Team chat/ })).toBeInTheDocument();
});

it('marketing gets its panel screens, highlighted on their detail pages too', () => {
  pathname = '/team/marketing/coupons/edit/abc';
  render(
    <TeamLayoutClient userName="Mia" team="marketing" teamLabel="Marketing" isHead={false}>
      <p>panel content</p>
    </TeamLayoutClient>,
  );
  for (const [name, href] of [
    [/Blog & media/, '/team/marketing/blog'],
    [/Page SEO/, '/team/marketing/seo'],
    [/Coupons/, '/team/marketing/coupons'],
    [/Campaigns/, '/team/marketing/campaigns'],
    [/Spin to win/, '/team/marketing/spin'],
    [/Promo banners/, '/team/marketing/promo-banners'],
    [/Leads/, '/team/marketing/leads'],
    [/Consultations/, '/team/marketing/consultation'],
    [/^Products$/, '/team/marketing/products'],
    [/Brands/, '/team/marketing/brands'],
    [/Categories/, '/team/marketing/categories'],
    [/Vehicles/, '/team/marketing/vehicles'],
    [/^Orders$/, '/team/marketing/orders'],
    [/Payments/, '/team/payments'],
  ] as const) {
    expect(screen.getByRole('link', { name })).toHaveAttribute('href', href);
  }
  expect(screen.getByRole('link', { name: /Coupons/ })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: /Campaigns/ })).not.toHaveAttribute('aria-current');
  // Selling and stock tools stay with their teams.
  expect(screen.queryByRole('link', { name: /New quotation/ })).toBeNull();
  pathname = '/team';
});

it('other teams do not get the marketing screens', () => {
  render(
    <TeamLayoutClient userName="Op" team="operations" teamLabel="Operations" isHead={false}>
      <p>panel content</p>
    </TeamLayoutClient>,
  );
  expect(screen.queryByRole('link', { name: /Coupons/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /Page SEO/ })).toBeNull();
});

it('every team gets a "View website" link that opens the store in a new tab', () => {
  for (const team of ['sales', 'procurement', 'accounts', 'operations', 'marketing']) {
    const { unmount } = render(
      <TeamLayoutClient userName="Kim" team={team} teamLabel={team} isHead={false}>
        <p>panel content</p>
      </TeamLayoutClient>,
    );
    const site = screen.getByRole('link', { name: /View website/ });
    expect(site).toHaveAttribute('href', '/');
    expect(site).toHaveAttribute('target', '_blank');
    expect(site).toHaveAttribute('rel', expect.stringContaining('noopener'));
    unmount();
  }
});

it('every team gets the Help page in its menu, under "More"', () => {
  for (const team of ['sales', 'procurement', 'accounts', 'operations', 'marketing']) {
    const { unmount } = render(
      <TeamLayoutClient userName="Kim" team={team} teamLabel={team} isHead={false}>
        <p>panel content</p>
      </TeamLayoutClient>,
    );
    expect(screen.queryByRole('link', { name: /^Help$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('link', { name: /^Help$/ })).toHaveAttribute('href', '/team/help');
    unmount();
  }
});

it('every team page gets the hover menu (icon strip), not just Tasks', () => {
  localStorage.clear();
  for (const path of ['/team', '/team/chat', '/team/tasks/abc']) {
    pathname = path;
    const { unmount } = shell(false);
    expect(document.getElementById('panel-menu')).toHaveAttribute('data-rail', 'rail');
    expect(screen.getByRole('main').className).toContain(path.startsWith('/team/tasks') ? 'md:p-5' : 'lg:p-8');
    unmount();
  }
  pathname = '/team';
});

/* ── Refunds: one Accounts menu item, two tabs (owner-approved 2026-11-05) ─── */

const linksIn = (root: ParentNode) => Array.from(root.querySelectorAll('a'))
  .map((a) => ({ href: a.getAttribute('href'), label: a.textContent?.trim() }))
  // The panel title and Dashboard both point at /team; profile carries the name.
  .filter((l) => !['/team', '/team/profile', '/team/password'].includes(l.href || ''));

/** The menu as it first shows (`visible`) and what opening "More" reveals (`more`). */
const menuParts = (team: string, isHead = false, canSell = false) => {
  const { unmount } = render(
    <TeamLayoutClient userName="Kim" team={team} teamLabel={team} isHead={isHead} canSell={canSell}>
      <p>panel content</p>
    </TeamLayoutClient>,
  );
  const visible = linksIn(document.getElementById('panel-menu')!);
  const button = screen.getByRole('button', { name: 'More' });
  fireEvent.click(button);
  const more = linksIn(document.getElementById(button.getAttribute('aria-controls')!)!);
  unmount();
  return { visible, more };
};
const menuLabels = (team: string, isHead = false, canSell = false) => {
  const { visible, more } = menuParts(team, isHead, canSell);
  return [...visible, ...more];
};

it('accounts gets one "Refunds" item plus "Returns", and no "Return refunds" or "Refund approvals"', () => {
  pathname = '/team';
  const links = menuLabels('accounts');
  expect(links).toContainEqual({ href: '/team/refunds', label: 'Refunds' });
  expect(links).toContainEqual({ href: '/team/returns', label: 'Returns' });
  expect(links.map((l) => l.href)).not.toContain('/team/return-refunds');
  expect(links.map((l) => l.label)).not.toEqual(expect.arrayContaining(['Return refunds']));
  expect(links.map((l) => l.label)).not.toEqual(expect.arrayContaining(['Refund approvals']));
  expect(links.filter((l) => l.href === '/team/refunds')).toHaveLength(1);
});

/* ── Menus by daily work: order + headings (owner-approved 2026-12-09) ───── */

const TOP = ['Hot soup', 'Tasks', 'My delays', 'Weekly scorecard', 'Team chat', 'Sprocket', 'Workflows'];
const MORE = ['Lessons', 'Training', 'Handover', 'Past members', 'My team', 'Help'];
const MARKETING = ['Sales calendar', 'Orders', 'Messages sent to customers', 'Customer behaviour', 'Website errors', 'Leads', 'Consultations', 'Instagram auto-DM', 'Products', 'Brands', 'Categories', 'Vehicles', 'Coupons', 'QR coupons', 'Campaigns', 'Promo banners', 'Festival theme', 'Spin to win', 'Blog & media', 'Page SEO', 'Extra payments received'];
// The flat menu before this change (Dashboard aside): nobody may gain or lose a page.
// + 'Weekly scorecard' (item 11, 2026-12-20): a new page for every team, added on purpose.
// + 'Approvals' for every head (2026-12-27): they could use the page but had no link to it.
// + 'Workflows' (2026-12-27): step-by-step guides for every team, added on purpose.
// + 'Points calculator' (2026-12-31): a new page for GTM, asked for by the owner.
// + 'Pre-orders' (2026-12-30): a new page for GTM sellers, Accounts and Operations, added on purpose.
// + 'Sales calendar' (2026-12-21): a new page for GTM and Marketing, added on purpose.
const OLD_TOP = ['Team chat', 'Sprocket', 'Tasks', 'My delays', 'Hot soup', 'Problems', 'Weekly scorecard', 'Workflows'];
const OLD_MARKETING = ['Products', 'Brands', 'Categories', 'Vehicles', 'Orders', 'Extra payments received', 'Blog & media', 'Page SEO', 'Coupons', 'QR coupons', 'Campaigns', 'Spin to win', 'Promo banners', 'Festival theme', 'Leads', 'Consultations', 'Messages sent to customers', 'Customer behaviour', 'Website errors', 'Instagram auto-DM'];

type Role = { name: string; args: [team: string, isHead?: boolean, canSell?: boolean]; visible: string[]; more: string[]; before: string[] };
const ROLES: Role[] = [
  {
    name: 'GTM lead / executive', args: ['sales', false, true],
    visible: [...TOP, 'Sales calendar', 'Sales inbox', 'Follow-ups', 'Website leads', 'Meta leads', 'WhatsApp chats', 'Product questions', 'Calls', 'QR coupons', 'Sales playbook', 'New quotation', 'Quotations', 'Coupons', 'Payment first', 'My orders', 'Customer decisions', 'Bank transfers', 'Extra charges', 'Pre-orders', 'Returns', 'My Roav Points', 'Points calculator', 'Claim a website order', 'Google reviews', 'Problems', 'Payments'],
    more: ['Past sales', ...MORE],
    before: [...OLD_TOP, 'Pre-orders', 'Sales calendar', 'Sales inbox', 'Follow-ups', 'Website leads', 'Meta leads', 'WhatsApp chats', 'Product questions', 'Calls', 'QR coupons', 'Sales playbook', 'New quotation', 'Payment first', 'Quotations', 'Coupons', 'My orders', 'Customer decisions', 'Returns', 'Bank transfers', 'Extra charges', 'Past sales', 'Payments', 'My Roav Points', 'Points calculator', 'Google reviews', 'Claim a website order', ...MORE],
  },
  {
    name: 'GTM head', args: ['sales', true, true],
    visible: [...TOP, 'Approvals', 'Sales calendar', 'Sales inbox', 'Follow-ups', 'Sales team report', 'Website leads', 'Meta leads', 'WhatsApp chats', 'Product questions', 'Calls', 'QR coupons', 'Sales playbook', 'New quotation', 'Quotations', 'Coupons', 'Payment first', 'Team orders', 'Customer decisions', 'Order processing', 'Delivered', 'Bank transfers', 'Extra charges', 'Pre-orders', 'Returns', 'B2B / B2C · Pay later', 'My Roav Points', 'Points calculator', 'Claim a website order', 'Google reviews', 'Problems', 'Payments'],
    // Only the GTM head also gets the customer service ratings (read only).
    more: ['Past sales', ...MORE.slice(0, 4), 'Service ratings', ...MORE.slice(4)],
    before: [...OLD_TOP, 'Pre-orders', 'Sales calendar', 'Sales inbox', 'Follow-ups', 'Website leads', 'Meta leads', 'WhatsApp chats', 'Product questions', 'Calls', 'QR coupons', 'Sales playbook', 'New quotation', 'Payment first', 'Quotations', 'Coupons', 'Team orders', 'Customer decisions', 'Order processing', 'Delivered', 'Returns', 'Bank transfers', 'Extra charges', 'B2B / B2C · Pay later', 'Past sales', 'Payments', 'My Roav Points', 'Points calculator', 'Google reviews', 'Claim a website order', 'Sales team report', 'Service ratings', 'Approvals', ...MORE],
  },
  {
    name: 'GTM customer support', args: ['sales', false, false],
    visible: [...TOP, 'Sales calendar', 'Sales inbox', 'Follow-ups', 'Website leads', 'Meta leads', 'WhatsApp chats', 'Product questions', 'Calls', 'QR coupons', 'Sales playbook', 'My Roav Points', 'Points calculator', 'Google reviews', 'Problems', 'Payments'],
    more: MORE,
    before: [...OLD_TOP, 'Sales calendar', 'Sales inbox', 'Follow-ups', 'Website leads', 'Meta leads', 'WhatsApp chats', 'Product questions', 'Calls', 'QR coupons', 'Sales playbook', 'Payments', 'My Roav Points', 'Points calculator', 'Google reviews', ...MORE],
  },
  {
    name: 'Procurement', args: ['procurement'],
    visible: [...TOP, 'Orders', 'Supplier enquiries', 'Deliveries', 'Returns', 'Delivered', 'Suppliers', 'Supplier ratings', 'Supplier partners', 'Courier partners', 'Price calculator', 'Shipping calculator', 'Problems', 'Payments'],
    more: ['Delivery fees', ...MORE],
    before: [...OLD_TOP, 'Orders', 'Deliveries', 'Delivered', 'Returns', 'Payments', 'Suppliers', 'Supplier ratings', 'Courier partners', 'Supplier partners', 'Supplier enquiries', 'Price calculator', 'Shipping calculator', 'Delivery fees', ...MORE],
  },
  {
    name: 'Accounts', args: ['accounts'],
    visible: [...TOP, 'Approvals', 'Bank transfers', 'Extra charges', 'Refunds', 'GST invoices', 'Payments', 'Order processing', 'Returns', 'Delivered', 'Pre-orders', 'B2B / B2C · Pay later', 'Extra payments received', 'Suppliers', 'Courier partners', 'Customers · B2B / B2C', 'Roav Points', 'Problems'],
    more: ['Past sales', ...MORE],
    before: [...OLD_TOP, 'Pre-orders', 'Approvals', 'Refunds', 'Order processing', 'Delivered', 'GST invoices', 'Returns', 'Bank transfers', 'Extra charges', 'Extra payments received', 'B2B / B2C · Pay later', 'Customers · B2B / B2C', 'Past sales', 'Payments', 'Suppliers', 'Courier partners', 'Roav Points', ...MORE],
  },
  {
    name: 'Operations', args: ['operations'],
    visible: [...TOP, 'Deliveries', 'Order processing', 'Pre-orders', 'Installer needed', 'Returns', 'Delivered', 'Courier partners', 'Installers', 'Problems', 'Payments'],
    more: MORE,
    before: [...OLD_TOP, 'Pre-orders', 'Deliveries', 'Order processing', 'Delivered', 'Installers', 'Installer needed', 'Returns', 'Payments', 'Courier partners', ...MORE],
  },
  {
    name: 'Marketing member', args: ['marketing'],
    visible: [...TOP, ...MARKETING, 'Problems', 'Payments'],
    more: MORE,
    before: [...OLD_TOP, 'Sales calendar', ...OLD_MARKETING, 'Payments', ...MORE],
  },
  {
    name: 'Marketing head', args: ['marketing', true],
    visible: [...TOP, 'Approvals', 'Customer decisions', 'Returns', 'Meta leads', 'Google reviews', 'Claimed website orders', ...MARKETING, 'Problems', 'Payments'],
    more: MORE,
    before: [...OLD_TOP, 'Sales calendar', 'Meta leads', ...OLD_MARKETING, 'Approvals', 'Customer decisions', 'Returns', 'Payments', 'Google reviews', 'Claimed website orders', ...MORE],
  },
  {
    name: 'Developer', args: ['developer'],
    visible: [...TOP, 'Website errors', 'Problems', 'Payments'],
    more: MORE,
    before: [...OLD_TOP, 'Website errors', 'Payments', ...MORE],
  },
  {
    // "HR panel" is first (Dashboard, above it, is left out of these lists).
    name: 'HR', args: ['hr'],
    visible: ['HR panel', ...TOP, 'Problems', 'Payments'],
    more: MORE,
    before: [...OLD_TOP, 'Payments', 'HR panel', ...MORE],
  },
];

it.each(ROLES)('$name: the menu is in daily-work order, with the less-used pages under "More"', ({ args, visible, more }) => {
  pathname = '/team';
  const parts = menuParts(...args);
  expect(parts.visible.map((l) => l.label)).toEqual(visible);
  expect(parts.more.map((l) => l.label)).toEqual(more);
});

it.each(ROLES)('$name: reordering loses and adds nothing — the same pages as the old flat menu', ({ args, before }) => {
  pathname = '/team';
  const { visible, more } = menuParts(...args);
  const now = [...visible, ...more].map((l) => l.label);
  expect([...now].sort()).toEqual([...before].sort());
  expect(new Set(now).size).toBe(now.length);
});

it('Dashboard stays the first link of every menu', () => {
  pathname = '/team';
  for (const { args: [team, isHead, canSell] } of ROLES) {
    const { unmount } = render(
      <TeamLayoutClient userName="Kim" team={team} teamLabel={team} isHead={!!isHead} canSell={!!canSell}><p>x</p></TeamLayoutClient>,
    );
    const first = screen.getByRole('navigation', { name: 'Panel menu' }).querySelector('a');
    expect(first).toHaveAttribute('href', '/team');
    expect(first).toHaveTextContent('Dashboard');
    unmount();
  }
});

it('each team sees its own headings, in order, once the menu is open; a group with no pages shows no heading', () => {
  pathname = '/team';
  localStorage.clear();
  const headings = (team: string, isHead = false, canSell = false) => {
    const { unmount } = render(
      <TeamLayoutClient userName="Kim" team={team} teamLabel={team} isHead={isHead} canSell={canSell}><p>x</p></TeamLayoutClient>,
    );
    // The menu is an icon strip until opened; headings show in the open menu.
    fireEvent.click(screen.getByRole('button', { name: /Keep menu open/ }));
    const found = Array.from(document.querySelectorAll('#panel-menu .pn-section')).map((el) => el.textContent);
    unmount();
    localStorage.clear();
    return found;
  };
  expect(headings('accounts')).toEqual(['To do today', 'Orders', 'Money to follow', 'Records', 'Other']);
  expect(headings('sales', false, true)).toEqual(['Leads', 'Selling', 'After the sale', 'Rewards', 'Other']);
  // Customer support has no selling tools, so no "Selling" or "After the sale".
  expect(headings('sales', false, false)).toEqual(['Leads', 'Rewards', 'Other']);
  expect(headings('procurement')).toEqual(['Orders', 'Suppliers', 'Tools', 'Other']);
  expect(headings('operations')).toEqual(['Orders', 'Couriers', 'Website', 'Other']);
  // "Needs my action" is the marketing head's only.
  expect(headings('marketing')).toEqual(['Check every day', 'Catalogue', 'Offers', 'Content', 'Money', 'Other']);
  expect(headings('marketing', true)).toEqual(['Needs my action', 'Check every day', 'Catalogue', 'Offers', 'Content', 'Money', 'Other']);
  expect(headings('developer')).toEqual(['Website', 'Other']);
  expect(headings('hr')).toEqual(['Other']);
});

it('every team head gets "Approvals" under its own heading; members only in Accounts', () => {
  pathname = '/team';
  const has = (team: string, isHead: boolean) => menuLabels(team, isHead, false).some((l) => l.href === '/team/approvals');
  for (const team of ['sales', 'procurement', 'operations', 'marketing', 'developer', 'hr', 'accounts']) {
    expect([team, has(team, true)]).toEqual([team, true]);
    expect([team, has(team, false)]).toEqual([team, team === 'accounts']);
  }
});

it('"Payment due" (ship before payment) shows for accounts and the GTM head only', () => {
  pathname = '/team';
  const has = (team: string, isHead: boolean, canSell = false) =>
    menuLabels(team, isHead, canSell).some((l) => l.href === '/team/pay-later');
  expect(has('accounts', false)).toBe(true);
  expect(has('sales', true, true)).toBe(true);
  expect(has('sales', false, true)).toBe(false);
  expect(has('procurement', true)).toBe(false);
});

it('"Google reviews" shows for every GTM member and the marketing head only', () => {
  pathname = '/team';
  const has = (team: string, isHead: boolean) =>
    menuLabels(team, isHead, true).some((l) => l.href === '/team/google-reviews');
  expect(has('sales', false)).toBe(true);
  expect(has('sales', true)).toBe(true);
  expect(has('marketing', true)).toBe(true);
  expect(has('marketing', false)).toBe(false);
  expect(has('accounts', true)).toBe(false);
  expect(has('procurement', false)).toBe(false);
});

it('"Product questions" shows for the GTM team only', () => {
  pathname = '/team';
  const has = (team: string) => menuLabels(team, false, true).some((l) => l.href === '/team/questions');
  expect(has('sales')).toBe(true);
  for (const team of ['developer', 'operations', 'accounts', 'procurement', 'marketing']) expect(has(team)).toBe(false);
});

it('"Service ratings" shows only for the GTM head, not for other teams\' heads or GTM members', () => {
  pathname = '/team';
  const has = (team: string, isHead: boolean) =>
    menuLabels(team, isHead, true).some((l) => l.href === '/team/sales-ratings');
  expect(has('sales', true)).toBe(true);
  expect(has('sales', false)).toBe(false);
  for (const team of ['developer', 'operations', 'accounts', 'procurement', 'marketing']) {
    expect(has(team, true)).toBe(false);
  }
});

/* ── "More": the less-used pages, folded (owner-approved 2026-11-11) ─────── */

it('moving pages under "More" loses none: every team keeps every link it had', () => {
  pathname = '/team';
  for (const team of ['sales', 'procurement', 'accounts', 'operations', 'marketing', 'developer']) {
    const { visible, more } = menuParts(team, true, true);
    const hrefs = [...visible, ...more].map((l) => l.href);
    // "Service ratings" is the GTM head's only (owner's call, 2026-11-12).
    for (const href of TEAM_MORE_HREFS) {
      if (href === '/team/sales-ratings' && team !== 'sales') expect(hrefs).not.toContain(href);
      else expect(hrefs).toContain(href);
    }
    // Nothing shows twice.
    expect(new Set(hrefs).size).toBe(hrefs.length);
  }
});

it('on a page that lives under "More", it opens by itself and marks that page', () => {
  pathname = '/team/training';
  render(
    <TeamLayoutClient userName="Dev" team="developer" teamLabel="Developer" isHead={false}>
      <p>panel content</p>
    </TeamLayoutClient>,
  );
  expect(screen.getByRole('button', { name: 'More' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('link', { name: /^Training$/ })).toHaveAttribute('aria-current', 'page');
  // The top bar still names the page.
  expect(screen.getByRole('heading', { name: 'Training' })).toBeInTheDocument();
  pathname = '/team';
});

it('the HR team gets a link to the HR panel; other teams do not', () => {
  pathname = '/team';
  const { unmount } = render(<TeamLayoutClient userName="H" team="hr" teamLabel="HR" isHead={false}><p>x</p></TeamLayoutClient>);
  expect(screen.getByRole('link', { name: /HR panel/ })).toHaveAttribute('href', '/hr');
  unmount();
  shell(false);
  expect(screen.queryByRole('link', { name: /HR panel/ })).toBeNull();
});

it('Roav Points: GTM sees only "My Roav Points"; Accounts sees everyone\'s (view only); other teams neither', () => {
  pathname = '/team';
  const hrefs = (team: string, isHead = false, canSell = false) => menuLabels(team, isHead, canSell).map((l) => l.href);
  expect(menuLabels('accounts')).toContainEqual({ href: '/team/roav-points/all', label: 'Roav Points' });
  expect(hrefs('accounts')).not.toContain('/team/roav-points');
  expect(hrefs('sales', true, true)).toContain('/team/roav-points');
  expect(hrefs('sales')).toContain('/team/roav-points/calculator');
  expect(hrefs('accounts')).not.toContain('/team/roav-points/calculator');
  expect(hrefs('sales', true, true)).not.toContain('/team/roav-points/all');
  for (const team of ['procurement', 'operations', 'marketing', 'developer']) {
    expect(hrefs(team, true)).not.toEqual(expect.arrayContaining(['/team/roav-points/all']));
    expect(hrefs(team, true)).not.toEqual(expect.arrayContaining(['/team/roav-points']));
  }
});

it('"Extra payments received" (money paid outside the website) is on the accounts menu, not on sales or operations', () => {
  pathname = '/team';
  expect(menuLabels('accounts')).toContainEqual({ href: '/team/extra-received', label: 'Extra payments received' });
  for (const team of ['sales', 'operations', 'procurement']) {
    expect(menuLabels(team).map((l) => l.href)).not.toContain('/team/extra-received');
  }
});

/* ── Find a page: only ever the pages this person's role may open ────────── */

const find = (q: string) => {
  const box = screen.getByRole('searchbox', { name: 'Find a page in the menu' });
  // Focus opens the slim rail over the page, as hovering does.
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: q } });
  return within(screen.getByRole('navigation', { name: 'Panel menu' })).queryAllByRole('link').map((a) => a.getAttribute('href'));
};
const panel = (team: string, extra: { isHead?: boolean; canSell?: boolean } = {}) => render(
  <TeamLayoutClient userName="Kim" team={team} teamLabel={team} isHead={!!extra.isHead} canSell={extra.canSell}>
    <p>panel content</p>
  </TeamLayoutClient>,
);

it('every team panel has the "Find a page" box, and it finds pages folded under "More"', () => {
  for (const team of ['sales', 'procurement', 'accounts', 'operations', 'marketing', 'developer', 'hr']) {
    const { unmount } = panel(team);
    expect(find('help')[0]).toBe('/team/help');
    unmount();
  }
});

it('a GTM seller finds quotations; customer support and other teams find nothing for it', () => {
  let view = panel('sales', { canSell: true });
  expect(find('quotation')).toEqual(expect.arrayContaining(['/team/sales/new', '/team/sales/quotations']));
  view.unmount();
  for (const [team, extra] of [['sales', { canSell: false }], ['accounts', {}], ['operations', {}], ['procurement', {}]] as const) {
    view = panel(team, extra);
    expect(find('quotation')).toEqual([]);
    expect(screen.getByText(/No page matches/)).toBeInTheDocument();
    view.unmount();
  }
});

it('refunds and GST invoices are found by accounts only; HR pages only by the HR team', () => {
  let view = panel('accounts');
  expect(find('refund')).toEqual(expect.arrayContaining(['/team/refunds']));
  expect(find('gst')).toEqual(['/team/gst-invoices']);
  view.unmount();
  for (const team of ['sales', 'operations', 'marketing']) {
    view = panel(team, { canSell: true });
    expect(find('refunds')).not.toContain('/team/refunds');
    expect(find('gst')).toEqual([]);
    expect(find('salary')).toEqual([]);
    expect(find('attendance')).toEqual([]);
    view.unmount();
  }
  // HR's own panel link is only in the HR team's menu.
  view = panel('hr');
  expect(find('attendance')).toEqual(['/hr']);
  view.unmount();
});

it('the marketing head finds Customer decisions; a marketing member does not', () => {
  let view = panel('marketing', { isHead: true });
  expect(find('decisions')).toEqual(['/team/decisions']);
  view.unmount();
  view = panel('marketing');
  expect(find('decisions')).toEqual([]);
  expect(find('cupon')).toEqual(['/team/marketing/coupons', '/team/marketing/qr-campaigns']);
  view.unmount();
});

describe('feature switches', () => {
  it('a switched-off feature leaves the menu, and its page says it is unavailable', () => {
    mockFlags = { 'whatsapp-chats': false, 'sales-playbook': true };
    pathname = '/team/whatsapp-chats';
    shell(false);
    expect(screen.queryByRole('link', { name: /WhatsApp chats/ })).toBeNull();
    expect(screen.getByRole('link', { name: /Sales playbook/ })).toBeInTheDocument();
    expect(screen.getByText(/temporarily unavailable/)).toBeInTheDocument();
    expect(screen.queryByText('panel content')).toBeNull();
  });

  it('switches not loaded (or the server down) hide nothing', () => {
    pathname = '/team/whatsapp-chats';
    shell(false);
    expect(screen.getByRole('link', { name: /WhatsApp chats/ })).toBeInTheDocument();
    expect(screen.getByText('panel content')).toBeInTheDocument();
  });

  it('marks switched-off features on <html> so links elsewhere in the panel hide (globals.css)', () => {
    mockFlags = { 'whatsapp-chats': false, 'google-reviews': false, sprocket: true };
    pathname = '/team';
    shell(false);
    expect(document.documentElement.dataset.ffTeamOff).toBe('google-reviews whatsapp-chats');
  });

  it('nothing off → no marker on <html>', () => {
    mockFlags = { sprocket: true };
    pathname = '/team';
    shell(false);
    expect(document.documentElement.dataset.ffTeamOff).toBeUndefined();
  });
});

it.each([['/team/company-calendar', 'Company calendar'], ['/team/profile', 'My profile']])('%s, opened from outside the menu, still gets its own page title', (path, title) => {
  pathname = path;
  shell(false);
  expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'GTM Team' })).toBeNull();
});

it('the customers to call are on the GTM menu only once the life cycle is switched on', () => {
  mockFlags = { 'life-cycle': false };
  const { unmount } = shell(false);
  expect(screen.queryByRole('link', { name: /Customers to call/ })).toBeNull();
  unmount();
  mockFlags = { 'life-cycle': true };
  shell(false);
  expect(screen.getByRole('link', { name: /Customers to call/ })).toHaveAttribute('href', '/team/customer-calls');
});

it('the installer page is on the GTM menu only once the installer journey is switched on', () => {
  mockFlags = { 'installer-journey': false };
  const { unmount } = shell(false);
  expect(screen.queryByRole('link', { name: /Installer needed/ })).toBeNull();
  unmount();
  mockFlags = { 'installer-journey': true };
  shell(false);
  expect(screen.getByRole('link', { name: /Installer needed/ })).toHaveAttribute('href', '/team/installer-requests');
});
