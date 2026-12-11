/**
 * Accounts head (2026-12-03): "when we click any activity or option it should go to
 * the concerned dashboard". Everything on the order page that is handled somewhere
 * else opens that place, in the viewer's own panel, focused on that item:
 *
 *   PR-xxxx (supplier payment / expense)   → Payments, opened on it          (every team)
 *   "Waiting for accounts approval"        → Waiting for approval, on it     (accounts, admin)
 *   Extra 1 · ₹500                         → Extra charges, its tab, ringed  (accounts, GTM sellers, admin)
 *   GST invoice box                        → GST invoices, its list, ringed  (accounts, admin)
 *
 * A role without that page gets plain text — never a link that ends on "Not authorized".
 */
import React, { type ReactElement } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AuthContext from '@/context/AuthContext';
import {
  approvalQueueHref, entityHref, extraChargeHref, gstInvoiceQueueHref, type Viewer,
} from '@/lib/entityLinks';
import { cleanFocusId } from '@/lib/useFocusTarget';
import { extraTabOf, type ExtraCharge } from './extras/api';
import { PaymentNumber, PaymentStatusPill } from './PaymentLinks';
import { SupplierPaymentRow, OrderOtherPayments } from './OrderSupplierPayments';
import { AdminOrderPayments } from './OrderSupplierBills';
import ApprovalsInbox from './ApprovalsInbox';
import ExtraChargeCard from './extras/ExtraChargeCard';
import ExtraChargesList from './extras/ExtraChargesList';
import GstInvoiceCard, { type GstInvoiceState } from '@/components/orders/GstInvoiceCard';
import GstInvoicesPending from '@/components/orders/GstInvoicesPending';
import type { OrderPayment } from './api';
import type { WorkOrder } from '@/components/staff/work/types';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: jest.fn(), put: jest.fn(), patch: jest.fn() },
}));
jest.mock('./slipReaderStatus', () => ({ slipReaderEnabled: () => Promise.resolve(false), resetSlipReaderForTests: () => {} }));
jest.mock('./PaymentRequestDetail', () => ({ __esModule: true, default: ({ id }: { id: string }) => <div data-testid="detail">{id}</div> }));
jest.mock('./PaymentRequestForm', () => ({ __esModule: true, default: () => null }));

beforeEach(() => get.mockReset());

const ID = 'a'.repeat(24);
const admin: Viewer = { role: 'admin' };
const staff = (team: string, extra: Partial<{ isHead: boolean; canSell: boolean }> = {}): Viewer => (
  { role: 'staff', team: team as never, isHead: false, canSell: false, ...extra }
);
const VIEWERS: [string, Viewer][] = [
  ['admin', admin],
  ['accounts', staff('accounts')],
  ['accounts head', staff('accounts', { isHead: true })],
  ['procurement', staff('procurement')],
  ['operations', staff('operations')],
  ['marketing', staff('marketing')],
  ['GTM head', staff('sales', { isHead: true, canSell: true })],
  ['GTM lead', staff('sales', { canSell: true })],
  ['GTM support (no selling)', staff('sales')],
  ['developer', staff('developer')],
  ['HR', staff('hr')],
  ['signed out / customer', null],
];

