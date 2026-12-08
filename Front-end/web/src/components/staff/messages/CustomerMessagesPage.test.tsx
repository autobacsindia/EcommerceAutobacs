import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import AuthContext from '@/context/AuthContext';
import CustomerMessagesPage, { periodParams } from './CustomerMessagesPage';

/**
 * "Messages sent to customers": shows what the API recorded (never a guess), in plain
 * words, opens on today, and turns each filter into the API's own parameters.
 */

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
let search = '';
const replace = jest.fn((url: string) => { search = url.includes('?') ? url.split('?')[1] : ''; });
jest.mock('next/navigation', () => ({
  usePathname: () => '/admin/customer-messages',
  useRouter: () => ({ replace, push: jest.fn() }),
  useSearchParams: () => new URLSearchParams(search),
}));

const api = apiClient as unknown as { get: jest.Mock };

const sent = {
  id: 'm1', at: '2026-12-07T05:00:00Z', channel: 'email', type: 'order_shipped', typeLabel: 'Shipped', status: 'sent',
  delivery: null, reason: null, detail: null, attempts: 1, to: 'asha@example.com', about: 'Your order has shipped',
  customer: { id: 'u1', name: 'Asha K', email: 'asha@example.com', phone: '+919876543210' },
  order: { id: '65a1b2c3d4e5f60718293a4b', ref: 'AB-18293A4B' },
};
const failed = {
  ...sent, id: 'm2', channel: 'whatsapp', status: 'failed', about: 'order_shipped_v2', attempts: 5,
  reason: 'The message template was refused (not approved, or its name is wrong).', detail: 'Template not approved',
};
const skipped = {
  ...sent, id: 'm3', channel: 'whatsapp', status: 'skipped', typeLabel: 'Order confirmed', about: 'order_confirmed_v1', order: null,
  reason: 'Customer did not agree to WhatsApp updates for this order', customer: { id: null, name: null, email: null, phone: null },
};
const firstPage = {
  messages: [failed, sent, skipped], nextCursor: 'CUR2',
  counts: { sent: 1, failed: 1, skipped: 1, retrying: 0, test: 0, total: 3 },
  historyFrom: { email: '2026-12-08T04:00:00Z', whatsapp: '2026-11-28T04:00:00Z' }, historyDays: 90,
  types: [{ value: 'order_shipped', label: 'Shipped' }, { value: 'welcome', label: 'Welcome' }],
};

const admin = { user: { role: 'admin' } } as never;
function renderPage(auth = admin) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <AuthContext.Provider value={auth}>
      <QueryClientProvider client={client}><CustomerMessagesPage /></QueryClientProvider>
    </AuthContext.Provider>,
  );
}
const lastUrl = () => api.get.mock.calls[api.get.mock.calls.length - 1][0] as string;
const queryOf = (url: string) => Object.fromEntries(new URLSearchParams(url.split('?')[1]));

beforeEach(() => { api.get.mockReset(); replace.mockClear(); search = ''; api.get.mockResolvedValue(firstPage); });

it('opens on today and shows each message: sent, failed with the reason, not sent with the reason', async () => {
  renderPage();
  expect(await screen.findByText('Your order has shipped')).toBeInTheDocument();
  const q = queryOf(lastUrl());
  expect(Object.keys(q)).toEqual(['day']);
  expect(q.day).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  expect(screen.getByText('The message template was refused (not approved, or its name is wrong).')).toBeInTheDocument();
  expect(screen.getByText('Provider said: Template not approved')).toBeInTheDocument();
  expect(screen.getByText('Tried 5 times')).toBeInTheDocument();
  expect(screen.getByText('Customer did not agree to WhatsApp updates for this order')).toBeInTheDocument();
  expect(screen.getByText('Name not recorded')).toBeInTheDocument();
});

it('shows the counts and says from when history exists', async () => {
  renderPage();
  await screen.findByText('Your order has shipped');
  for (const label of ['Sent', 'Failed', 'Not sent', 'All messages']) {
    expect(screen.getByRole('button', { name: new RegExp(`^${label}\\s*\\d`) })).toBeInTheDocument();
  }
  const note = screen.getByRole('note');
  expect(note).toHaveTextContent('Email history starts on');
  expect(note).toHaveTextContent('WhatsApp history starts on');
  expect(note).toHaveTextContent('were not recorded');
  expect(note).toHaveTextContent('90 days');
});

it('says so plainly when a channel has no history yet', async () => {
  api.get.mockResolvedValue({ ...firstPage, messages: [], nextCursor: null, historyFrom: { email: null, whatsapp: null } });
  renderPage();
  expect(await screen.findByText(/No email has been recorded yet/)).toBeInTheDocument();
  expect(screen.getByText('No messages match these filters.')).toBeInTheDocument();
});

