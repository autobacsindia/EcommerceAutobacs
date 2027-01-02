/**
 * Supplier credit screens (SupplierCredit.tsx, the credit box on the payment form).
 * Every number is the server's — the screens only show it and send what was typed.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PaymentRequestForm from './PaymentRequestForm';
import SupplierCreditTab, { SupplierCreditPanel, SupplierRefundLine } from './SupplierCredit';
import { creditUses, type CreditEntry } from './credit';
import AuthContext from '@/context/AuthContext';
import type { Supplier } from './suppliers';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: jest.fn() },
}));
jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { ensureCsrfToken: jest.fn().mockResolvedValue(undefined), getHeaders: () => ({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 't' }) },
}));

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);

const ARB: Supplier = {
  id: 's1', name: 'ARB Supplies', contactPerson: '', phone: '', email: '', gstin: '', address: '', notes: '',
  payment: { method: 'bank', upiId: '', accountName: 'ARB Pvt Ltd', accountNumber: '', accountMasked: 'XXXX9012', ifsc: 'HDFC0001234', swift: '', bankName: 'HDFC' },
  active: true, bankChangedAt: null, bankChangedBy: '', updatedAt: '', can: { edit: true },
  credit: [{ currency: 'INR', owed: 15000, owedText: '₹15,000', pending: 0, pendingText: '' }],
};
const entry = (over: Partial<CreditEntry> = {}): CreditEntry => ({
  id: 'e1', kind: 'repaid', kindLabel: 'Supplier paid back', status: 'pending', statusLabel: 'Waiting for accounts',
  supplier: { id: 's1', name: 'ARB Supplies' }, currency: 'INR', amount: 15000, signedAmount: -15000, amountText: '₹15,000',
  order: null, paymentRequest: null, date: '2026-11-06', reference: 'UTR-BACK-1', note: '', createdByName: 'Priya',
  createdAt: '2026-11-06T05:00:00Z', decidedByName: '', decidedAt: null, decisionNote: '', history: [],
  rev: 0, correctionOf: null, correctedAmount: null, correctedAmountText: '', correctionPending: false, edits: [],
  can: { approve: true, decline: true, cancel: false, edit: false }, ...over,
});

let fetchMock: jest.Mock;
beforeEach(() => {
  get.mockReset(); post.mockReset();
  fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ request: { id: 'r1', number: 'PR-1' } }) });
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('using supplier credit on a payment', () => {
  it('offers the picked supplier\'s credit as a tick, shows bill − credit = pay, and sends only the tick (no figures)', async () => {
    get.mockResolvedValue({ suppliers: [ARB], nextAfter: null });
    wrap(<PaymentRequestForm supplier={{ orderId: 'o1', orderNumber: '#AB12', customer: 'Ravi', closedBy: 'Website', lines: [{ itemId: 'i1', name: 'Lift kit' }] }} onDone={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'ar' } });
    fireEvent.click(await screen.findByRole('option', { name: /ARB Supplies/ }));
    const box = screen.getByLabelText('Supplier credit');
    expect(box).toHaveTextContent('ARB Supplies owes us ₹15,000');
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '40000' } });
    fireEvent.click(within(box).getByRole('checkbox', { name: /Use supplier credit/ }));
    expect(box).toHaveTextContent('Bill ₹40,000 − credit ₹15,000 = pay ₹25,000');
    expect(box).toHaveTextContent('Credit left for next time: ₹0');
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const form = fetchMock.mock.calls[0][1].body as FormData;
    expect(form.get('amount')).toBe('40000');
    expect(form.get('useCredit')).toBe('true');
    expect(form.get('creditToUse')).toBeNull();
    expect(form.get('supplierId')).toBe('s1');
  });

  it('credit bigger than the bill: ₹1,00,000 bill, ₹2,00,000 credit → nothing to pay, ₹1,00,000 left (on "Pay a supplier" too)', async () => {
    get.mockImplementation(async (url: string) => (url.startsWith('/suppliers')
      ? { suppliers: [{ ...ARB, credit: [{ currency: 'INR', owed: 200000, owedText: '₹2,00,000', pending: 0, pendingText: '' }] }], nextAfter: null }
      : { options: { categories: [{ value: 'supplier', label: 'Supplier' }], currencies: [{ code: 'INR', label: 'Rupee' }], baseCurrency: 'INR' } }));
    wrap(<PaymentRequestForm stock onDone={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'ar' } });
    fireEvent.click(await screen.findByRole('option', { name: /ARB Supplies/ }));
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '100000' } });
    const box = screen.getByLabelText('Supplier credit');
    fireEvent.click(within(box).getByRole('checkbox', { name: /Use supplier credit/ }));
    expect(box).toHaveTextContent('Bill ₹1,00,000 − credit ₹1,00,000 = nothing to pay');
    expect(box).toHaveTextContent('Credit left for next time: ₹1,00,000');
    expect(box).toHaveTextContent('no money is transferred');
  });

  it('unticking sends no credit', async () => {
    get.mockResolvedValue({ suppliers: [ARB], nextAfter: null });
    wrap(<PaymentRequestForm supplier={{ orderId: 'o1', orderNumber: '#AB12', customer: 'Ravi', closedBy: 'Website', lines: [{ itemId: 'i1', name: 'Lift kit' }] }} onDone={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'ar' } });
    fireEvent.click(await screen.findByRole('option', { name: /ARB Supplies/ }));
    fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '400' } });
    const tick = within(screen.getByLabelText('Supplier credit')).getByRole('checkbox', { name: /Use supplier credit/ });
    fireEvent.click(tick); fireEvent.click(tick);
    fireEvent.click(screen.getByRole('button', { name: /Send for approval/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect((fetchMock.mock.calls[0][1].body as FormData).get('useCredit')).toBeNull();
  });

  it('typing a saved supplier\'s exact name still lists it to pick (it used to vanish, so it could not be picked)', async () => {
    get.mockResolvedValue({ suppliers: [ARB], nextAfter: null });
    wrap(<PaymentRequestForm supplier={{ orderId: 'o1', orderNumber: '#AB12', customer: 'Ravi', closedBy: 'Website', lines: [{ itemId: 'i1', name: 'Lift kit' }] }} onDone={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'ARB Supplies' } });
    fireEvent.click(await screen.findByRole('option', { name: /ARB Supplies/ }));
    expect(screen.getByLabelText('Supplier credit')).toBeInTheDocument();
  });

  it('no credit box when the supplier owes nothing in this currency', async () => {
    get.mockResolvedValue({ suppliers: [{ ...ARB, credit: [] }], nextAfter: null });
    wrap(<PaymentRequestForm supplier={{ orderId: 'o1', orderNumber: '#AB12', customer: 'Ravi', closedBy: 'Website', lines: [{ itemId: 'i1', name: 'Lift kit' }] }} onDone={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'ar' } });
    fireEvent.click(await screen.findByRole('option', { name: /ARB Supplies/ }));
    expect(screen.queryByLabelText('Supplier credit')).toBeNull();
  });
});

describe('"Supplier must refund"', () => {
  it('raises a claim for what was paid (or less) and sends it to accounts', async () => {
    post.mockResolvedValue({ entry: entry({ kind: 'refund_due' }) });
    wrap(<SupplierRefundLine requestId="r9" refund={{ claim: null, canClaim: true, savedSupplier: true }} currency="INR" bill={30000} />);
    fireEvent.click(screen.getByRole('button', { name: 'Supplier must refund' }));
    const form = screen.getByRole('form', { name: 'Supplier must refund' });
    expect(within(form).getByLabelText('Refund amount (INR)')).toHaveValue(30000);
    fireEvent.change(within(form).getByLabelText('Refund amount (INR)'), { target: { value: '25000' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send to accounts' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/suppliers/credit/claims', { paymentRequestId: 'r9', amount: 25000, note: '' }));
  });
  it('shows where a claim stands, and why one cannot be raised', () => {
    const { rerender } = wrap(<SupplierRefundLine requestId="r9" refund={{ claim: { id: 'e', status: 'pending', amount: 30000, currency: 'INR' }, canClaim: false, savedSupplier: true }} currency="INR" bill={30000} />);
    expect(screen.getByRole('status')).toHaveTextContent('Supplier must refund ₹30,000 · waiting for accounts');
    rerender(<QueryClientProvider client={new QueryClient()}><SupplierRefundLine requestId="r9" refund={{ claim: null, canClaim: true, savedSupplier: false }} currency="INR" bill={30000} /></QueryClientProvider>);
    expect(screen.getByText(/Save this supplier in the directory/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Supplier must refund' })).toBeNull();
  });
});

describe('the supplier\'s credit and the accounts tab', () => {
  it('shows what the supplier owes and its history; a refund received is sent as an entry with a one-time form key', async () => {
    get.mockResolvedValue({
      supplier: { id: 's1', name: 'ARB Supplies' },
      balances: [{ currency: 'INR', owed: 30000, owedText: '₹30,000', pending: -15000, pendingText: '₹15,000' }],
      entries: [entry(), entry({ id: 'e0', kind: 'refund_due', kindLabel: 'Refund due', status: 'approved', statusLabel: 'Approved', signedAmount: 30000, amount: 30000, amountText: '₹30,000', can: { approve: false, decline: false, cancel: false, edit: false } })],
      nextAfter: null, can: { propose: true, writeOff: false },
    });
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ entry: entry() }) });
    wrap(<SupplierCreditPanel supplierId="s1" />);
    const panel = await screen.findByRole('region', { name: 'Supplier credit — ARB Supplies' });
    expect(panel).toHaveTextContent('Owes us ₹30,000');
    expect(panel).toHaveTextContent('−₹15,000 waiting for accounts');
    expect(within(panel).getByLabelText('Refund due ₹30,000')).toHaveTextContent('+₹30,000');
    expect(within(panel).queryByRole('button', { name: 'Write off' })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Add credit entry' }));
    const form = screen.getByRole('form', { name: 'Add credit entry' });
    fireEvent.change(within(form).getByLabelText('Type'), { target: { value: 'repaid' } });
    fireEvent.change(within(form).getByLabelText('Amount'), { target: { value: '15000' } });
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'UPI refund for the cancelled kit' } });
    fireEvent.change(within(form).getByLabelText('Reference (optional)'), { target: { value: 'UTR-BACK-1' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send to accounts' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toMatch(/\/suppliers\/s1\/credit\/entries$/);
    const body = init.body as FormData;
    expect(Object.fromEntries(['type', 'currency', 'amount', 'reference'].map((k) => [k, body.get(k)]))).toEqual({ type: 'repaid', currency: 'INR', amount: '15000', reference: 'UTR-BACK-1' });
    expect(String(body.get('formKey'))).toMatch(/^[A-Za-z0-9_-]{8,}$/);
  });

  it('accounts approves what is waiting; sees who owes us; downloads the CSV', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url.includes('owing')
      ? { suppliers: [{ supplier: { id: 's1', name: 'ARB Supplies' }, currency: 'INR', owed: 30000, owedText: '₹30,000', pending: -15000, pendingText: '₹15,000' }], capped: false }
      : { entries: [entry()], nextAfter: null }));
    post.mockResolvedValue({ entry: entry({ status: 'approved' }) });
    wrap(<SupplierCreditTab />);
    const queue = screen.getByRole('region', { name: 'Waiting for accounts' });
    fireEvent.click(await within(queue).findByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/suppliers/credit/e1/approve', { note: '', rev: 0 }));
    const owing = screen.getByRole('region', { name: 'Suppliers who owe us' });
    expect(await within(owing).findByText('₹30,000')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Download CSV/ }).getAttribute('href')).toMatch(/^\/api\/v1\/suppliers\/credit\/report\.csv\?from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}$/);
  });
});

describe('editing a credit entry', () => {
  const approvedRefund = entry({
    id: 'e0', kind: 'refund_due', kindLabel: 'Refund due', status: 'approved', statusLabel: 'Approved', signedAmount: 30000, amount: 30000,
    amountText: '₹30,000', rev: 1, can: { approve: false, decline: false, cancel: false, edit: true },
    edits: [{ at: '2026-11-19T09:40:00Z', byName: 'Priya', reason: 'Bill had ₹2,000 shipping', changes: [{ field: 'Amount', from: '₹32,000', to: '₹30,000' }] }],
  });
  const page = (entries: CreditEntry[]) => ({
    supplier: { id: 's1', name: 'ARB Supplies' }, balances: [{ currency: 'INR', owed: 30000, owedText: '₹30,000', pending: 0, pendingText: '' }],
    entries, nextAfter: null, can: { propose: true, writeOff: false },
  });

  it('a pending repayment: edited in place with a reason, the version and a one-time form key', async () => {
    get.mockResolvedValue(page([entry({ can: { approve: false, decline: false, cancel: true, edit: true } })]));
    post.mockResolvedValue({ entry: entry() });
    wrap(<SupplierCreditPanel supplierId="s1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = screen.getByRole('form', { name: 'Edit Supplier paid back' });
    fireEvent.change(within(form).getByLabelText('Amount (INR)'), { target: { value: '12000' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    expect(post).not.toHaveBeenCalled(); // the reason is required
    fireEvent.change(within(form).getByLabelText('Why are you changing it?'), { target: { value: 'Bank statement shows ₹12,000' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const [url, body] = post.mock.calls[0];
    expect(url).toBe('/suppliers/credit/e1/edit');
    expect(body).toMatchObject({ amount: 12000, reason: 'Bank statement shows ₹12,000', rev: 0, currency: 'INR', date: '2026-11-06', reference: 'UTR-BACK-1' });
    expect(body.formKey).toMatch(/^[A-Za-z0-9_-]{8,}$/);
    expect(await screen.findByRole('status')).toHaveTextContent('Saved — still waiting for accounts.');
  });

  it('an approved entry: explains the correction, sends only the new amount, and lists its changes', async () => {
    get.mockResolvedValue(page([approvedRefund]));
    post.mockResolvedValue({ entry: approvedRefund, correction: entry({ id: 'c1', kind: 'correction_down', amountText: '₹5,000' }) });
    wrap(<SupplierCreditPanel supplierId="s1" />);
    const row = await screen.findByLabelText('Refund due ₹30,000');
    expect(within(row).getByText('Changes (1)')).toBeInTheDocument();
    expect(row).toHaveTextContent('Amount: ₹32,000 → ₹30,000');
    expect(row).toHaveTextContent('Reason: Bill had ₹2,000 shipping');
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
    const form = screen.getByRole('form', { name: 'Edit Refund due' });
    expect(form).toHaveTextContent(/becomes a correction/);
    expect(within(form).queryByLabelText('Currency')).toBeNull(); // an approved entry's currency never changes
    fireEvent.change(within(form).getByLabelText('Correct amount (INR)'), { target: { value: '25000' } });
    fireEvent.change(within(form).getByLabelText('Why are you changing it?'), { target: { value: "Supplier's credit note says ₹25,000" } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/suppliers/credit/e0/edit', expect.objectContaining({ amount: 25000, rev: 1 })));
    expect(post.mock.calls[0][1]).not.toHaveProperty('currency');
    expect(await screen.findByRole('status')).toHaveTextContent('Correction of ₹5,000 sent to accounts to approve.');
  });

  it('no Edit button when the server says no; a waiting correction is shown', async () => {
    get.mockResolvedValue(page([{ ...approvedRefund, correctionPending: true, correctedAmountText: '₹28,000', can: { ...approvedRefund.can, edit: false } }]));
    wrap(<SupplierCreditPanel supplierId="s1" />);
    const row = await screen.findByLabelText('Refund due ₹30,000');
    expect(within(row).queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(row).toHaveTextContent('Corrected to ₹28,000');
    expect(row).toHaveTextContent('A correction is waiting for accounts');
  });
});

describe('adding supplier credit on the Suppliers tab (per role)', () => {
  const page = (over: Record<string, unknown> = {}) => ({
    supplier: { id: 's1', name: 'G S Enterprises' }, balances: [], entries: [], nextAfter: null,
    can: { propose: true, writeOff: false }, ...over,
  });
  const given = entry({
    id: 'g1', kind: 'credit_given', kindLabel: 'Credit given to us', amount: 5000, signedAmount: 5000, amountText: '₹5,000',
    note: 'Credit note CN-112', reference: 'CN-112', date: '2026-11-20', paymentRequest: null,
    link: { paymentRequest: { id: 'r1', number: 'PR-0088' }, order: { id: 'o1', number: '#AB12' } },
  });

  it('procurement: can add even when the supplier owes nothing; sends type, reason, payment number and proof', async () => {
    get.mockResolvedValue(page());
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ entry: given }) });
    wrap(<SupplierCreditPanel supplierId="s1" />);
    const panel = await screen.findByRole('region', { name: 'Supplier credit — G S Enterprises' });
    expect(panel).toHaveTextContent('Owes us nothing.');
    fireEvent.click(within(panel).getByRole('button', { name: 'Add credit entry' }));
    const form = screen.getByRole('form', { name: 'Add credit entry' });
    expect(within(form).getByLabelText('Type')).toHaveValue('credit_given');
    expect(form).toHaveTextContent('adds to what they owe us');
    fireEvent.change(within(form).getByLabelText('Amount'), { target: { value: '5000' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send to accounts' }));
    expect(fetchMock).not.toHaveBeenCalled(); // reason is required
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Credit note CN-112' } });
    fireEvent.change(within(form).getByLabelText('Supplier payment (optional)'), { target: { value: 'PR-0088' } });
    const file = new File(['%PDF-1.4'], 'cn-112.pdf', { type: 'application/pdf' });
    fireEvent.change(within(form).getByLabelText('Proof (optional)'), { target: { files: [file] } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send to accounts' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.get('type')).toBe('credit_given');
    expect(body.get('amount')).toBe('5000');
    expect(body.get('reason')).toBe('Credit note CN-112');
    expect(body.get('paymentNumber')).toBe('PR-0088');
    expect((body.get('proof') as File).name).toBe('cn-112.pdf');
    expect(await screen.findByRole('status')).toHaveTextContent('Credit given to us ₹5,000 sent to accounts to approve. It counts once approved.');
  });

  it('procurement: the server\'s refusal is shown (e.g. it would take the balance below zero)', async () => {
    get.mockResolvedValue(page());
    fetchMock.mockResolvedValue({ ok: false, status: 409, json: async () => ({ message: 'G S Enterprises owes us nothing in INR — there is nothing to take off.' }) });
    wrap(<SupplierCreditPanel supplierId="s1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add credit entry' }));
    const form = screen.getByRole('form', { name: 'Add credit entry' });
    fireEvent.change(within(form).getByLabelText('Type'), { target: { value: 'adjustment_down' } });
    fireEvent.change(within(form).getByLabelText('Amount'), { target: { value: '100' } });
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'Double counted' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send to accounts' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('owes us nothing in INR');
  });

  it('accounts: no Add button; sees the waiting entry, what it is about, and can approve it', async () => {
    get.mockResolvedValue(page({
      balances: [{ currency: 'INR', owed: 0, owedText: '₹0', pending: 5000, pendingText: '₹5,000' }],
      entries: [given], can: { propose: false, writeOff: false },
    }));
    post.mockResolvedValue({ entry: { ...given, status: 'approved' } });
    wrap(<SupplierCreditPanel supplierId="s1" />);
    const panel = await screen.findByRole('region', { name: 'Supplier credit — G S Enterprises' });
    expect(panel).toHaveTextContent('+₹5,000 waiting for accounts');
    expect(within(panel).queryByRole('button', { name: 'Add credit entry' })).toBeNull();
    const row = within(panel).getByLabelText('Credit given to us ₹5,000');
    expect(row).toHaveTextContent('about payment PR-0088 · order #AB12 · dated 20 Nov 2026 · ref CN-112');
    expect(row).toHaveTextContent('Credit note CN-112');
    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/suppliers/credit/g1/approve', { note: '', rev: 0 }));
  });

  it('procurement: a waiting entry is edited with its date and reference, and a reason', async () => {
    get.mockResolvedValue(page({ entries: [{ ...given, can: { approve: false, decline: false, cancel: true, edit: true } }] }));
    post.mockResolvedValue({ entry: given });
    wrap(<SupplierCreditPanel supplierId="s1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = screen.getByRole('form', { name: 'Edit Credit given to us' });
    expect(within(form).getByLabelText('Date')).toHaveValue('20/11/2026'); // shown day first
    fireEvent.change(within(form).getByLabelText('Amount (INR)'), { target: { value: '4500' } });
    fireEvent.change(within(form).getByLabelText('Why are you changing it?'), { target: { value: 'CN revised' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/suppliers/credit/g1/edit', expect.objectContaining({
      amount: 4500, reason: 'CN revised', rev: 0, currency: 'INR', date: '2026-11-20', reference: 'CN-112',
    })));
  });

  it('admin: adds entries, and writes off only while something is owed', async () => {
    get.mockResolvedValue(page({ can: { propose: true, writeOff: true } }));
    const { unmount } = wrap(<SupplierCreditPanel supplierId="s1" />);
    expect(await screen.findByRole('button', { name: 'Add credit entry' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Write off' })).toBeNull();
    unmount();
    get.mockResolvedValue(page({ can: { propose: true, writeOff: true }, balances: [{ currency: 'INR', owed: 5000, owedText: '₹5,000', pending: 0, pendingText: '' }] }));
    wrap(<SupplierCreditPanel supplierId="s1" />);
    expect(await screen.findByRole('button', { name: 'Write off' })).toBeInTheDocument();
  });
});

describe('credit on a waiting payment (request detail)', () => {
  const base = {
    id: 'r1', number: 'PR-0200', status: 'submitted', statusLabel: 'Waiting for accounts', kind: 'supplier', currency: 'INR',
    amount: 20000, bill: null, credit: null, rev: 0, payee: { name: 'ARB Supplies', method: 'bank' }, supplier: { id: 's1' },
  } as unknown as import('./api').PaymentRequest;

  it('CreditSum shows the full bill, the credit used and what is left to pay', async () => {
    const { CreditSum } = await import('./RequestCredit');
    render(<CreditSum r={{ ...base, amount: 25000, bill: 40000, credit: { amount: 15000 } }} />);
    const sum = screen.getByLabelText('Supplier credit used');
    expect(sum).toHaveTextContent('Full bill₹40,000');
    expect(sum).toHaveTextContent('Supplier credit used− ₹15,000');
    expect(sum).toHaveTextContent('Remaining to pay₹25,000');
  });

  it('CreditSum: credit covering it all says nothing is transferred and it does not go to the admin', async () => {
    const { CreditSum } = await import('./RequestCredit');
    render(<CreditSum r={{ ...base, amount: 0, bill: 20000, credit: { amount: 20000 }, paidByCredit: true }} />);
    expect(screen.getByLabelText('Supplier credit used')).toHaveTextContent('Nothing — no transfer');
    expect(screen.getByLabelText('Supplier credit used')).toHaveTextContent('does not go to the admin to pay');
  });

  it('accounts uses the supplier\'s credit with one click; the server gets only the tick and the version shown', async () => {
    const { CreditControl } = await import('./RequestCredit');
    get.mockResolvedValue({ supplier: { ...ARB, credit: [{ currency: 'INR', owed: 8000, owedText: '₹8,000', pending: 0, pendingText: '' }] } });
    post.mockResolvedValue({ request: { ...base, amount: 12000, bill: 20000, credit: { amount: 8000 }, rev: 1 } });
    const onSaved = jest.fn();
    wrap(<CreditControl r={base} onSaved={onSaved} />);
    const panel = await screen.findByLabelText('Use supplier credit');
    expect(panel).toHaveTextContent('Using it: bill ₹20,000 − credit ₹8,000 = pay ₹12,000 · ₹0 credit left.');
    fireEvent.click(within(panel).getByRole('button', { name: 'Use supplier credit' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/payment-requests/r1/credit', { useCredit: true, rev: 0 });
  });

  it('a payment already using credit can take it off again', async () => {
    const { CreditControl } = await import('./RequestCredit');
    get.mockResolvedValue({ supplier: { ...ARB, credit: [] } });
    post.mockResolvedValue({ request: base });
    wrap(<CreditControl r={{ ...base, amount: 12000, bill: 20000, credit: { amount: 8000 }, rev: 1 }} onSaved={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Remove credit/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/payment-requests/r1/credit', { creditToUse: 0, rev: 1 }));
  });
});

describe('"No credit left" — where the credit went', () => {
  const INR0 = { ...ARB, credit: [] };
  const used = (id: string, number: string, amount: number, over: Partial<CreditEntry> = {}) => entry({
    id: `u-${id}-${over.kind ?? 'credit_used'}-${amount}`, kind: 'credit_used', status: 'approved', amount, signedAmount: -amount,
    paymentRequest: { id, number }, createdAt: '2027-01-02T11:00:00Z', ...over,
  });
  // India Motor Stores on 2 January 2027, newest first: ₹64,200 given, all of it used.
  const HISTORY = [
    used('p318', 'PR-0318', 3360), used('p319', 'PR-0319', 1560, { kind: 'credit_restored', signedAmount: 1560 }),
    used('p319', 'PR-0319', 31200), used('p318', 'PR-0318', 31200),
    entry({ id: 'g', kind: 'credit_given', status: 'approved', amount: 64200, signedAmount: 64200 }),
  ];
  const as = (team: string | null, ui: React.ReactElement) => wrap(
    <AuthContext.Provider value={{ user: team === 'admin' ? { role: 'admin' } : { role: 'staff', staff: { team } } } as never}>{ui}</AuthContext.Provider>,
  );
  const serve = (page: object) => get.mockImplementation(async (url: string) => {
    if (url.startsWith('/suppliers/s1/credit')) return { supplier: { id: 's1', name: 'ARB Supplies' }, balances: [], entries: [], nextAfter: null, can: {}, ...page };
    if (url.startsWith('/suppliers/s1')) return { supplier: INR0 };
    return { suppliers: [INR0], nextAfter: null };
  });
  const pick = async () => {
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'ar' } });
    fireEvent.click(await screen.findByRole('option', { name: /ARB Supplies/ }));
  };
  const form = <PaymentRequestForm supplier={{ orderId: 'o1', orderNumber: '#AB12', customer: 'Ravi', closedBy: 'Website', lines: [{ itemId: 'i1', name: 'Lift kit' }] }} onDone={jest.fn()} />;
  const creditCalls = () => get.mock.calls.filter(([u]) => String(u).includes('/s1/credit'));

  it('adds up each payment: used less given back, newest first; nothing for one given back in full, waiting or in another currency', () => {
    expect(creditUses(HISTORY, 'INR').map((u) => [u.number, u.amount])).toEqual([['PR-0318', 34560], ['PR-0319', 29640]]);
    expect(creditUses([used('a', 'PR-1', 100.1, { kind: 'credit_restored' }), used('a', 'PR-1', 100.1)], 'INR')).toEqual([]);
    expect(creditUses([used('a', 'PR-1', 5, { status: 'pending' }), used('b', 'PR-2', 5, { currency: 'USD' })], 'INR')).toEqual([]);
  });

  it.each(['procurement', 'accounts', 'admin'])('%s: the payment form says it is used up and lists the payments', async (team) => {
    serve({ entries: HISTORY });
    as(team, form);
    await pick();
    const box = await screen.findByLabelText('No supplier credit left');
    expect(box).toHaveTextContent('No credit left with ARB Supplies');
    expect(box).toHaveTextContent('PR-0318₹34,5602 Jan 2027');
    expect(box).toHaveTextContent('PR-0319₹29,640');
    expect(screen.queryByRole('checkbox', { name: /Use supplier credit/ })).toBeNull();
  });

  it('staff who may not see credit get nothing, and the credit history is not asked for', async () => {
    serve({ entries: HISTORY });
    as('operations', form);
    await pick();
    expect(screen.queryByLabelText('No supplier credit left')).toBeNull();
    expect(creditCalls()).toHaveLength(0);
  });

  it('a supplier who never gave us credit: no message', async () => {
    serve({});
    as('procurement', form);
    await pick();
    await waitFor(() => expect(creditCalls()).toHaveLength(1));
    expect(screen.queryByLabelText('No supplier credit left')).toBeNull();
  });

  it('credit still waiting for accounts is named; a long history shows five and points to the rest', async () => {
    serve({
      balances: [{ currency: 'INR', owed: 0, owedText: '₹0', pending: 5000, pendingText: '₹5,000' }],
      entries: Array.from({ length: 6 }, (_, i) => used(`p${i}`, `PR-010${i}`, 100)),
    });
    as('procurement', form);
    await pick();
    const box = await screen.findByLabelText('No supplier credit left');
    expect(box).toHaveTextContent('₹5,000 more is waiting for accounts');
    expect(within(box).getAllByRole('listitem')).toHaveLength(5);
    expect(box).toHaveTextContent('Older ones are in Suppliers, under Credit.');
  });

  it('the history could not be read: the form still works, with no message', async () => {
    get.mockImplementation(async (url: string) => { if (url.includes('/s1/credit')) throw new Error('down'); return { suppliers: [INR0], nextAfter: null }; });
    as('procurement', form);
    await pick();
    await waitFor(() => expect(creditCalls()).toHaveLength(1));
    expect(screen.queryByLabelText('No supplier credit left')).toBeNull();
    expect(screen.getByRole('button', { name: /Send for approval/ })).toBeEnabled();
  });

  it('on a waiting payment: shown when credit ran out before covering the bill, not when it covers all of it', async () => {
    const { CreditControl } = await import('./RequestCredit');
    const r = {
      id: 'r1', number: 'PR-0318', status: 'submitted', kind: 'supplier', currency: 'INR', amount: 3360, bill: 34560, credit: { amount: 31200 },
      rev: 1, payee: { name: 'ARB Supplies' }, supplier: { id: 's1' },
    } as unknown as import('./api').PaymentRequest;
    serve({ entries: HISTORY });
    const first = as('procurement', <CreditControl r={r} onSaved={jest.fn()} />);
    expect(await screen.findByLabelText('No supplier credit left')).toHaveTextContent('PR-0319');
    first.unmount();
    as('procurement', <CreditControl r={{ ...r, amount: 0, credit: { amount: 34560 } } as typeof r} onSaved={jest.fn()} />);
    await screen.findByRole('button', { name: /Remove credit/ });
    expect(screen.queryByLabelText('No supplier credit left')).toBeNull();
  });
});