describe('resolver — every role × every order-page item', () => {
  const expected: Record<string, { payment: string | null; approval: string | null; extra: string | null; gst: string | null }> = {
    admin: {
      payment: `/admin/payments?view=all&status=all&open=${ID}`,
      approval: `/admin/approvals?focus=${ID}`,
      extra: `/admin/extra-charges?tab=paid&focus=${ID}`,
      gst: `/admin/gst-invoices?show=missing&focus=${ID}`,
    },
    accounts: {
      payment: `/team/payments?status=all&open=${ID}`,
      approval: `/team/approvals?focus=${ID}`,
      extra: `/team/extra-charges?tab=paid&focus=${ID}`,
      gst: `/team/gst-invoices?show=missing&focus=${ID}`,
    },
    'GTM lead': { payment: `/team/payments?status=all&open=${ID}`, approval: null, extra: `/team/extra-charges?tab=paid&focus=${ID}`, gst: null },
    'GTM head': { payment: `/team/payments?status=all&open=${ID}`, approval: null, extra: `/team/extra-charges?tab=paid&focus=${ID}`, gst: null },
    'signed out / customer': { payment: null, approval: null, extra: null, gst: null },
  };
  expected['accounts head'] = expected.accounts;
  const teamOnlyPayments = { payment: `/team/payments?status=all&open=${ID}`, approval: null, extra: null, gst: null };

  it.each(VIEWERS)('%s', (name, viewer) => {
    const want = expected[name] ?? teamOnlyPayments;
    expect(entityHref('payment', { id: ID }, viewer)).toBe(want.payment);
    expect(approvalQueueHref(viewer, ID)).toBe(want.approval);
    expect(extraChargeHref(viewer, ID, 'paid')).toBe(want.extra);
    expect(gstInvoiceQueueHref(viewer, ID)).toBe(want.gst);
  });

  it('nothing to point at → no link', () => {
    expect(approvalQueueHref(admin, '')).toBeNull();
    expect(approvalQueueHref(admin, null)).toBeNull();
    expect(extraChargeHref(admin, '  ')).toBeNull();
    expect(entityHref('payment', { id: '' }, admin)).toBeNull();
  });

  it('the extra-charge link names no tab when none is known; the GST list can open on "unsent"', () => {
    expect(extraChargeHref(admin, ID)).toBe(`/admin/extra-charges?focus=${ID}`);
    expect(gstInvoiceQueueHref(staff('accounts'), ID, 'unsent')).toBe(`/team/gst-invoices?show=unsent&focus=${ID}`);
    expect(gstInvoiceQueueHref(admin, '')).toBe('/admin/gst-invoices?show=missing');
  });

  it('an extra charge opens on the tab that holds it (same split as the server)', () => {
    const refund = (status: 'due' | 'processing' | 'completed' | 'failed') => ({ status, dueReason: '', method: null, reference: '', completedAt: null, failureReason: '', by: '' });
    expect(extraTabOf({ status: 'awaiting_accounts', refund: null })).toBe('awaiting_accounts');
    expect(extraTabOf({ status: 'approved', refund: null })).toBe('approved');
    expect(extraTabOf({ status: 'paid', refund: null })).toBe('paid');
    expect(extraTabOf({ status: 'paid', refund: refund('due') })).toBe('refund_due');
    expect(extraTabOf({ status: 'paid', refund: refund('failed') })).toBe('refund_due');
    expect(extraTabOf({ status: 'paid', refund: refund('completed') })).toBe('paid');
    expect(extraTabOf({ status: 'rejected', refund: null })).toBe('closed');
    expect(extraTabOf({ status: 'cancelled', refund: null })).toBe('closed');
  });

  it('only a database-id-shaped focus is used', () => {
    expect(cleanFocusId(ID)).toBe(ID);
    expect(cleanFocusId(`  ${ID} `)).toBe(ID);
    expect(cleanFocusId('"]<script>')).toBe('');
    expect(cleanFocusId(null)).toBe('');
  });
});

const users = {
  accounts: { role: 'staff', staff: { team: 'accounts', isHead: true } },
  procurement: { role: 'staff', staff: { team: 'procurement', isHead: false } },
  operations: { role: 'staff', staff: { team: 'operations', isHead: false } },
  gtmLead: { role: 'staff', staff: { team: 'sales', isHead: false, canSell: true } },
  admin: { role: 'admin' },
};
const as = (user: unknown, ui: ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthContext.Provider value={{ user } as never}>{ui}</AuthContext.Provider>
  </QueryClientProvider>,
);

const pay = (over: Partial<OrderPayment> = {}): OrderPayment => ({
  id: ID, number: 'PR-0191', status: 'submitted', statusLabel: 'Waiting for accounts approval', amount: 2000, itemIds: ['i1'],
  itemNames: ['Auxbeam light'], payee: 'Auxbeam QR', paidAt: null, createdAt: '2026-12-03T05:00:00Z', kind: 'supplier', ...over,
});

