/**
 * Regression: the sidebar's "waiting" badge and the Leave requests page both read
 * the leave inbox. They once shared a cache key, so the page's infinite query
 * found the badge's plain page in the cache (or the other way round) and the
 * /hr/leave screen crashed. Both now render together.
 */
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import HrLayoutClient from './HrLayoutClient';
import { HR_NAV, HR_NAV_GROUPS } from './hrNav';
import LeaveInbox from './LeaveInbox';

const leaveInbox = jest.fn();
const earlyLeaveInbox = jest.fn();
jest.mock('@/lib/hr/api', () => ({ hrApi: { leaveInbox: (...a: unknown[]) => leaveInbox(...a), earlyLeaveInbox: (...a: unknown[]) => earlyLeaveInbox(...a), decideLeave: jest.fn() } }));
let mockPath = '/hr/leave';
jest.mock('next/navigation', () => ({ usePathname: () => mockPath, useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ logout: jest.fn(), user: { name: 'HR Person' } }) }));
jest.mock('@/components/panel/ViewWebsiteLink', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/panel/PanelShell', () => ({
  __esModule: true,
  default: ({ sections, heading, children }: { heading: React.ReactNode; sections: { items: { href: string; label: string; count?: number; active: boolean }[] }[]; children: React.ReactNode }) => (
    <div>
      {heading}
      <nav>{sections.flatMap((section) => section.items).map((i) => <a key={i.href} href={i.href} aria-current={i.active ? 'page' : undefined}>{i.label}{i.count ? ` (${i.count})` : ''}</a>)}</nav>
      {children}
    </div>
  ),
}));

const req = {
  id: 'L1', employee: 'E1', employeeName: 'Test Person', leaveType: 'T', leaveTypeName: 'Casual', from: '2026-12-04', to: '2026-12-04',
  firstHalfOnly: false, secondHalfOnly: false, halfDays: 2, paid: true, reason: 'x', status: 'pending_hr', decisions: [], rev: 1, createdAt: '',
};

it('renders the leave page inside the panel with the waiting badge, without crashing', async () => {
  leaveInbox.mockResolvedValue({ items: [req], nextCursor: null });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <HrLayoutClient userName="HR"><LeaveInbox /></HrLayoutClient>
    </QueryClientProvider>,
  );
  expect(await screen.findByText('Test Person')).toBeTruthy();
  expect(await screen.findByRole('link', { name: 'Leave requests (1)' })).toHaveAttribute('aria-current', 'page');
});

it('lists the HR screens by how often they are opened: daily work, people and pay, set-up', () => {
  expect(HR_NAV_GROUPS.map((g) => [g.title, g.items.map((n) => n.href)])).toEqual([
    ['Every day', ['/hr', '/hr/leave', '/hr/fixes', '/hr/reasons', '/hr/late-early', '/hr/workflows']],
    ['People & pay', ['/hr/employees', '/hr/logins', '/hr/payroll', '/hr/announcements', '/hr/careers', '/hr/history']],
    ['Setup', ['/hr/leave-types', '/hr/holidays', '/hr/rules', '/hr/settings']],
  ]);
});

it('grouping the HR menu loses and adds no screen', () => {
  // The flat menu before the grouping (minus Overtime approvals, removed 2026-12-29).
  const before = ['/hr', '/hr/employees', '/hr/leave', '/hr/leave-types', '/hr/late-early', '/hr/workflows', '/hr/reasons', '/hr/payroll', '/hr/rules', '/hr/settings', '/hr/careers',
    // Added 2026-12-20: fix-a-day requests + held clock-ins, which only the app could decide.
    '/hr/fixes',
    // Added 2026-12-20: holidays, which only the app could manage.
    '/hr/holidays'];
  const now = HR_NAV.map((n) => n.href);
  // Added since: Announcements (2026-12-20), HR history and Logins (2027-01-02).
  expect([...now].sort()).toEqual([...before, '/hr/announcements', '/hr/history', '/hr/logins'].sort());
  expect(new Set(now).size).toBe(now.length);
});

it('marks Careers active on the applications sub-page', async () => {
  leaveInbox.mockResolvedValue({ items: [], nextCursor: null });
  mockPath = '/hr/careers/applications';
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <HrLayoutClient userName="HR"><p>child</p></HrLayoutClient>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('link', { name: 'Careers' })).toHaveAttribute('aria-current', 'page');
});

it('titles the company calendar, which opens from the top bar and not the menu', () => {
  mockPath = '/hr/calendar';
  leaveInbox.mockResolvedValue({ items: [], nextCursor: null });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <HrLayoutClient userName="HR"><p>page</p></HrLayoutClient>
    </QueryClientProvider>,
  );
  expect(screen.getByRole('heading', { name: 'Company calendar' })).toBeTruthy();
});

it('the waiting number counts leave early requests too', async () => {
  leaveInbox.mockResolvedValue({ items: [req], nextCursor: null });
  earlyLeaveInbox.mockResolvedValue({ items: [{ id: 'EL1' }, { id: 'EL2' }], nextCursor: null });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <HrLayoutClient userName="HR"><p>page</p></HrLayoutClient>
    </QueryClientProvider>,
  );
  expect(await screen.findByText(/\(3\)$/)).toBeTruthy();
});
