/**
 * Courier expenses (owner, 2026-12-28): the Payments tab, and choosing a courier partner in
 * the expense form Deliveries opens on an order — which only ever offered suppliers.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { WorkOrder } from '@/components/staff/work/types';
import CourierExpenseForm, { sameCourier } from './CourierExpenseForm';
import CourierExpenses from './CourierExpenses';
import { OrderOtherPayments } from './OrderSupplierPayments';
import type { PaymentRequest } from './api';
import { addressBar } from '@/test-utils/addressBarMock';

const get = jest.fn();
jest.mock('@/components/ui/RichTextBox', () => require('@/test-utils/richTextBoxMock'));
jest.mock('./slipReaderStatus', () => ({ slipReaderEnabled: () => Promise.resolve(false), resetSlipReaderForTests: () => {} }));
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: jest.fn(), put: jest.fn() } }));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { ensureCsrfToken: jest.fn().mockResolvedValue(undefined), getHeaders: () => ({ 'X-XSRF-TOKEN': 't' }) },
}));

const partner = (id: string, name: string, active = true) => ({ id, name, active, payment: { method: 'none' }, can: { edit: true, recordPayment: true } });
const saved = (over = {}) => ({
  id: 'r1', number: 'PR-9001', kind: 'expense', status: 'submitted', statusLabel: 'Waiting for accounts', team: 'operations', teamLabel: 'Operations',
  requestedBy: 'Omana', amount: 1200, category: 'courier_partner', description: '', payee: { name: 'DTDC', method: '' }, courierPartner: { id: 'c1' },
  order: null, itemNames: [], files: [], history: [], payment: null, missing: [], paidAlready: { method: 'upi', on: null, reference: '' },
  createdAt: '2026-12-28T05:00:00Z', can: {}, ...over,
}) as unknown as PaymentRequest;
const order = { id: 'o1', orderNumber: '731C997C', parcels: [{ id: 'p1', courier: 'DTDC Express', status: 'shipped', items: [] }], lines: [] } as unknown as WorkOrder;

let fetchMock: jest.Mock;
beforeEach(() => {
  addressBar.reset('/team/payments');
  get.mockReset().mockImplementation(async (url: string) => {
    const u = new URL(url, 'http://x');
    if (u.pathname === '/courier-partners/payments') return { requests: u.searchParams.get('tab') === 'incomplete' ? [saved({ id: 'r2', number: 'PR-9002', status: 'incomplete', statusLabel: 'Details missing', amount: 0, missing: ['Amount'] })] : [saved()], nextCursor: null, tab: 'all' };
    if (u.pathname === '/courier-partners') {
      if (u.searchParams.get('after')) return { partners: [partner('c51', 'VRL Logistics')], nextAfter: null };
      return { partners: [partner('c1', 'DTDC'), partner('c2', 'Old Courier', false)], nextAfter: u.searchParams.get('q') ? null : 'next' };
    }
    if (u.pathname === '/suppliers') return { suppliers: [], nextAfter: null };
    if (u.pathname.startsWith('/payment-requests/expense-options')) return { options: { team: 'operations', baseCurrency: 'INR', currencies: [{ code: 'INR', label: 'Rupee' }], categories: [{ value: 'other', label: 'Others', noteRequired: true }] } };
    return {};
  });
  fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ request: saved() }) });
  global.fetch = fetchMock as unknown as typeof fetch;
});
const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const sent = (i = 0) => ({ url: fetchMock.mock.calls[i][0] as string, method: fetchMock.mock.calls[i][1].method, form: fetchMock.mock.calls[i][1].body as FormData });
const openPicker = () => fireEvent.focus(screen.getByLabelText('Courier partner', { selector: 'input[id$="-courier"]' }));

describe('Deliveries: the expense form on an order', () => {
  const open = (canPayCourier: boolean) => {
    wrap(<OrderOtherPayments order={order} requests={[]} canPayCourier={canPayCourier} />);
    fireEvent.click(screen.getByRole('button', { name: /Add expense for this order/ }));
  };

  it('offers a courier partner beside the supplier choice, suggests the order\'s courier, and links the order', async () => {
    open(true);
    // The supplier form is what opens, exactly as before.
    expect(await screen.findByLabelText('Pay to')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Courier partner' }));
    expect(screen.queryByLabelText('Pay to')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /Use DTDC/ }));
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '1200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and send to accounts' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved PR-9001');
    const { url, form } = sent();
    expect(url).toBe('/api/v1/courier-partners/expenses');
    expect(Object.fromEntries(['courierPartnerId', 'amount', 'orderId', 'paid'].map((k) => [k, form.get(k)]))).toEqual({ courierPartnerId: 'c1', amount: '1200', orderId: 'o1', paid: 'true' });
  });

  it('a team that does not keep courier partners sees the form as before', async () => {
    open(false);
    expect(await screen.findByLabelText('Pay to')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Courier partner' })).not.toBeInTheDocument();
  });
});

describe('the courier expense form', () => {
  const show = (props = {}) => { const onDone = jest.fn(); wrap(<CourierExpenseForm onDone={onDone} onCancel={() => {}} {...props} />); return onDone; };

  it('lists every registered partner, past the first page; an inactive one cannot be picked', async () => {
    show();
    openPicker();
    expect(await screen.findByRole('option', { name: 'DTDC' })).toBeEnabled();
    expect(screen.getByRole('option', { name: /Old Courier/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Show more courier partners' }));
    fireEvent.click(await screen.findByRole('option', { name: 'VRL Logistics' }));
    expect(screen.getByText('VRL Logistics')).toBeInTheDocument();
  });

  it('saves with only an amount, saying what is missing; an empty form is not sent', async () => {
    const onDone = show();
    fireEvent.click(screen.getByRole('button', { name: 'Save for now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Fill at least one thing');
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '500' } });
    expect(screen.getByText(/Without the courier partner it is saved as/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save for now' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('not paid yet: hides and never sends the payment details typed before', async () => {
    show();
    fireEvent.change(screen.getByLabelText('Transaction reference'), { target: { value: 'UTR1' } });
    fireEvent.click(screen.getByRole('radio', { name: /Not paid yet/ }));
    expect(screen.queryByLabelText('Transaction reference')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save for now' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect([sent().form.get('paid'), sent().form.get('reference')]).toEqual(['false', '']);
  });

  it('a retry after a failed save sends the same key', async () => {
    show();
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '10' } });
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ message: 'Network error' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Save for now' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Network error');
    fireEvent.click(screen.getByRole('button', { name: 'Save for now' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(sent(1).form.get('clientId')).toBe(sent(0).form.get('clientId'));
  });

  it('fills in one with details missing, on the same record', async () => {
    show({ existing: saved({ status: 'incomplete', amount: 0, missing: ['Amount'], rev: 2, paidAlready: { method: 'upi', on: null, reference: 'UTR5' } }) });
    expect(screen.getByLabelText('Transaction reference')).toHaveValue('UTR5');
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '700' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and send to accounts' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sent()).toMatchObject({ url: '/api/v1/courier-partners/expenses/r1', method: 'PUT' });
    expect([sent().form.get('rev'), sent().form.get('courierPartnerId'), sent().form.get('reason')]).toEqual(['2', 'c1', null]);
  });

  it('matches the courier on a parcel to a saved partner by whole words', () => {
    expect(sameCourier('DTDC', 'DTDC Express')).toBe(true);
    expect(sameCourier('dtdc', 'Raj DTDC/VRL')).toBe(true);
    expect(sameCourier('Blue Dart', 'Delhivery')).toBe(false);
    expect(sameCourier('', 'DTDC')).toBe(false);
  });
});

describe('Payments → Courier expenses', () => {
  it('lists past ones, and what is still missing under its own tab', async () => {
    wrap(<CourierExpenses canAdd />);
    const list = await screen.findByRole('list', { name: 'Courier payments' });
    expect(within(list).getByText(/PR-9001 · DTDC/)).toBeInTheDocument();
    expect(within(list).getByText('UPI · paid, date not given')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Details missing' }));
    expect(await screen.findByText('Still missing: amount')).toBeInTheDocument();
    expect(screen.getByText('No amount')).toBeInTheDocument();
  });

  it('accounts sees them without an Add button', async () => {
    wrap(<CourierExpenses canAdd={false} />);
    await screen.findByText(/PR-9001 · DTDC/);
    expect(screen.queryByRole('button', { name: /Add courier expense/ })).not.toBeInTheDocument();
  });
});
