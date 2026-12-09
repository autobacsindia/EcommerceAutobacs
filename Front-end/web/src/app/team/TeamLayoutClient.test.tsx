/**
 * The team panel shell: company accounts (password managed by the admin) get no
 * "Change password" link; staff on their own email do. No one is ever locked
 * out of the panel to change a password.
 */
import { fireEvent, render, screen } from '@testing-library/react';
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
jest.mock('@/components/tasks/lateDates', () => ({ LateTasksPrompt: () => null }));
jest.mock('@/components/calls/CallProvider', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/incentives/ChampionBanner', () => ({ __esModule: true, default: () => null }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));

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

it('the other teams\' menus are exactly as before the Refunds change, with the less-used pages under "More"', () => {
  pathname = '/team';
  const MORE = ['Lessons', 'Training', 'Handover', 'Past members', 'My team', 'Help'];
  const parts = (team: string, isHead = false, canSell = false) => {
    const { visible, more } = menuParts(team, isHead, canSell);
    // Same "More" for every team, in the same order. Only the GTM head also
    // gets the customer service ratings there (read only).
    const expected = isHead && team === 'sales' ? [...MORE.slice(0, 4), 'Service ratings', ...MORE.slice(4)] : MORE;
    expect(more.map((l) => l.label)).toEqual(expected);
    return visible.map((l) => l.label);
  };
  expect(parts('sales', false, true)).toEqual(['Team chat', 'Sprocket', 'Tasks', 'My delays', 'Hot soup', 'Problems', 'Website leads', 'Meta leads', 'WhatsApp chats', 'Sales playbook', 'New quotation', 'Payment first', 'Quotations', 'My orders', 'Customer decisions', 'Returns', 'Bank transfers', 'Extra charges', 'Past sales', 'Payments', 'My Roav Points', 'Google reviews']);
  expect(parts('sales', true, true)).toEqual(['Team chat', 'Sprocket', 'Tasks', 'My delays', 'Hot soup', 'Problems', 'Website leads', 'Meta leads', 'WhatsApp chats', 'Sales playbook', 'New quotation', 'Payment first', 'Quotations', 'Team orders', 'Customer decisions', 'Order processing', 'Delivered', 'Returns', 'Bank transfers', 'Extra charges', 'B2B / B2C · Pay later', 'Past sales', 'Payments', 'My Roav Points', 'Google reviews']);
  expect(parts('sales', false, false)).toEqual(['Team chat', 'Sprocket', 'Tasks', 'My delays', 'Hot soup', 'Problems', 'Website leads', 'Meta leads', 'WhatsApp chats', 'Sales playbook', 'Payments', 'My Roav Points', 'Google reviews']);
  expect(parts('procurement')).toEqual(['Team chat', 'Sprocket', 'Tasks', 'My delays', 'Hot soup', 'Problems', 'Orders', 'Deliveries', 'Delivered', 'Returns', 'Payments', 'Suppliers', 'Supplier partners', 'Supplier enquiries', 'Price calculator', 'Shipping calculator', 'Delivery fees']);
  expect(parts('operations')).toEqual(['Team chat', 'Sprocket', 'Tasks', 'My delays', 'Hot soup', 'Problems', 'Deliveries', 'Order processing', 'Delivered', 'Returns', 'Payments']);
  // Developer (DevOps) and marketing gained "Website errors" (customer-facing errors).
  expect(parts('developer')).toEqual(['Team chat', 'Sprocket', 'Tasks', 'My delays', 'Hot soup', 'Problems', 'Website errors', 'Payments']);
  expect(parts('marketing')).toEqual(['Team chat', 'Sprocket', 'Tasks', 'My delays', 'Hot soup', 'Problems', 'Products', 'Brands', 'Categories', 'Vehicles', 'Orders', 'Extra payments received', 'Blog & media', 'Page SEO', 'Coupons', 'Campaigns', 'Spin to win', 'Promo banners', 'Festival theme', 'Leads', 'Consultations', 'Messages sent to customers', 'Website errors', 'Payments']);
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
