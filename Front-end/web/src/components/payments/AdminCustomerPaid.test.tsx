/**
 * The admin records a customer's bank payment on a salesperson's order (they left,
 * so nobody else can). It uses the salesperson's form: sent to accounts, never paid here.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminCustomerPaid, { isOwedSalesOrder, type CustomerPaidOrder } from './AdminCustomerPaid';

const postForm = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn().mockResolvedValue({ enabled: false }), post: jest.fn() } }));
jest.mock('@/components/payments/api', () => ({
  ...jest.requireActual('@/components/payments/api'),
  postForm: (...a: unknown[]) => postForm(...a),
}));

const ORDER = (extra: Partial<CustomerPaidOrder> = {}): CustomerPaidOrder => ({
  _id: '6b06a2f7cc80452ba5758d12', status: 'delivered', paymentStatus: 'pending', totalAmount: 105000,
  salesUser: 's1', payLater: { approvedAt: '2026-11-25T08:59:44.967Z' }, paymentParts: [], ...extra,
});
const show = (order: CustomerPaidOrder, onChanged = jest.fn()) => {
  const view = render(<QueryClientProvider client={new QueryClient()}><AdminCustomerPaid order={order} onChanged={onChanged} /></QueryClientProvider>);
  return { ...view, onChanged };
};
const openAndFill = () => {
  fireEvent.click(screen.getByRole('button', { name: /Customer already paid/ }));
  fireEvent.change(screen.getByLabelText(/UTR/), { target: { value: 'UTR123456789' } });
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(['x'], 'slip.jpg', { type: 'image/jpeg' })] } });
};

beforeEach(() => { postForm.mockReset(); window.confirm = jest.fn(() => true); });

it('a delivered, still-owed order: sends the full total to accounts and refreshes the page', async () => {
  postForm.mockResolvedValue({ transfer: {} });
  const { onChanged } = show(ORDER());
  openAndFill();
  fireEvent.click(screen.getByRole('button', { name: /Send to accounts/ }));
  await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  const [url, form] = postForm.mock.calls[0] as [string, FormData];
  expect(url).toBe('/staff/sales/orders/6b06a2f7cc80452ba5758d12/bank-transfer');
  expect(form.get('amount')).toBe('105000');
  expect(form.get('reference')).toBe('UTR123456789');
  expect(form.getAll('proof')).toHaveLength(1);
  expect((window.confirm as jest.Mock).mock.calls[0][0]).toContain('#A5758D12');
});

it('a refusal from the server is shown and the form stays open to retry', async () => {
  postForm.mockRejectedValue(new Error('This UTR is already recorded on order #X.'));
  const { onChanged } = show(ORDER());
  openAndFill();
  fireEvent.click(screen.getByRole('button', { name: /Send to accounts/ }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Send to accounts/ })).toBeEnabled();
  expect(onChanged).not.toHaveBeenCalled();
});

it('already recorded: no second form, only a link to it', () => {
  show(ORDER({ bankTransferPendingAt: '2026-12-23T05:00:00.000Z' }));
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByRole('link', { name: /Bank transfers/ })).toHaveAttribute('href', '/admin/bank-transfers?q=%23A5758D12');
});

it.each([
  ['a website order', { salesUser: null }, false],
  ['a paid order', { paymentStatus: 'paid' }, false],
  ['a cancelled order', { status: 'cancelled' }, false],
  ['a part-paid order', { paymentParts: [{ status: 'paid' }] }, false],
  ['shipped without "ship before payment"', { payLater: null }, false],
  ['an unpaid order waiting for payment', { status: 'awaiting_payment', payLater: null }, true],
  ['one with only unpaid links', { paymentParts: [{ status: 'pending' }] }, true],
])('%s → offered: %s', (_name, extra, offered) => {
  expect(isOwedSalesOrder(ORDER(extra))).toBe(offered);
  const { container } = show(ORDER(extra));
  if (!offered) expect(container).toBeEmptyDOMElement();
});
