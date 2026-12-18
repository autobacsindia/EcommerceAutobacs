/**
 * One bank transfer paid in pieces: ₹1,00,000 by NEFT, then ₹85,000 by UPI for a
 * ₹1,85,000 order. The salesman adds a row per piece; the rows must add up to the
 * total (the server checks again to the paisa). Accounts sees every piece, and can
 * correct the split. A single payment sends exactly what it always did.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BankTransferForm from '@/components/staff/sales/BankTransferForm';
import BankTransfersList, { type BankTransfer } from './BankTransfersList';
import { rowsProblem } from './PaymentRows';
import type { SalesOrder } from '@/components/staff/sales/types';
import { addressBar } from '@/test-utils/addressBarMock';

const get = jest.fn();
const post = jest.fn();
const put = jest.fn();
const postForm = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a) },
}));
jest.mock('@/components/payments/api', () => ({
  ...jest.requireActual('@/components/payments/api'),
  postForm: (...a: unknown[]) => postForm(...a),
}));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const wrap = (ui: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);

const ORDER = { id: 'o1', orderNumber: '#AB12CD34', totalAmount: 185000 } as unknown as SalesOrder;
const shot = () => new File(['x'], 'shot.jpg', { type: 'image/jpeg' });
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

const TRANSFER = (extra: Partial<BankTransfer> = {}): BankTransfer => ({
  id: 't1', orderId: 'o1', orderNumber: '#AB12CD34', customer: { name: 'Ravi', city: 'Kochi' }, salesPerson: 'Asha',
  amount: 185000, reference: 'NEFTA1000001, UPIB8500002', paidOn: '2026-12-14T00:00:00.000Z', note: '', status: 'pending',
  payments: [
    { reference: 'NEFTA1000001', amount: 100000, paidOn: '2026-12-12T00:00:00.000Z' },
    { reference: 'UPIB8500002', amount: 85000, paidOn: '2026-12-14T00:00:00.000Z' },
  ],
  statusLabel: 'Waiting for accounts to check the bank', recordedBy: 'Asha', recordedAt: '2026-12-14T10:00:00.000Z',
  reviewedBy: '', reviewedAt: null, reviewNote: '', files: [], can: { confirm: true, reject: true, edit: true },
  ...extra,
});

beforeEach(() => {
  addressBar.reset('/team/bank-transfers');
  get.mockReset(); post.mockReset(); put.mockReset(); postForm.mockReset();
  window.confirm = jest.fn(() => true);
});

describe('rowsProblem', () => {
  it('says how far off the rows are, in rupees and paise', () => {
    expect(rowsProblem([{ amount: '100000' }, { amount: '85000' }], 185000)).toBeNull();
    expect(rowsProblem([{ amount: '100000' }, { amount: '80000' }], 185000)).toMatch(/₹5,000 short/);
    expect(rowsProblem([{ amount: '100000' }, { amount: '90000' }], 185000)).toMatch(/₹5,000 more than/);
    expect(rowsProblem([{ amount: 0.1 }, { amount: 0.2 }], 0.3)).toBeNull();
    expect(rowsProblem([{ amount: '' }], 10)).toMatch(/Enter the amount/);
  });
});

describe('recording a transfer paid in parts', () => {
  it('sends one row per payment, adding up to the total', async () => {
    postForm.mockResolvedValue({ transfer: {} });
    wrap(<BankTransferForm order={ORDER} onDone={() => {}} open />);

    type(/UTR \/ bank or UPI reference/, 'NEFTA1000001');
    fireEvent.change(screen.getAllByLabelText('Date paid')[0], { target: { value: '2026-12-12' } });
    fireEvent.click(screen.getByRole('button', { name: /Add another payment/ }));
    type('Payment 1 amount', '100000');
    type('Payment 2 UTR', 'UPIB8500002');
    type('Payment 2 amount', '85000');
    expect(screen.getByText(/All 2 payments add up to ₹1,85,000/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Attach receipt (PDF or photo)'), { target: { files: [shot()] } });
    fireEvent.click(screen.getByRole('button', { name: /Send to accounts/ }));

    await waitFor(() => expect(postForm).toHaveBeenCalledTimes(1));
    const form = postForm.mock.calls[0][1] as FormData;
    expect(JSON.parse(String(form.get('payments')))).toEqual([
      { reference: 'NEFTA1000001', amount: 100000, paidOn: '2026-12-12' },
      { reference: 'UPIB8500002', amount: 85000, paidOn: expect.any(String) },
    ]);
    expect((window.confirm as jest.Mock).mock.calls[0][0]).toMatch(/2 payments adding up to ₹1,85,000/);
  });

  it('does not send rows that do not add up', async () => {
    wrap(<BankTransferForm order={ORDER} onDone={() => {}} open />);
    type(/UTR \/ bank or UPI reference/, 'NEFTA1000001');
    fireEvent.click(screen.getByRole('button', { name: /Add another payment/ }));
    type('Payment 1 amount', '100000');
    type('Payment 2 UTR', 'UPIB8500002');
    type('Payment 2 amount', '80000');
    fireEvent.change(screen.getByLabelText('Attach receipt (PDF or photo)'), { target: { files: [shot()] } });
    fireEvent.click(screen.getByRole('button', { name: /Send to accounts/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('₹5,000 short');
    expect(postForm).not.toHaveBeenCalled();
  });

  it('a single payment sends no rows (as before); removing the extra row goes back to it', async () => {
    postForm.mockResolvedValue({ transfer: {} });
    wrap(<BankTransferForm order={ORDER} onDone={() => {}} open />);
    type(/UTR \/ bank or UPI reference/, 'NEFTA1000001');
    fireEvent.click(screen.getByRole('button', { name: /Add another payment/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove payment 2' }));
    expect(screen.queryByLabelText('Payment 1 amount')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Attach receipt (PDF or photo)'), { target: { files: [shot()] } });
    fireEvent.click(screen.getByRole('button', { name: /Send to accounts/ }));
    await waitFor(() => expect(postForm).toHaveBeenCalledTimes(1));
    const form = postForm.mock.calls[0][1] as FormData;
    expect(form.get('payments')).toBeNull();
    expect(form.get('amount')).toBe('185000');
  });
});

describe('accounts checking a transfer paid in parts', () => {
  it('lists every payment, and asks about every one before confirming', async () => {
    get.mockResolvedValue({ transfers: [TRANSFER()], nextCursor: null });
    post.mockResolvedValue({ transfer: TRANSFER({ status: 'confirmed' }) });
    wrap(<BankTransfersList />);
    const list = await screen.findByRole('list', { name: 'Payments' });
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/₹1,00,000 on .* UTR NEFTA1000001/),
      expect.stringMatching(/₹85,000 on .* UTR UPIB8500002/),
    ]);
    fireEvent.click(screen.getByRole('button', { name: /Money is in the bank — confirm/ }));
    expect((window.confirm as jest.Mock).mock.calls[0][0]).toMatch(/every payment \(₹1,00,000.* UTR NEFTA1000001 \+ ₹85,000.* UTR UPIB8500002\)/);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/bank-transfers/t1/confirm', {}));
  });

  it('corrects the split: sends the rows, not a single UTR', async () => {
    get.mockResolvedValue({ transfers: [TRANSFER()], nextCursor: null });
    put.mockResolvedValue({ transfer: TRANSFER() });
    wrap(<BankTransfersList />);
    fireEvent.click(await screen.findByRole('button', { name: /Edit/ }));
    type('Payment 1 amount', '90000');
    type('Payment 2 amount', '95000');
    type(/Why the change/, 'split typed wrong');
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0][1]).toEqual({
      payments: [
        { reference: 'NEFTA1000001', amount: 90000, paidOn: '2026-12-12' },
        { reference: 'UPIB8500002', amount: 95000, paidOn: '2026-12-14' },
      ],
      note: '', reason: 'split typed wrong',
    });
  });

  it('a single-payment transfer looks and edits as before', async () => {
    get.mockResolvedValue({ transfers: [TRANSFER({ reference: 'UTR123456789', amount: 52000, payments: [{ reference: 'UTR123456789', amount: 52000, paidOn: '2026-12-14T00:00:00.000Z' }] })], nextCursor: null });
    put.mockResolvedValue({ transfer: TRANSFER() });
    wrap(<BankTransfersList />);
    expect(await screen.findByText('UTR123456789')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Payments' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Edit/ }));
    type(/Why the change/, 'typo');
    fireEvent.click(screen.getByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0][1]).toMatchObject({ reference: 'UTR123456789', paidOn: '2026-12-14' });
    expect(put.mock.calls[0][1]).not.toHaveProperty('payments');
  });
});