describe('payment rows on the order page', () => {
  it('accounts: PR number → Payments on it; "Waiting for accounts approval" → the approval queue on it; Slip still opens the slip', () => {
    as(users.accounts, <SupplierPaymentRow r={pay()} onOpen={jest.fn()} />);
    expect(screen.getByRole('link', { name: 'PR-0191' })).toHaveAttribute('href', `/team/payments?status=all&open=${ID}`);
    expect(screen.getByRole('link', { name: 'Waiting for accounts approval' })).toHaveAttribute('href', `/team/approvals?focus=${ID}`);
    expect(screen.getByRole('link', { name: /Slip/ })).toHaveAttribute('href', expect.stringContaining(ID));
  });

  it('procurement: PR number links; the approval badge is plain (not their queue)', () => {
    as(users.procurement, <SupplierPaymentRow r={pay()} onOpen={jest.fn()} />);
    expect(screen.getByRole('link', { name: 'PR-0191' })).toHaveAttribute('href', `/team/payments?status=all&open=${ID}`);
    expect(screen.queryByRole('link', { name: 'Waiting for accounts approval' })).toBeNull();
    expect(screen.getByText('Waiting for accounts approval')).toBeInTheDocument();
  });

  it('a decided payment\'s badge is plain even for accounts (nothing left to approve)', () => {
    as(users.accounts, <PaymentStatusPill r={pay({ status: 'approved', statusLabel: 'Approved' })} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Approved')).toBeInTheDocument();
  });

  it('admin: both go to the admin panel', () => {
    as(users.admin, <><PaymentNumber r={pay()} /><PaymentStatusPill r={pay()} /></>);
    expect(screen.getByRole('link', { name: 'PR-0191' })).toHaveAttribute('href', `/admin/payments?view=all&status=all&open=${ID}`);
    expect(screen.getByRole('link', { name: 'Waiting for accounts approval' })).toHaveAttribute('href', `/admin/approvals?focus=${ID}`);
  });

  it('no session (previews) → plain text, no broken link', () => {
    render(<SupplierPaymentRow r={pay()} onOpen={jest.fn()} />);
    expect(screen.queryByRole('link', { name: 'PR-0191' })).toBeNull();
    expect(screen.getByText('PR-0191')).toBeInTheDocument();
  });

  it('"Other payments for this order": each expense number and badge link the same way', () => {
    const order = { id: 'o1', orderNumber: 'AB-1' } as unknown as WorkOrder;
    const expense = pay({ id: 'b'.repeat(24), number: 'PR-0200', kind: 'expense', categoryLabel: 'Courier' } as Partial<OrderPayment>);
    as(users.accounts, <OrderOtherPayments order={order} requests={[expense]} />);
    const list = screen.getByRole('list', { name: 'Expenses still in progress' });
    expect(within(list).getByRole('link', { name: 'PR-0200' })).toHaveAttribute('href', `/team/payments?status=all&open=${'b'.repeat(24)}`);
    expect(within(list).getByRole('link', { name: 'Waiting for accounts approval' })).toHaveAttribute('href', `/team/approvals?focus=${'b'.repeat(24)}`);
  });

  // Procurement (2026-12-11): "they want the payment screenshot also with receipt" — on the
  // order, not only in the Payments drawer.
  it('a paid row shows the payment screenshot beside Receipt, opened through the same file route', () => {
    const paid = pay({ status: 'paid', statusLabel: 'Paid', proofs: [{ id: 'f1', contentType: 'image/jpeg' }] });
    as(users.procurement, <SupplierPaymentRow r={paid} onOpen={jest.fn()} />);
    expect(screen.getByRole('link', { name: /Receipt/ })).toHaveAttribute('href', `/api/v1/payment-requests/${ID}/slip`);
    const shot = screen.getByRole('link', { name: 'Payment screenshot for PR-0191' });
    expect(shot).toHaveAttribute('href', `/api/v1/payment-requests/${ID}/files/f1`);
    expect(shot).toHaveTextContent('Screenshot');
    expect(shot).toHaveAttribute('target', '_blank');
  });

  it('several screenshots are numbered, and a PDF one says so', () => {
    const paid = pay({ status: 'paid', statusLabel: 'Paid', proofs: [{ id: 'f1', contentType: 'image/png' }, { id: 'f2', contentType: 'application/pdf' }] });
    as(users.procurement, <SupplierPaymentRow r={paid} onOpen={jest.fn()} />);
    expect(screen.getByRole('link', { name: 'Payment screenshot 1 for PR-0191' })).toHaveTextContent('Screenshot 1');
    expect(screen.getByRole('link', { name: 'Payment screenshot 2 for PR-0191' })).toHaveTextContent('Screenshot 2 (PDF)');
  });

  it('no screenshot (none attached, or not this person\'s to open) → no link at all', () => {
    for (const proofs of [[], undefined]) {
      const { unmount } = as(users.operations, <SupplierPaymentRow r={pay({ status: 'paid', statusLabel: 'Paid', proofs })} onOpen={jest.fn()} />);
      expect(screen.queryByRole('link', { name: /screenshot/i })).toBeNull();
      expect(screen.getByRole('link', { name: /Receipt/ })).toBeInTheDocument();
      unmount();
    }
  });

  it('admin order page payments list shows the screenshot too', async () => {
    get.mockResolvedValue({ requests: [pay({ status: 'paid', statusLabel: 'Paid', proofs: [{ id: 'f9', contentType: 'image/jpeg' }] })], deals: [], bills: [] });
    as(users.admin, <AdminOrderPayments orderId="o1" />);
    expect(await screen.findByRole('link', { name: 'Payment screenshot for PR-0191' })).toHaveAttribute('href', `/api/v1/payment-requests/${ID}/files/f9`);
  });

  it('admin order page payments list links too', async () => {
    get.mockResolvedValue({ requests: [pay()], deals: [], bills: [] });
    as(users.admin, <AdminOrderPayments orderId="o1" />);
    expect(await screen.findByRole('link', { name: 'PR-0191' })).toHaveAttribute('href', `/admin/payments?view=all&status=all&open=${ID}`);
    expect(screen.getByRole('link', { name: 'Waiting for accounts approval' })).toHaveAttribute('href', `/admin/approvals?focus=${ID}`);
  });
});

const NONE = { edit: false, cancel: false, decide: false, sendLink: false, recordBank: false, refund: false };
const extra = (over: Partial<ExtraCharge> = {}): ExtraCharge => ({
  id: ID, orderId: 'o1', orderNumber: '#AB12', customer: { name: 'Test Buyer', city: 'Kochi' }, salesPerson: 'Asha', sequence: 1,
  amount: 500, reason: 'Extra fitting', status: 'approved', statusLabel: 'Approved — ask the customer to pay', requestedBy: 'Asha',
  requestedAt: '2026-11-01T10:00:00.000Z', decidedBy: 'Fathima', decidedAt: '2026-11-01T11:00:00.000Z', decisionNote: '', paidVia: null,
  paidAt: null, receiptNo: null, payUrl: null, payBy: null, bankTransferPending: false, refund: null, can: NONE, ...over,
});
const li = (el: HTMLElement) => el.closest('li') as HTMLElement;

describe('extra charges', () => {
  it('on the order page: "Extra 1 · ₹500" opens Extra charges on its tab, for accounts and GTM sellers', () => {
    const { unmount } = as(users.accounts, <ul><ExtraChargeCard extra={extra()} /></ul>);
    expect(screen.getByRole('link', { name: 'Extra 1 · ₹500' })).toHaveAttribute('href', `/team/extra-charges?tab=approved&focus=${ID}`);
    unmount();
    as(users.gtmLead, <ul><ExtraChargeCard extra={extra()} /></ul>);
    expect(screen.getByRole('link', { name: 'Extra 1 · ₹500' })).toHaveAttribute('href', `/team/extra-charges?tab=approved&focus=${ID}`);
  });

  it('operations has no Extra charges page → plain text', () => {
    as(users.operations, <ul><ExtraChargeCard extra={extra()} /></ul>);
    expect(screen.queryByRole('link', { name: 'Extra 1 · ₹500' })).toBeNull();
    expect(screen.getByText('Extra 1 · ₹500')).toBeInTheDocument();
  });

  it('on the Extra charges list itself the title is not a link back to the list', () => {
    as(users.accounts, <ul><ExtraChargeCard extra={extra()} showOrder /></ul>);
    expect(screen.queryByRole('link', { name: /Extra 1/ })).toBeNull();
  });

  it('the list opens on the tab from the address and rings the focused charge', async () => {
    get.mockResolvedValue({ extras: [extra({ id: 'c'.repeat(24), sequence: 2 }), extra()], nextCursor: null });
    as(users.accounts, <ExtraChargesList initialTab="approved" focus={ID} />);
    const focused = li(await screen.findByText(/Extra 1 ·/));
    expect(get).toHaveBeenCalledWith('/staff/extra-charges?tab=approved');
    expect(focused).toHaveAttribute('aria-current', 'true');
    expect(focused.className).toMatch(/ring-2/);
    expect(li(screen.getByText(/Extra 2 ·/))).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('tab', { name: 'Waiting for customer' })).toHaveAttribute('aria-selected', 'true');
  });

  it('an unknown tab falls back to the default; a focused charge that is not loaded is explained', async () => {
    get.mockResolvedValue({ extras: [], nextCursor: 'next' });
    as(users.accounts, <ExtraChargesList initialTab="nope" focus={ID} />);
    expect(await screen.findByText(/further down this list/)).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/staff/extra-charges?tab=awaiting_accounts');
  });
});

