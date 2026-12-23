/**
 * The Approvals tab: one section per kind the server returns, with its count and how long
 * the oldest has waited; kinds with work open, empty ones stay folded; nothing for this
 * person → a plain empty state. The lists inside are the existing ones (mocked here).
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ApprovalsHub, { waitedFor, type ApprovalSection } from './ApprovalsHub';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: jest.fn() } }));
jest.mock('@/components/payments/ApprovalsInbox', () => ({
  __esModule: true,
  PaymentApprovalsList: ({ focus }: { focus?: string | null }) => <p>payments list{focus ? ` focus ${focus}` : ''}</p>,
  SupplierCreditApprovalsList: () => <p>credit list</p>,
  SupplierChangeApprovalsList: () => <p>changes list</p>,
}));
jest.mock('@/components/payments/extras/ExtraChargesList', () => ({ __esModule: true, default: () => <p>extras list</p> }));
jest.mock('@/components/payments/payLater/SalesTypeChecks', () => ({ __esModule: true, default: ({ view }: { view: string }) => <p>sales type {view}</p> }));
jest.mock('@/components/staff/returns/ReturnsBoard', () => ({ __esModule: true, ReturnList: ({ queue }: { queue: string }) => <p>returns {queue}</p> }));
jest.mock('@/components/staff/work/WorkQueueList', () => ({ __esModule: true, default: ({ queue }: { queue: string }) => <p>work {queue}</p> }));
jest.mock('@/components/hr/LeaveInbox', () => ({ __esModule: true, default: () => <p>leave inbox</p> }));
jest.mock('@/components/hr/OvertimeQueue', () => ({ __esModule: true, default: () => <p>overtime queue</p> }));
jest.mock('./DiscountApprovalsList', () => ({ __esModule: true, default: ({ adminDecides }: { adminDecides?: boolean }) => <p>discounts {adminDecides ? 'admin' : 'head'}</p> }));
jest.mock('./PriceCorrectionQueue', () => ({ __esModule: true, default: () => <p>price corrections</p> }));

const HOUR = 3600_000;
const sec = (over: Partial<ApprovalSection>): ApprovalSection => ({
  key: 'payments', group: 'money', label: 'Payments & expenses', hint: 'hint', href: '/admin/approvals',
  count: 0, oldestAt: null, ...over,
});

function renderHub(sections: ApprovalSection[], props: { isAdmin?: boolean; focus?: string | null } = {}) {
  const total = sections.reduce((n, s) => n + (s.count || 0), 0);
  get.mockResolvedValue({ sections, total });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ApprovalsHub {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => get.mockReset());

it('shows a section per kind with its count, opens the ones with work, and links each to its page', async () => {
  renderHub([
    sec({ key: 'bank_transfers', label: 'Bank transfers to confirm', count: 2, oldestAt: new Date(Date.now() - 3 * 24 * HOUR).toISOString(), href: '/admin/bank-transfers' }),
    sec({ key: 'discounts', label: 'Discounts over 10%', count: 1, oldestAt: new Date(Date.now() - 2 * HOUR).toISOString() }),
    sec({ key: 'extra_charges', label: 'Extra charges', count: 0 }),
  ], { isAdmin: true });

  expect(await screen.findByRole('region', { name: 'Bank transfers to confirm' })).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/approvals/summary');
  expect(screen.getByText('3 waiting for a decision.')).toBeInTheDocument();
  expect(screen.getByText('oldest waiting 3 days')).toBeInTheDocument();
  expect(screen.getByText('oldest waiting 2 hours')).toBeInTheDocument();
  // Quick links to the kinds with work only.
  const nav = screen.getByRole('navigation', { name: 'Waiting by kind' });
  expect(nav).toHaveTextContent('Bank transfers to confirm · 2');
  expect(nav).not.toHaveTextContent('Extra charges');
  // Bank transfers have no embedded list: the open section links to the page.
  expect(screen.getByRole('link', { name: 'Open to decide (2)' })).toHaveAttribute('href', '/admin/bank-transfers');
  // Discounts embed the existing list, admin-mode.
  expect(screen.getByText('discounts admin')).toBeInTheDocument();
  // Empty kinds stay folded until opened.
  expect(screen.queryByText('extras list')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Extra charges/ }));
  expect(screen.getByText('extras list')).toBeInTheDocument();
});

it('opens the payments list on a linked payment (?focus=)', async () => {
  renderHub([sec({ key: 'payments', count: 0 })], { isAdmin: true, focus: 'p1' });
  expect(await screen.findByText('payments list focus p1')).toBeInTheDocument();
});

it('nothing this person may approve → a plain empty state', async () => {
  renderHub([]);
  expect(await screen.findByText(/There is nothing for you to approve/)).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Waiting by kind' })).toBeNull();
});

it('a Marketing head sees only the kinds the server sent, with heads’ lists inside', async () => {
  renderHub([
    sec({ key: 'customer_decisions', label: 'Customer decisions', count: null, href: '/team/decisions' }),
    sec({ key: 'leave', label: 'Leave requests', count: 1, oldestAt: new Date().toISOString(), href: '/team/approvals#leave' }),
  ]);
  expect(await screen.findByText('work decisions')).toBeInTheDocument();
  expect(screen.getByText('leave inbox')).toBeInTheDocument();
  expect(screen.queryByText(/Payments/)).toBeNull();
});

it('says when the summary cannot load', async () => {
  get.mockRejectedValue(new Error('boom'));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ApprovalsHub /></QueryClientProvider>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the approvals');
});

describe('waitedFor', () => {
  const now = Date.UTC(2026, 11, 12, 12);
  it.each([
    [now - 30_000, 'a minute'],
    [now - 45 * 60_000, '45 minutes'],
    [now - HOUR, '1 hour'],
    [now - 5 * HOUR, '5 hours'],
    [now - 24 * HOUR, '1 day'],
    [now - 10 * 24 * HOUR, '10 days'],
  ])('%s → %s', (t, want) => expect(waitedFor(new Date(t).toISOString(), now)).toBe(want));
  it('no date → null', () => expect(waitedFor(null, now)).toBeNull());
});

it('a kind decided only on this page has no "Open page" link back to itself', async () => {
  renderHub([
    sec({ key: 'price_corrections', label: 'Price corrections', count: 1, href: '/team/approvals' }),
    sec({ key: 'payments', label: 'Payments & expenses', count: 1, href: '/team/payments?status=to_approve' }),
  ], { isAdmin: false });
  expect(await screen.findByRole('region', { name: 'Price corrections' })).toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: /Open page/ }).map((a) => a.getAttribute('href'))).toEqual(['/team/payments?status=to_approve']);
});
