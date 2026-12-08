/*
  Admin → Returns, a refund Accounts sent to the admin to pay by bank transfer.

  Regression (2026-12-08, order #10B90E07): the popup showed "Initiate refund to original
  payment · Refund via Razorpay" and no bank details for a bank-transfer refund that was
  waiting for the admin. It must show the bank details and the same pay box as
  "Customer refunds to pay" instead.
*/
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminReturnsPage from './page';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { addressBar } from '@/test-utils/addressBarMock';

jest.mock('@/lib/api');
const staffGet = jest.fn();
const staffPost = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => staffGet(...a), post: (...a: unknown[]) => staffPost(...a) } }));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('lucide-react', () => new Proxy({}, { get: (_t, name) => () => <span data-testid={`icon-${String(name)}`} /> }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const mockApi = apiClient as jest.Mocked<typeof apiClient>;

const ready = {
  _id: 'ret000001',
  order: { _id: 'ord1', orderNumber: 'AB-1001' },
  user: { name: 'Asha Rao', email: 'asha@example.com' },
  type: 'return', status: 'received', inspection: { passed: true }, payoutStatus: 'waiting_admin',
  items: [{ product: { name: 'Snorkel', images: [] }, quantity: 1, reason: 'wrong_item', unitPrice: 11610 }],
  refund: { productValue: 11610 }, timeline: [], problemDescription: 'Wrong product',
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
};
const preview = {
  productValue: 11610, listValue: 11610, discountShare: 0, couponCode: null, orderTotal: 11610, alreadyRefunded: 0,
  maxRefundable: 11610, suggestedRestocking: 0, shippingDeductionDefault: 0, paidBy: null, fullRefundOnly: false, note: '',
  breakdown: { goodsGross: 11610, goodsNet: 11610, discountShare: 0, shippingShare: 0, service: 0, pickupDeduction: 0, restocking: 0, total: 11610 },
  refundNow: 11610, hasOurFault: true, hasCustomerFault: false, serviceLineOptions: [], serviceLines: [],
};
const payout = {
  status: 'waiting_admin', statusLabel: 'Waiting for admin payment', accountName: 'Asha Rao', accountNumber: 'XXXXXX9354', last4: '9354',
  ifsc: 'SIBL0000463', bankName: 'South Indian Bank', upiId: '', amount: 11610, creditNoteNo: '', serviceLines: [],
  requestedByName: 'Fathima KA', requestedAt: '2026-12-07T05:32:41.194Z', rev: 1, decidedByName: '', decidedAt: null, rejectReason: '',
  can: { edit: false, cancel: false, pay: true, reject: true },
};
/** The team panel's view of the return — the only place the bank details are served. */
const staffReturn = (over: Record<string, unknown>) => ({ success: true, return: { id: 'ret000001', refundRoute: 'offline', payout: null, ...over } });

const open = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AdminReturnsPage /></QueryClientProvider>);
  await screen.findByText('#AB-1001');
  fireEvent.click(screen.getByTitle('View'));
};

beforeEach(() => {
  jest.clearAllMocks();
  addressBar.reset('/admin/returns');
  mockApi.get.mockImplementation((endpoint: string) => {
    if (endpoint.startsWith(API_ENDPOINTS.ADMIN_RETURNS)) return Promise.resolve({ requests: [ready], nextCursor: null, sort: 'newest', summary: { count: 1, capped: false } } as never);
    if (endpoint === API_ENDPOINTS.RETURN_REFUND_PREVIEW('ret000001')) return Promise.resolve({ preview } as never);
    return Promise.resolve({ request: ready } as never);
  });
  mockApi.post.mockResolvedValue({ preview } as never);
});

it('shows the bank details and the pay box — not the Razorpay form — for a refund waiting for the admin', async () => {
  staffGet.mockResolvedValue(staffReturn({ payout }));
  staffPost.mockResolvedValue({ success: true });
  await open();

  const box = await screen.findByRole('region', { name: 'Customer refund by bank transfer' });
  expect(staffGet).toHaveBeenCalledWith('/staff/returns/ret000001');
  expect(within(box).getByText('South Indian Bank')).toBeInTheDocument();
  expect(within(box).getByText('SIBL0000463')).toBeInTheDocument();
  expect(within(box).getByText('XXXXXX9354')).toBeInTheDocument();
  expect(within(box).getByText(/^Fathima KA, /)).toBeInTheDocument();
  // No second way to send this money.
  expect(screen.queryByLabelText(/refund via razorpay/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /^Refund ₹/ })).not.toBeInTheDocument();

  // The pay action is the existing one: same endpoint, the version the admin looked at.
  fireEvent.change(within(box).getByLabelText(/UTR/), { target: { value: 'UTR412345678901' } });
  fireEvent.click(within(box).getByRole('button', { name: /I've paid ₹11,610/ }));
  fireEvent.click(within(box).getByRole('button', { name: /Yes, record ₹11,610/ }));
  await waitFor(() => expect(staffPost).toHaveBeenCalledWith('/staff/returns/ret000001/payout/pay', { reference: 'UTR412345678901', paidAt: undefined, via: 'bank_transfer', rev: 1 }));
  // Nothing went to the admin's own refund route.
  expect(mockApi.post).not.toHaveBeenCalledWith(API_ENDPOINTS.RETURN_REFUND('ret000001'), expect.anything());
});

it('says the bank details were never collected, and who collects them, on a bank-transfer order', async () => {
  staffGet.mockResolvedValue(staffReturn({ payout: null }));
  await open();
  const note = await screen.findByRole('note', { name: 'Bank-transfer order' });
  expect(note).toHaveTextContent('cannot be refunded through Razorpay');
  expect(note).toHaveTextContent('bank details have not been collected yet');
  expect(note).toHaveTextContent('Accounts collects them');
  // The form opens on recording money already paid, not on Razorpay.
  await waitFor(() => expect(screen.getByLabelText(/already paid offline/i)).toBeChecked());
});

it('says it was sent back to Accounts, with the reason', async () => {
  staffGet.mockResolvedValue(staffReturn({ payout: { ...payout, status: 'rejected', rejectReason: 'IFSC is wrong', can: { edit: false, cancel: false, pay: false, reject: false } } }));
  await open();
  expect(await screen.findByRole('note', { name: 'Bank-transfer order' })).toHaveTextContent('You sent this refund back to Accounts: IFSC is wrong');
});

it('leaves a Razorpay order on the Razorpay form', async () => {
  staffGet.mockResolvedValue(staffReturn({ refundRoute: 'gateway' }));
  await open();
  expect(await screen.findByLabelText(/refund via razorpay/i)).toBeChecked();
  expect(screen.queryByRole('note', { name: 'Bank-transfer order' })).not.toBeInTheDocument();
});

it('warns, and still shows the form, when the check cannot be made', async () => {
  staffGet.mockRejectedValue(new Error('Network down'));
  await open();
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not check whether Accounts sent this refund');
  expect(screen.getByLabelText(/refund via razorpay/i)).toBeInTheDocument();
});