describe('Waiting for approval, opened from an order', () => {
  it('opens the focused payment and rings its row', async () => {
    get.mockImplementation((url: string) => {
      if (url.startsWith('/payment-requests')) {
        return Promise.resolve({
          requests: [{ id: ID, number: 'PR-0191', kind: 'supplier', amount: 2000, payee: { name: 'Auxbeam QR' }, requestedBy: 'Aromal', teamLabel: 'Procurement', createdAt: '2026-12-03T05:00:00Z', can: { approve: true, decline: true } }],
          nextCursor: null, summary: { count: 1, total: 2000, capped: false },
        });
      }
      if (url.startsWith('/suppliers/credit/pending')) return Promise.resolve({ entries: [], nextAfter: null });
      return Promise.resolve({ changes: [], nextAfter: null });
    });
    as(users.accounts, <ApprovalsInbox focus={ID} />);
    expect(screen.getByTestId('detail')).toHaveTextContent(ID);
    const row = await screen.findByRole('listitem', { name: /PR-0191/ });
    await waitFor(() => expect(row).toHaveAttribute('aria-current', 'true'));
  });

  it('no focus → nothing opens by itself', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/payment-requests')
      ? { requests: [], nextCursor: null, summary: { count: 0, total: 0, capped: false } }
      : { entries: [], changes: [], nextAfter: null }));
    as(users.accounts, <ApprovalsInbox />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByTestId('detail')).toBeNull();
  });
});

