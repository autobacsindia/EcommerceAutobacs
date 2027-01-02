/**
 * Admin shell: the menu groups open on the page you are on, the header counters
 * still drill into Orders, and chat / bell stay one click away.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import AdminLayoutClient from './AdminLayoutClient';

let pathname = '/admin/orders/abc123';
jest.mock('next/navigation', () => ({ usePathname: () => pathname, useRouter: () => ({ push: jest.fn() }) }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));
jest.mock('@/hooks/queries/useAdminStats', () => ({
  useAdminStats: () => ({
    isError: false,
    stats: {
      pendingOrders: 37, totalRevenue: 428950,
      revenuePeriod: { label: 'FY 2026-27', startDate: '2026-04-01' },
      filters: { pendingOrders: ['processing', 'shipped'], totalRevenue: ['processing', 'shipped', 'delivered'] },
      companyRevenue: {
        total: 14078723, zoho: 11364097, zohoExGst: 9636000, panelNotInZoho: 2714626, creditNotes: 827599, basis: 'incl_gst',
        period: { kind: 'fy', label: 'FY 26-27', startDate: '2026-04-01' }, needsCheck: { count: 3, total: 120000 },
      },
      sales: { total: 306, website: { total: 74, delivered: 35, shipped: 30, processing: 9 }, zoho: 232, zohoCancelled: 12, fyLabel: 'FY 26-27' },
    },
  }),
}));
let authUser: { _id: string } | null = null;
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: authUser }) }));
jest.mock('@/hooks/queries/useTeamChat', () => ({ useChatUnreadTotal: () => 2, useCanChat: () => false }));
jest.mock('@/components/notifications/NotificationBell', () => ({ __esModule: true, default: () => <button type="button">Notifications</button> }));
// Calls have their own tests (components/calls); here they are just a pass-through wrapper.
jest.mock('@/components/notifications/NewWorkPopup', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/notifications/LiveWorkSync', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/notifications/EmailOutageBanner', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/calls/CallProvider', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('@/components/notifications/PushPrompt', () => ({ __esModule: true, default: () => null }));

const mockWaiting = jest.fn((enabled: boolean) => (enabled ? 3 : undefined));
jest.mock('@/components/hr/useHrWaiting', () => ({ useHrWaiting: (enabled: boolean) => mockWaiting(enabled) }));

const shell = () => render(<AdminLayoutClient userName="Autobacs India"><p>page</p></AdminLayoutClient>);
const menu = () => document.getElementById('panel-menu')!;

// The menu groups are checked with the menu pinned open (full sidebar).
beforeEach(() => { pathname = '/admin/orders/abc123'; authUser = null; localStorage.setItem('panel-rail-pinned', '1'); });
afterEach(() => localStorage.clear());

it('every admin page gets the hover menu (icon strip), not just Tasks; Tasks alone keeps the tight page', () => {
  localStorage.clear();
  for (const path of ['/admin', '/admin/orders/abc123', '/admin/chat', '/admin/tasks']) {
    pathname = path;
    const { unmount } = shell();
    expect(menu()).toHaveAttribute('data-rail', 'rail');
    // The strip still names every link, so it works with a screen reader.
    expect(screen.getByRole('link', { name: /^Brands$/ })).toBeInTheDocument();
    expect(screen.getByRole('main').className).toContain(path === '/admin/tasks' ? 'md:p-5' : 'lg:p-8');
    unmount();
  }
});

it('lights the parent menu item on a detail page and titles the page with it', () => {
  shell();
  expect(screen.getByRole('link', { name: /^Orders$/ })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('heading', { name: 'Orders' })).toBeInTheDocument();
  // The group holding the current page is open; the others are folded.
  expect(screen.getByRole('button', { name: 'Orders & customers' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: 'Products & catalog' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('link', { name: /^Brands$/ })).toBeNull();
});

it('/admin/dashboard (where /admin redirects) lights Dashboard; a page outside the menu lights nothing', () => {
  pathname = '/admin/dashboard';
  const { unmount } = shell();
  expect(screen.getByRole('link', { name: /^Dashboard$/ })).toHaveAttribute('aria-current', 'page');
  unmount();
  pathname = '/admin/profile';
  shell();
  expect(screen.getByRole('link', { name: /^Dashboard$/ })).not.toHaveAttribute('aria-current');
});

it('the everyday pages are always in the menu; a folded group says what is inside and opens on click', () => {
  pathname = '/admin';
  shell();
  for (const [name, href] of [['Dashboard', '/admin'], ['Company overview', '/admin/overview'], ['Find by ID', '/admin/lookup'], ['Tasks', '/admin/tasks']]) {
    expect(screen.getByRole('link', { name: new RegExp(`^${name}$`) })).toHaveAttribute('href', href);
  }
  const catalog = screen.getByRole('button', { name: 'Products & catalog' });
  expect(catalog).toHaveTextContent('Products, brands, vehicles');
  fireEvent.click(catalog);
  expect(catalog).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('link', { name: /^Brands$/ })).toHaveAttribute('href', '/admin/brands');
});

it('there is no "More" button: Lessons, Training, Handover and Past members live under Team', () => {
  pathname = '/admin/handover/abc';
  shell();
  expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Team' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('link', { name: /^Handover$/ })).toHaveAttribute('aria-current', 'page');
  for (const [name, href] of [['Lessons', '/admin/lessons'], ['Training', '/admin/training'], ['Past members', '/admin/past-members']]) {
    expect(screen.getByRole('link', { name: new RegExp(`^${name}$`) })).toHaveAttribute('href', href);
  }
});

it('the header no longer shows company revenue or sales (they live in Analytics); website and chat stay', () => {
  shell();
  expect(screen.queryByRole('link', { name: /Revenue \(FY/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /Sales \(FY/ })).toBeNull();
  expect(screen.queryByText('₹1.40 Cr')).toBeNull();
  expect(screen.queryByRole('link', { name: /Pending orders/ })).toBeNull();
  const site = screen.getByRole('link', { name: /View website/ });
  expect(site).toHaveAttribute('href', '/');
  // A new tab: the admin keeps their place in the panel.
  expect(site).toHaveAttribute('target', '_blank');
  expect(site).toHaveAttribute('rel', expect.stringContaining('noopener'));
  expect(screen.getByRole('link', { name: /^Chat/ })).toHaveAttribute('href', '/admin/chat');
  // The Team Chat badge is still in the menu.
  expect(screen.getByRole('link', { name: /^Team Chat/ })).toHaveTextContent('2');
  expect(screen.getAllByLabelText('2 unread').length).toBeGreaterThanOrEqual(2);
});

/* ── Remembered groups ──────────────────────────────────────────────────── */

