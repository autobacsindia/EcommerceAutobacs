/**
 * Custom payment (accounts): the line-items form, its live totals, and what it sends.
 *
 * What must hold (the server works out every figure again and refuses a different total):
 *   - rows can be added and removed; each row shows its amount; the totals update live
 *   - GST, discount, round-off and the extra line are summed like the server does (paise)
 *   - it sends the ROWS and the total shown (`clientTotal`), never an `amount`
 *   - mistakes are said before sending (no rows, no mode, no payee)
 *   - the detail shows the server's breakdown; the edit form sends edited rows
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PaymentRequestForm from './PaymentRequestForm';
import EditPaymentRequest from './EditPaymentRequest';
import CustomPaymentView from './CustomPaymentView';
import type { ExpenseOptions, PaymentRequest } from './api';
import { autoRoundOff, emptyCustom, emptyRow, figures, rupeesInWords, type CustomDraft } from './customPayment';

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

const ACCOUNTS: ExpenseOptions = {
  team: 'accounts', baseCurrency: 'INR',
  currencies: [{ code: 'INR', label: 'Indian rupee (₹)' }, { code: 'USD', label: 'US dollar' }],
  categories: [
    { value: 'reimbursement', label: 'Reimbursement', noteRequired: false },
    { value: 'custom', label: 'Custom payment', noteRequired: false },
    { value: 'gst', label: 'GST', noteRequired: true },
  ],
  custom: {
    modes: [{ value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'bank', label: 'Bank transfer' },
      { value: 'cheque', label: 'Cheque' }, { value: 'card', label: 'Card' }, { value: 'other', label: 'Other' }],
    maxRows: 50, maxRoundOff: 0.99, gstRates: [0, 5, 12, 18, 28], labels: ['Office repair', 'Pooja items'],
  },
};

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);

const SAVED = {
  on: '2026-11-30', mode: 'upi', modeLabel: 'UPI', modeOther: '', label: 'Office repair',
  rows: [
    { description: 'Door lock', qty: 2, rate: 500, gstPct: 18, discount: 0, gst: 180, amount: 1180 },
    { description: 'Labour', qty: 1, rate: 300, gstPct: 0, discount: 0, gst: 0, amount: 300 },
  ],
  subtotal: 1300, discount: 0, gst: 180, roundOff: 0, extraLabel: '', extra: 0, total: 1480,
};
const base: PaymentRequest = {
  id: 'r9', number: 'PR-0909', kind: 'expense', status: 'submitted', statusLabel: 'Waiting for accounts',
  team: 'accounts', teamLabel: 'Accounts', requestedBy: 'Fathima', amount: 1480, category: 'custom',
  categoryLabel: 'Custom payment – Office repair', description: '', custom: SAVED,
  payee: { name: 'Ravi Locksmith', method: '' }, order: null, itemNames: [], customer: null, closedBy: '',
  files: [], payment: null, decisionNote: '', createdAt: '2026-11-30T05:00:00Z', history: [],
  can: { approve: true, decline: true, pay: false, hold: false, cancel: true, edit: true },
};

let fetchMock: jest.Mock;
beforeEach(() => {
  get.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url.startsWith('/payment-requests/expense-options')) return { options: ACCOUNTS };
    if (url.startsWith('/staff/tasks')) return { tasks: [], nextCursor: null };
    throw new Error(`unexpected GET ${url}`);
  });
  fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ request: base }) });
  global.fetch = fetchMock as unknown as typeof fetch;
});
const sent = () => fetchMock.mock.calls[0][1].body as FormData;
const type = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

describe('the figures (a preview the server re-checks)', () => {
  const draft = (rows: Partial<ReturnType<typeof emptyRow>>[], more: Partial<CustomDraft> = {}): CustomDraft => ({
    ...emptyCustom(), mode: 'cash', label: 'X', rows: rows.map((r) => ({ ...emptyRow(), ...r })), ...more,
  });

  it('qty × rate − discount + GST, summed in paise', () => {
    const f = figures(draft([
      { description: 'Door lock', qty: '2', rate: '500', gstPct: '18' },
      { description: 'Service', qty: '1', rate: '1000', gstPct: '18', discount: '100' },
      { description: 'Cable', qty: '1.5', rate: '99.99', gstPct: '18' },
    ]));
    expect(f.rows.map((r) => r?.totalPaise)).toEqual([118000, 106200, 17699]);
    expect(f).toMatchObject({ subtotalPaise: 214999, discountPaise: 10000, gstPaise: 36900, totalPaise: 241899, problem: '' });
  });

  it('0% or blank GST adds nothing; blank rows are ignored', () => {
    const f = figures(draft([{ description: 'Tea', qty: '3', rate: '20', gstPct: '0' }, { description: 'Snacks', qty: '2', rate: '35.5' }, {}]));
    expect(f.totalPaise).toBe(13100);
    expect(f.rows[2]).toBeNull();
  });

  it('round-off and an extra deduction; the Round button picks the round-off', () => {
    const d = draft([{ description: 'Paint', qty: '1', rate: '999.40' }], { extraLabel: 'TDS', extra: '-10' });
    expect(autoRoundOff(d)).toBe('-0.40'); // 989.40 → 989
    expect(figures({ ...d, roundOff: '-0.40' }).totalPaise).toBe(98900);
  });

  it('says what to fix: no rows, zero qty, discount above the row, round-off of ₹1, unnamed extra', () => {
    expect(figures(draft([{}])).problem).toMatch(/at least one row/);
    expect(figures(draft([{ description: 'Bolt', qty: '0', rate: '10' }])).problem).toMatch(/quantity must be more than 0/);
    expect(figures(draft([{ description: 'Bolt', qty: '1', rate: '10', discount: '11' }])).problem).toMatch(/discount is more/);
    expect(figures(draft([{ description: 'Bolt', qty: '1', rate: '10' }], { roundOff: '1' })).problem).toMatch(/Round-off/);
    expect(figures(draft([{ description: 'Bolt', qty: '1', rate: '10' }], { extra: '5' })).problem).toMatch(/Name the extra/);
    expect(figures(draft([{ description: 'Free', qty: '1', rate: '0' }])).problem).toMatch(/at least ₹1/);
  });

  it('amount in words, Indian grouping', () => {
    expect(rupeesInWords(148000)).toBe('Rupees One Thousand Four Hundred Eighty Only');
    expect(rupeesInWords(12345678950)).toBe('Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine and Fifty Paise Only');
  });
});

describe('the Custom payment form', () => {
  it('adds and removes rows, totals live, and sends the rows with the total shown — never an amount', async () => {
    wrap(<PaymentRequestForm preset="custom" onDone={() => {}} />);
    await screen.findByRole('group', { name: 'Custom payment' });
    expect(screen.getByText('New custom payment')).toBeInTheDocument();
    // No typed amount and no currency: the rows make the amount, always rupees.
    expect(screen.queryByLabelText('Amount (₹)')).toBeNull();
    expect(screen.queryByLabelText('Currency')).toBeNull();

    type('Row 1 description', 'Door lock');
    type('Row 1 quantity', '2');
    type('Row 1 rate', '500');
    type('Row 1 GST %', '18');
    expect(screen.getByLabelText('Row 1 amount')).toHaveTextContent('₹1,180.00');
    expect(screen.getByLabelText('Grand total')).toHaveTextContent('₹1,180.00');

    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    type('Row 2 description', 'Labour');
    type('Row 2 rate', '300');
    expect(screen.getByLabelText('Grand total')).toHaveTextContent('₹1,480.00');
    const totals = screen.getByRole('definition', { name: 'Grand total' }).closest('dl') as HTMLElement;
    expect(within(totals).getByText('GST').nextSibling).toHaveTextContent('₹180.00');
    expect(screen.getByText('Rupees One Thousand Four Hundred Eighty Only')).toBeInTheDocument();

    // A third row, then removed: the total goes back.
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    type('Row 3 description', 'Paint');
    type('Row 3 rate', '700');
    expect(screen.getByLabelText('Grand total')).toHaveTextContent('₹2,180.00');
    fireEvent.click(screen.getByRole('button', { name: 'Remove row 3' }));
    expect(screen.queryByLabelText('Row 3 description')).toBeNull();
    expect(screen.getByLabelText('Grand total')).toHaveTextContent('₹1,480.00');

    // Not sendable yet: no mode.
    type('Category', 'Office repair');
    type('Pay to', 'Ravi Locksmith');
    fireEvent.submit(screen.getByRole('form', { name: 'Expense request' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose the payment mode.');
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Payment mode'), { target: { value: 'upi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = sent();
    expect(body.get('category')).toBe('custom');
    expect(body.get('amount')).toBeNull();
    expect(body.get('clientId')).toBeTruthy();
    expect(JSON.parse(String(body.get('payee')))).toMatchObject({ name: 'Ravi Locksmith' });
    const custom = JSON.parse(String(body.get('custom')));
    expect(custom).toMatchObject({ mode: 'upi', label: 'Office repair', clientTotal: '1480.00' });
    expect(custom.rows).toEqual([
      { description: 'Door lock', qty: '2', rate: '500', gstPct: '18', discount: '' },
      { description: 'Labour', qty: '1', rate: '300', gstPct: '', discount: '' },
    ]);
  });

  it('the last row cannot be removed — it is cleared instead', async () => {
    wrap(<PaymentRequestForm preset="custom" onDone={() => {}} />);
    await screen.findByRole('group', { name: 'Custom payment' });
    type('Row 1 description', 'Door lock');
    fireEvent.click(screen.getByRole('button', { name: 'Remove row 1' }));
    expect(screen.getByLabelText('Row 1 description')).toHaveValue('');
  });

  it('a custom payment needs “Pay to” and at least one row', async () => {
    wrap(<PaymentRequestForm preset="custom" onDone={() => {}} />);
    await screen.findByRole('group', { name: 'Custom payment' });
    fireEvent.change(screen.getByLabelText('Payment mode'), { target: { value: 'cash' } });
    type('Category', 'Office repair');
    fireEvent.submit(screen.getByRole('form', { name: 'Expense request' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least one row/);
    type('Row 1 description', 'Bolt');
    type('Row 1 rate', '10');
    fireEvent.submit(screen.getByRole('form', { name: 'Expense request' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Pay to/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('a saved custom payment', () => {
  it('the detail shows the server’s rows and totals, marked Custom', () => {
    render(<CustomPaymentView c={SAVED} />);
    expect(screen.getByText('Custom')).toBeInTheDocument();
    expect(screen.getAllByText('Door lock').length).toBeGreaterThan(0);
    expect(screen.getByText('₹180.00 (18%)')).toBeInTheDocument();
    expect(screen.getByText('₹1,480.00')).toBeInTheDocument();
  });

  it('the edit form loads its rows and sends the edited rows with the new total', async () => {
    wrap(<EditPaymentRequest r={base} onDone={() => {}} onCancel={() => {}} />);
    await screen.findByRole('group', { name: 'Custom payment' });
    expect(screen.getByLabelText('Row 2 description')).toHaveValue('Labour');
    expect(screen.getByLabelText('Grand total')).toHaveTextContent('₹1,480.00');
    type('Row 1 discount', '100');
    expect(screen.getByLabelText('Grand total')).toHaveTextContent('₹1,362.00');
    fireEvent.change(screen.getByPlaceholderText(/Wrong amount/), { target: { value: 'Locksmith gave a discount' } });
    fireEvent.click(screen.getByRole('button', { name: /Save/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = sent();
    const custom = JSON.parse(String(body.get('custom')));
    expect(custom.clientTotal).toBe('1362.00');
    expect(custom.rows[0]).toMatchObject({ description: 'Door lock', discount: '100' });
    expect(body.get('category')).toBe('custom');
  });
});
