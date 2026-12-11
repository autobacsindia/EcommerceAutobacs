/**
 * "Pay to" on an expense suggests the saved suppliers from the first letter (owner,
 * 2026-12-11: a procurement member typed "i" on an order's Product purchase expense
 * and saw nothing — the suggestions were only wired on supplier payments).
 * Picking one sends its id (the server links and checks it); a typed name sends the
 * name only and says it is not a saved supplier.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PaymentRequestForm from './PaymentRequestForm';
import type { ExpenseOptions } from './api';
import type { Supplier } from './suppliers';

const get = jest.fn();
jest.mock('@/components/ui/RichTextBox', () => require('@/test-utils/richTextBoxMock'));
jest.mock('./slipReaderStatus', () => ({ slipReaderEnabled: () => Promise.resolve(false), resetSlipReaderForTests: () => {} }));
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: jest.fn(), put: jest.fn() },
}));
jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { ensureCsrfToken: jest.fn().mockResolvedValue(undefined), getHeaders: () => ({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 't' }) },
}));

const PROCUREMENT: ExpenseOptions = {
  team: 'procurement', baseCurrency: 'INR', currencies: [{ code: 'INR', label: 'Indian rupee (₹)' }],
  categories: [{ value: 'product_purchase', label: 'Product purchase', noteRequired: false }, { value: 'other', label: 'Others', noteRequired: true }],
};
const IMPERIAL: Supplier = {
  id: 's1', name: 'Imperial Auto', contactPerson: '', phone: '9800000002', email: '', gstin: '', address: '', notes: '',
  payment: { method: 'upi', upiId: 'imperial@okaxis', accountName: '', accountNumber: '', accountMasked: '', ifsc: '', swift: '', bankName: '' },
  active: true, bankChangedAt: null, bankChangedBy: '', updatedAt: '', can: { edit: false },
};

let fetchMock: jest.Mock;
beforeEach(() => {
  get.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url.startsWith('/payment-requests/expense-options')) return { options: PROCUREMENT };
    if (url.startsWith('/suppliers?')) return { suppliers: [IMPERIAL], nextAfter: null };
    return {};
  });
  fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ request: { id: 'r1' } }) });
  global.fetch = fetchMock as unknown as typeof fetch;
});

const open = async () => {
  const onDone = jest.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PaymentRequestForm onDone={onDone} orderLink={{ orderId: 'o1', orderNumber: '731C997C' }} />
    </QueryClientProvider>,
  );
  await screen.findByRole('combobox', { name: 'What for' });
  fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '7918' } });
  return onDone;
};
const sent = () => {
  const form = fetchMock.mock.calls.at(-1)![1].body as FormData;
  return { url: fetchMock.mock.calls.at(-1)![0] as string, form };
};

it('suggests saved suppliers after one letter', async () => {
  await open();
  fireEvent.change(screen.getByLabelText('Pay to'), { target: { value: 'i' } });
  expect(await screen.findByRole('option', { name: /Imperial Auto/ })).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/suppliers?status=active&prefix=i');
  // Until one is picked, what is typed is a name only.
  expect(screen.getByText(/Not a saved supplier/)).toBeInTheDocument();
});

it('picking a supplier sends its id, not a typed payee', async () => {
  const onDone = await open();
  fireEvent.change(screen.getByLabelText('Pay to'), { target: { value: 'i' } });
  fireEvent.click(await screen.findByRole('option', { name: /Imperial Auto/ }));
  expect(screen.getByText('Pay to — saved supplier')).toBeInTheDocument();
  expect(screen.queryByText(/Not a saved supplier/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  const { url, form } = sent();
  expect(url).toMatch(/\/payment-requests\/expenses$/);
  expect(form.get('supplierId')).toBe('s1');
  expect(form.get('payee')).toBeNull();
  expect(form.get('orderId')).toBe('o1');
});

it('a typed name (not a saved supplier) sends the name only, with no supplier id', async () => {
  const onDone = await open();
  fireEvent.change(screen.getByLabelText('Pay to'), { target: { value: 'Ishaan Courier' } });
  expect(await screen.findByText(/Not a saved supplier/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  const { form } = sent();
  expect(form.get('supplierId')).toBeNull();
  expect(JSON.parse(String(form.get('payee')))).toMatchObject({ name: 'Ishaan Courier' });
});