it('admin: the customer and the order number open their pages', async () => {
  renderPage();
  await screen.findByText('Your order has shipped');
  expect(screen.getAllByRole('link', { name: 'AB-18293A4B' })[0]).toHaveAttribute('href', '/admin/orders/65a1b2c3d4e5f60718293a4b');
  expect(screen.getAllByRole('link', { name: 'Asha K' })[0]).toHaveAttribute('href', '/admin/users?search=asha%40example.com');
});

it('marketing: the order opens in the marketing panel; the customer is plain text (no customer page there)', async () => {
  renderPage({ user: { role: 'staff', staff: { team: 'marketing' } } } as never);
  await screen.findByText('Your order has shipped');
  expect(screen.getAllByRole('link', { name: 'AB-18293A4B' })[0]).toHaveAttribute('href', '/team/marketing/orders/65a1b2c3d4e5f60718293a4b');
  expect(screen.queryByRole('link', { name: 'Asha K' })).toBeNull();
  expect(screen.getAllByText('Asha K').length).toBeGreaterThan(0);
});

it('"Failed today" asks for today + failed, and says so when nothing failed', async () => {
  const view = renderPage();
  await screen.findByText('Your order has shipped');
  api.get.mockResolvedValue({ ...firstPage, messages: [], nextCursor: null });
  fireEvent.click(screen.getByRole('button', { name: 'Failed today' }));
  expect(replace).toHaveBeenLastCalledWith('/admin/customer-messages?status=failed', { scroll: false });
  view.unmount();
  renderPage();
  expect(await screen.findByText(/Nothing failed today/)).toBeInTheDocument();
  expect(queryOf(lastUrl())).toMatchObject({ status: 'failed' });
  expect(queryOf(lastUrl()).day).toBeTruthy();
});

it('every filter in the address reaches the API', async () => {
  search = 'when=month&month=2026-11&channel=whatsapp&status=skipped&type=welcome&q=asha&order=AB-18293A4B&sort=oldest';
  renderPage();
  await screen.findByText('Your order has shipped');
  expect(queryOf(lastUrl())).toEqual({
    month: '2026-11', channel: 'whatsapp', status: 'skipped', type: 'welcome', q: 'asha', order: 'AB-18293A4B', sort: 'oldest',
  });
});

it('Next page sends the cursor the server gave; Previous page goes back to the first', async () => {
  renderPage();
  await screen.findByText('Your order has shipped');
  expect(screen.getByRole('button', { name: /Previous page/ })).toBeDisabled();
  api.get.mockResolvedValue({ messages: [sent], nextCursor: null });
  fireEvent.click(screen.getByRole('button', { name: /Next page/ }));
  await waitFor(() => expect(queryOf(lastUrl()).cursor).toBe('CUR2'));
  await waitFor(() => expect(screen.getByRole('button', { name: /Next page/ })).toBeDisabled());
  // The counts came with the first page and stay while paging.
  expect(screen.getByRole('button', { name: /^All messages/ })).toHaveTextContent('3');
  fireEvent.click(screen.getByRole('button', { name: /Previous page/ }));
  await waitFor(() => expect(queryOf(lastUrl()).cursor).toBeUndefined());
});

it('shows the server error instead of an empty "all fine" list', async () => {
  api.get.mockRejectedValue(new Error('Not authorized'));
  renderPage();
  expect(await screen.findByRole('alert')).toHaveTextContent('Not authorized');
  expect(screen.queryByText(/No messages match/)).toBeNull();
});

describe('periodParams (India time)', () => {
  const v = { when: 'today', day: '', month: '', from: '', to: '' };
  // 7 Dec 2026, 20:00 UTC = 8 Dec, 01:30 in India.
  const now = Date.UTC(2026, 11, 7, 20, 0, 0);
  it('today / yesterday / last 7 days / this month use the India day', () => {
    expect(periodParams(v, now)).toEqual({ day: '2026-12-08' });
    expect(periodParams({ ...v, when: 'yesterday' }, now)).toEqual({ day: '2026-12-07' });
    expect(periodParams({ ...v, when: '7d' }, now)).toEqual({ from: '2026-12-02', to: '2026-12-08' });
    expect(periodParams({ ...v, when: 'this-month' }, now)).toEqual({ month: '2026-12' });
    expect(periodParams({ ...v, when: 'all' }, now)).toEqual({});
  });
  it('picked day, month and range pass through; an empty pick is no filter', () => {
    expect(periodParams({ ...v, when: 'day', day: '2026-11-30' }, now)).toEqual({ day: '2026-11-30' });
    expect(periodParams({ ...v, when: 'month', month: '2026-11' }, now)).toEqual({ month: '2026-11' });
    expect(periodParams({ ...v, when: 'range', from: '2026-11-01' }, now)).toEqual({ from: '2026-11-01' });
    expect(periodParams({ ...v, when: 'day' }, now)).toEqual({});
  });
});
