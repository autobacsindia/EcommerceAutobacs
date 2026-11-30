/**
 * Accounts' customer screen — business (B2B) / personal (B2C), owner 2026-11-30.
 * The server enforces every rule; on screen:
 *   - the list comes from /staff/customers, keyset "Load more" with the cursor
 *   - search + filter go to the server (not filtered in the browser)
 *   - switching needs a reason, sends the type it showed (expectedType) for the 409 guard
 *   - a bad GSTIN is caught before sending; the server's refusal is shown as-is
 *   - the history shows who / when / old → new / why
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CustomerAccounts, { type CustomerRow } from './CustomerAccounts';

const get = jest.fn();
const put = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a) },
}));

const wrap = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <CustomerAccounts />
  </QueryClientProvider>,
);

const row = (over: Partial<CustomerRow> = {}): CustomerRow => ({
  id: 'u1', name: 'Rohit Shah', email: 'rohit@example.com', phone: '9820917286', isGuest: false,
  createdAt: '2026-11-01T00:00:00.000Z', accountType: 'individual', accountTypePending: false,
  business: null, likelyBusiness: false, ...over,
});

beforeEach(() => { get.mockReset(); put.mockReset(); });

it('lists customers and pages with the server cursor', async () => {
  get.mockImplementation(async (url: string) => (url.includes('cursor=c1')
    ? { customers: [row({ id: 'u2', name: 'Second Page' })], nextCursor: null }
    : { customers: [row()], nextCursor: 'c1' }));
  wrap();
  expect(await screen.findByText('Rohit Shah')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
  expect(await screen.findByText('Second Page')).toBeInTheDocument();
  expect(get).toHaveBeenLastCalledWith('/staff/customers?filter=all&cursor=c1');
  expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
});

it('search and filter are asked of the server', async () => {
  jest.useFakeTimers();
  get.mockResolvedValue({ customers: [], nextCursor: null });
  wrap();
  fireEvent.change(screen.getByLabelText('Search customers'), { target: { value: 'ABC Motors' } });
  await act(async () => { jest.advanceTimersByTime(400); });
  fireEvent.click(screen.getByRole('tab', { name: 'Likely business' }));
  jest.useRealTimers();
  await waitFor(() => expect(get).toHaveBeenLastCalledWith('/staff/customers?filter=likely_business&q=ABC+Motors'));
});

it('switch to business: needs a reason and a valid GSTIN; sends expectedType', async () => {
  get.mockImplementation(async (url: string) => (url.startsWith('/staff/customers/u1')
    ? { customer: { ...row(), changes: [] } }
    : { customers: [row({ likelyBusiness: true })], nextCursor: null }));
  put.mockResolvedValue({ customer: row({ accountType: 'enterprise' }) });
  wrap();
  expect(await screen.findByText('Rohit Shah')).toBeInTheDocument();
  expect(screen.getAllByText('Likely business')).toHaveLength(2); // the filter tab + this row's badge
  fireEvent.click(screen.getByRole('button', { name: 'Change' }));
  fireEvent.click(await screen.findByLabelText(/^Business/));
  fireEvent.change(screen.getByLabelText(/Company name/), { target: { value: 'ABC Motors Pvt Ltd' } });
  fireEvent.change(screen.getByLabelText(/^GSTIN/), { target: { value: '27AAPFU0939F1ZW' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save change' }));
  expect(screen.getByText(/Write a short reason/)).toBeInTheDocument();
  expect(screen.getAllByText(/check-digit/).length).toBeGreaterThan(0);
  expect(put).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/^GSTIN/), { target: { value: '27AAPFU0939F1ZV' } });
  fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Sent GST certificate' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save change' }));
  await waitFor(() => expect(put).toHaveBeenCalledWith('/staff/customers/u1/account-type', {
    accountType: 'business',
    business: { legalName: 'ABC Motors Pvt Ltd', gstin: '27AAPFU0939F1ZV' },
    reason: 'Sent GST certificate',
    expectedType: 'individual',
  }));
  expect(await screen.findByText('Saved.')).toBeInTheDocument();
});

it('shows the server refusal (e.g. someone changed it meanwhile) and the history', async () => {
  get.mockImplementation(async (url: string) => (url.startsWith('/staff/customers/u1')
    ? {
      customer: {
        ...row({ accountType: 'enterprise', business: { legalName: 'ABC Motors Pvt Ltd', gstin: '27AAPFU0939F1ZV' } }),
        changes: [{
          at: '2026-11-30T06:00:00.000Z', byName: 'Fathima', source: 'accounts', from: 'individual', to: 'enterprise',
          reason: 'Has GST', before: null, after: { legalName: 'ABC Motors Pvt Ltd', gstin: '27AAPFU0939F1ZV' },
        }],
      },
    }
    : { customers: [row({ accountType: 'enterprise' })], nextCursor: null }));
  put.mockRejectedValue(new Error('Someone changed this customer a moment ago. Reload to see the latest.'));
  wrap();
  fireEvent.click(await screen.findByRole('button', { name: 'Change' }));
  expect(await screen.findByText(/Accounts \(Fathima\): Personal \(B2C\) → Business \(B2B\)/)).toBeInTheDocument();
  fireEvent.click(screen.getByLabelText(/^Personal/));
  fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Personal use' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save change' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Someone changed this customer');
});