describe('GST invoice', () => {
  const inv: GstInvoiceState = {
    orderId: 'o1', orderRef: 'AB-1234ABCD', status: 'shipped', dispatched: true, customerEmail: 'ravi@example.com',
    uploaded: false, number: '', date: '', fileName: '', version: 0, uploadedByName: '', uploadedAt: null,
    sendCount: 0, sentCount: 0, sending: false, lastSendFailed: false, lastSentAt: null, lastSentTo: '', sentFileIsOld: false, history: [],
  };

  it('the order\'s invoice box links to the GST invoices list, on the list this order is in', async () => {
    get.mockResolvedValue({ invoice: inv });
    as(users.accounts, <GstInvoiceCard orderId={ID} />);
    expect(await screen.findByRole('link', { name: 'All GST invoices' })).toHaveAttribute('href', `/team/gst-invoices?show=missing&focus=${ID}`);
  });

  it('uploaded but not sent → the "unsent" list; admin → the admin page', async () => {
    get.mockResolvedValue({ invoice: { ...inv, uploaded: true, number: 'INV-1', date: '2026-12-02', version: 1 } });
    as(users.admin, <GstInvoiceCard orderId={ID} />);
    expect(await screen.findByRole('link', { name: 'All GST invoices' })).toHaveAttribute('href', `/admin/gst-invoices?show=unsent&focus=${ID}`);
  });

  it('a role without the GST invoices page gets no link', async () => {
    get.mockResolvedValue({ invoice: inv });
    as(users.procurement, <GstInvoiceCard orderId={ID} />);
    await screen.findByText(/GST invoice \(Zoho\)/);
    expect(screen.queryByRole('link', { name: 'All GST invoices' })).toBeNull();
  });

  it('the GST invoices list opens on the list from the address and rings the order', async () => {
    get.mockResolvedValue({ orders: [{ orderId: ID, orderRef: 'AB-1', status: 'shipped', customer: 'Ravi', total: 1999, placedAt: '2026-12-01T00:00:00Z', dispatchedAt: null, number: 'INV-1' }], nextCursor: null });
    as(users.accounts, <GstInvoicesPending initialShow="unsent" focus={ID} />);
    const row = li(await screen.findByText('AB-1'));
    expect(get).toHaveBeenCalledWith('/gst-invoices/pending?show=unsent');
    expect(row).toHaveAttribute('aria-current', 'true');
  });
});
