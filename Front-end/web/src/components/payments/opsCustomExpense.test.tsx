/**
 * Operations' Custom expense (owner, 2026-12-02): "these type of payments also should
 * create in their panel expenses … custom type, not select". The example was an
 * office-supplies request — creamer ₹625, coffee ₹144, 3 × garbage bags ₹229 = ₹1,456.
 *
 * What must hold:
 *   - the "Custom payment" button shows for a team whose server list has it
 *     (operations, accounts) and not for one whose list does not (marketing)
 *   - operations types its own title and item rows; the form sends the ROWS and the
 *     total it showed, never an amount (the server works it out and checks it)
 *   - the saved rows read as one card per item at phone width
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TeamPaymentsPage from '@/app/team/payments/page';
import CustomPaymentView from './CustomPaymentView';
import type { ExpenseOptions } from './api';

const get = jest.fn();
jest.mock('@/components/ui/RichTextBox', () => require('@/test-utils/richTextBoxMock'));
jest.mock('./slipReaderStatus', () => ({ slipReaderEnabled: () => Promise.resolve(false), resetSlipReaderForTests: () => {} }));
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: jest.fn(), put: jest.fn() },
}));
let mockTeam = 'operations';
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'staff', staff: { team: mockTeam, active: true } } }) }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ replace: jest.fn() }), usePathname: () => '/team/payments', useSearchParams: () => new URLSearchParams() }));
jest.mock('@/lib/hooks/useListParams', () => ({ useListParams: () => ({ values: { tab: 'requests' } }) }));
jest.mock('./PaymentRequestList', () => ({ __esModule: true, default: () => null }));
jest.mock('./subscriptions/SubscriptionList', () => ({ __esModule: true, default: () => null }));
jest.mock('./ReimbursementReport', () => ({ __esModule: true, default: () => null }));
jest.mock('./SupplierCredit', () => ({ __esModule: true, default: () => null }));
jest.mock('./SupplierBills', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { ensureCsrfToken: jest.fn().mockResolvedValue(undefined), getHeaders: () => ({ 'Content-Type': 'application/json', 'X-XSRF-TOKEN': 't' }) },
}));

const CUSTOM_OPTS = {
  modes: [{ value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'bank', label: 'Bank transfer' },
    { value: 'cheque', label: 'Cheque' }, { value: 'card', label: 'Card' }, { value: 'other', label: 'Other' }],
  maxRows: 50, maxRoundOff: 0.99, gstRates: [0, 5, 12, 18, 28], labels: [],
};
const OPTIONS: Record<string, ExpenseOptions> = {
  operations: {
    team: 'operations', baseCurrency: 'INR', currencies: [{ code: 'INR', label: 'Indian rupee (₹)' }],
    categories: [
      { value: 'reimbursement', label: 'Reimbursement', noteRequired: false },
      { value: 'custom', label: 'Custom payment', noteRequired: false },
      { value: 'fuel', label: 'Fuel', noteRequired: false },
      { value: 'other', label: 'Others', noteRequired: true },
    ],
    custom: CUSTOM_OPTS,
  },
  marketing: {
    team: 'marketing', baseCurrency: 'INR', currencies: [{ code: 'INR', label: 'Indian rupee (₹)' }],
    categories: [
      { value: 'reimbursement', label: 'Reimbursement', noteRequired: false },
      { value: 'meta_ads', label: 'Meta ads', noteRequired: false },
      { value: 'other', label: 'Others', noteRequired: true },
    ],
  },
};

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const type = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

let fetchMock: jest.Mock;
beforeEach(() => {
  mockTeam = 'operations';
  get.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url.startsWith('/payment-requests/expense-options')) return { options: OPTIONS[mockTeam] };
    if (url.startsWith('/staff/tasks')) return { tasks: [], nextCursor: null };
    if (url.startsWith('/suppliers')) return { suppliers: [], nextAfter: null };
    throw new Error(`unexpected GET ${url}`);
  });
  fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ request: { id: 'r1', number: 'PR-0200' } }) });
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('the Custom payment button', () => {
  it('operations sees it (its server list has Custom)', async () => {
    wrap(<TeamPaymentsPage />);
    expect(await screen.findByRole('button', { name: /Custom payment/ })).toBeInTheDocument();
  });

  it('marketing does not (its list has no Custom)', async () => {
    mockTeam = 'marketing';
    wrap(<TeamPaymentsPage />);
    await screen.findByRole('button', { name: /New expense/ });
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringMatching(/expense-options/)));
    expect(screen.queryByRole('button', { name: /Custom payment/ })).toBeNull();
  });
});

describe('operations raises an office-supplies request', () => {
  it('own title and item rows; sends the rows and the total shown, never an amount', async () => {
    wrap(<TeamPaymentsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Custom payment/ }));
    await screen.findByRole('group', { name: 'Custom payment' });
    expect(screen.queryByLabelText('Amount (₹)')).toBeNull();

    type('Category', 'Office supplies – November 2026');
    fireEvent.change(screen.getByLabelText('Payment mode'), { target: { value: 'card' } });
    type('Row 1 description', 'Nestlé Everyday Dairy Creamer – 1 kg');
    type('Row 1 rate', '625');
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    type('Row 2 description', 'Nescafé Classic Instant Coffee – 72 × 1 g');
    type('Row 2 rate', '144');
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }));
    type('Row 3 description', 'Crystal Garbage Bags XL – 8 pcs');
    type('Row 3 quantity', '3');
    type('Row 3 rate', '229');
    expect(screen.getByLabelText('Row 3 amount')).toHaveTextContent('₹687.00');
    expect(screen.getByLabelText('Grand total')).toHaveTextContent('₹1,456.00');
    type('Pay to', 'Amazon');

    fireEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = fetchMock.mock.calls[0][1].body as FormData;
    expect(body.get('category')).toBe('custom');
    expect(body.get('amount')).toBeNull();
    const custom = JSON.parse(String(body.get('custom')));
    expect(custom).toMatchObject({ label: 'Office supplies – November 2026', mode: 'card', clientTotal: '1456.00' });
    expect(custom.rows.map((r: { qty: string; rate: string }) => [r.qty, r.rate])).toEqual([['1', '625'], ['1', '144'], ['3', '229']]);
  });
});

describe('the saved rows at phone width', () => {
  it('one card per item: name, qty × rate, and its amount', () => {
    render(<CustomPaymentView c={{
      on: '2026-11-13', mode: 'card', modeLabel: 'Card', modeOther: '', label: 'Office supplies – November 2026',
      rows: [
        { description: 'Dairy Creamer – 1 kg', qty: 1, rate: 625, gstPct: 0, discount: 0, gst: 0, amount: 625 },
        { description: 'Garbage Bags XL – 8 pcs', qty: 3, rate: 229, gstPct: 0, discount: 0, gst: 0, amount: 687 },
      ],
      subtotal: 1312, discount: 0, gst: 0, roundOff: 0, extraLabel: '', extra: 0, total: 1312,
    }} />);
    const cards = within(screen.getByRole('list', { name: 'Items' })).getAllByRole('listitem');
    expect(cards).toHaveLength(2);
    expect(cards[1]).toHaveTextContent('Garbage Bags XL – 8 pcs');
    expect(cards[1]).toHaveTextContent('3 × ₹229.00');
    expect(cards[1]).toHaveTextContent('₹687.00');
  });
});
