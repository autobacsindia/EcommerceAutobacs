/**
 * The Procurement head's "All payments": what it asks the server for, what a row and the
 * detail show, and that another team's payment offers nothing to press.
 */
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PaymentRequestList from './PaymentRequestList';
import PaymentRequestDetail from './PaymentRequestDetail';
import { paymentTimeline } from './PaymentHistory';
import type { PaymentRequest } from './api';
import { addressBar } from '@/test-utils/addressBarMock';

jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ user: { role: 'staff', staff: { team: 'procurement', isHead: true, active: true } } }),
}));
const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: jest.fn() } }));

const pr = (over: Partial<PaymentRequest> = {}): PaymentRequest => ({
  id: 'r1', number: 'PR-0007', kind: 'expense', status: 'paid', statusLabel: 'Paid',
  team: 'operations', teamLabel: 'Operations', requestedBy: 'Omar', amount: 1300, category: 'fuel', categoryLabel: 'Fuel', description: '',
  payee: { name: 'ARB Supplies', method: 'bank', accountNumber: 'XXXXXXXX9012' }, order: null, itemNames: [], customer: null, closedBy: '',
  files: [{ id: 'f1', kind: 'proof', name: 'p.jpg', contentType: 'image/jpeg', bytes: 1 }], decisionNote: '', createdAt: '2026-12-10T05:00:00Z',
  payment: { method: 'bank', reference: 'UTR99', paidAt: '2026-12-12T05:00:00Z', transactionAt: '2026-12-12T04:00:00Z', paidByName: 'Owner' },
  history: [
    { at: '2026-12-10T05:00:00Z', byName: 'Omar', role: 'operations', action: 'submitted', note: '' },
    { at: '2026-12-10T06:00:00.004Z', byName: 'Omar', role: 'operations', action: 'edited', note: 'Wrong total — Amount: ₹1,250 → ₹1,300' },
    { at: '2026-12-11T05:00:00Z', byName: 'Anu', role: 'accounts', action: 'approved', note: '' },
    { at: '2026-12-12T05:00:00Z', byName: 'Owner', role: 'admin', action: 'paid', note: 'BANK UTR99' },
  ],
  edits: [{ at: '2026-12-10T06:00:00Z', byName: 'Omar', role: 'operations', reason: 'Wrong total', fromStatus: 'submitted', changes: [{ field: 'Amount', from: '₹1,250', to: '₹1,300' }] }],
  viewOnly: true,
  can: { approve: false, decline: false, pay: false, hold: false, cancel: false },
  ...over,
});
const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
beforeEach(() => { addressBar.reset('/team/payments'); get.mockReset(); });

it('asks for every team, and a row says who approved and who paid', async () => {
  get.mockImplementation((url: string) => Promise.resolve(url.includes('filter-options')
    ? { categories: [], people: [] }
    : { requests: [pr({ approval: { byName: 'Anu', at: '2026-12-11T05:00:00Z' } })], nextCursor: null, summary: { count: 1, total: 1300, capped: false } }));
  wrap(<PaymentRequestList everyTeam initial="all" filters={[{ value: 'all', label: 'All' }]} teams={[{ value: 'operations', label: 'Operations' }]} />);
  expect(await screen.findByText(/Approved by Anu, .* · Paid by Owner, /)).toBeInTheDocument();
  const urls = get.mock.calls.map((c) => String(c[0]));
  expect(urls).toContain('/payment-requests?scope=all');
  expect(urls).toContain('/payment-requests/filter-options?scope=all');
  expect(screen.queryByRole('button', { name: /Add payment/ })).not.toBeInTheDocument();
});

it('the detail says it is view only, offers no action, and shows one history with old and new values', async () => {
  get.mockResolvedValue({ request: pr() });
  wrap(<PaymentRequestDetail id="r1" onClose={() => {}} />);
  expect(await screen.findByText(/View only — this payment belongs to Operations/)).toBeInTheDocument();
  expect(screen.getByText(/XXXXXXXX9012/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Payment screenshot/ })).toHaveAttribute('href', '/api/v1/payment-requests/r1/files/f1');
  const names = screen.getAllByRole('button').map((b) => b.textContent || b.getAttribute('aria-label'));
  expect(names.join(' ')).not.toMatch(/Approve|Decline|hold|Record payment|Cancel|Edit |Link|import/i);
  const items = within(screen.getByText('History').parentElement as HTMLElement).getAllByRole('listitem').map((x) => x.textContent);
  expect(items.find((x) => x?.startsWith('Edited'))).toMatch(/“Wrong total”Amount: ₹1,250 → ₹1,300/);
});

describe('paymentTimeline', () => {
  it('oldest first, an edit once with its values', () => {
    const t = paymentTimeline(pr({ history: [...pr().history].reverse() }));
    expect(t.map((h) => h.action)).toEqual(['submitted', 'edited', 'approved', 'paid']);
    expect(t[1].edit?.changes).toHaveLength(1);
  });
  it('keeps an edit with no history line, and a link change with no values', () => {
    const r = pr();
    const t = paymentTimeline({ edits: r.edits, history: [r.history[0], { ...r.history[1], note: 'linked to order #ABC' }] });
    expect(t.map((h) => [h.action, h.note, Boolean(h.edit)])).toEqual([
      ['submitted', '', false], ['edited', 'Wrong total', true], ['edited', 'linked to order #ABC', false],
    ]);
  });
});