it('remembers the groups a viewer opened, per viewer, but not the auto-opened current group', () => {
  authUser = { _id: 'u1' };
  pathname = '/admin';
  const first = shell();
  fireEvent.click(screen.getByRole('button', { name: 'Money' }));
  first.unmount();
  expect(JSON.parse(localStorage.getItem('admin-nav-open:u1')!)).toEqual({ money: true });

  shell();
  expect(screen.getByRole('button', { name: 'Money' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('link', { name: /^Margins$/ })).toHaveAttribute('href', '/admin/margins');
  cleanup();

  // Someone else on the same browser starts folded.
  authUser = { _id: 'u2' };
  shell();
  expect(screen.getByRole('button', { name: 'Money' })).toHaveAttribute('aria-expanded', 'false');
});

it('broken or blocked storage never breaks the menu', () => {
  authUser = { _id: 'u1' };
  localStorage.setItem('admin-nav-open:u1', '{not json');
  pathname = '/admin';
  const spy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('QuotaExceeded'); });
  try {
    shell();
    const money = screen.getByRole('button', { name: 'Money' });
    expect(money).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(money);
    expect(money).toHaveAttribute('aria-expanded', 'true');
  } finally {
    spy.mockRestore();
  }
});

/* ── Find a page ────────────────────────────────────────────────────────── */

it('"Find a page" filters every link by name, old name or plain word, and says which group it is in', () => {
  pathname = '/admin';
  shell();
  const box = screen.getByRole('searchbox', { name: 'Find a page in the menu' });
  fireEvent.change(box, { target: { value: 'margin' } });
  expect(screen.getByRole('link', { name: /^Margins$/ })).toHaveAttribute('href', '/admin/margins');
  expect(screen.getByText('in Money')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /^Dashboard$/ })).toBeNull();

  // The old label still finds the page.
  fireEvent.change(box, { target: { value: 'inbox' } });
  expect(screen.getByRole('link', { name: /^Customer messages$/ })).toHaveAttribute('href', '/admin/support');

  fireEvent.change(box, { target: { value: 'zzzz' } });
  expect(screen.getByText(/No page matches/)).toBeInTheDocument();

  // Escape clears it and the grouped menu comes back.
  fireEvent.keyDown(box, { key: 'Escape' });
  expect(box).toHaveValue('');
  expect(screen.getByRole('link', { name: /^Dashboard$/ })).toBeInTheDocument();
});

it.each([['/admin/company-calendar', 'Company calendar'], ['/admin/profile', 'My profile']])('titles %s, which opens from outside the menu', (path, title) => {
  pathname = path;
  shell();
  expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
});

it('HR has its own section: it opens on an HR page, lights that page, and shows what is waiting only while open', () => {
  pathname = '/admin';
  const first = shell();
  expect(screen.getByRole('button', { name: 'HR' })).toHaveAttribute('aria-expanded', 'false');
  expect(mockWaiting).toHaveBeenLastCalledWith(false); // nothing is fetched, and no HR number nags the admin
  first.unmount();

  pathname = '/hr/employees/e1';
  shell();
  expect(screen.getByRole('button', { name: 'HR' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('link', { name: /^Employees$/ })).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('link', { name: /^Today's attendance$/ })).not.toHaveAttribute('aria-current');
  expect(screen.getByRole('link', { name: /^Leave requests/ })).toHaveTextContent('3');
  expect(screen.getByRole('heading', { name: 'Employees' })).toBeInTheDocument();
});
