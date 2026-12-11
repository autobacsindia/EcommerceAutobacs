/**
 * Accounts Head + owner, 2026-12-11: every row in Order processing says B2B or
 * B2C — website orders too, not only GTM ones — and shows the customer's GSTIN
 * when the server sends it (B2B orders, for the people allowed to see it).
 */
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SalesOrdersList from './SalesOrdersList';
import { addressBar } from '@/test-utils/addressBarMock';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: jest.fn() } }));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));
jest.mock('qrcode.react', () => ({ QRCodeCanvas: () => <canvas /> }));
jest.mock('@/components/staff/work/WorkOrderPanel', () => ({ __esModule: true, default: () => null }));

const row = (id: string, extra: object = {}) => ({
  id, orderNumber: `#${id.toUpperCase()}`, createdAt: '2026-12-10T05:00:00.000Z', paidAt: '2026-12-10T05:10:00.000Z',
  status: 'processing', paymentStatus: 'paid', totalAmount: 1000, items: [],
  customer: { name: `Customer ${id}`, email: '', phone: '' }, shippingAddress: null, salesPerson: '', source: 'website',
  linkState: null, paymentLinkUrl: null, paymentLinkExpiresAt: null, razorpayPaymentId: null, paymentMethod: null,
  bankTransferPending: false, offlinePayment: null, hold: null, salesType: null, ...extra,
});

const renderList = (orders: object[]) => {
  get.mockImplementation((url: string) => Promise.resolve(url.includes('filter-options') ? { sellers: [] } : { orders, nextCursor: null }));
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SalesOrdersList mode="paid" stage="processing" />
    </QueryClientProvider>,
  );
};
const rowOf = async (name: string) => (await screen.findByText(name)).closest('li')!;

beforeEach(() => { get.mockReset(); addressBar.reset('/team/orders'); });

describe('Order processing rows: B2B / B2C and GSTIN', () => {
  it('a website B2B order shows the B2B badge and its GSTIN', async () => {
    renderList([row('web1', { buyerType: 'b2b', gstNumber: '32AAACR5055K1ZG' })]);
    const li = await rowOf('Customer web1');
    expect(within(li).getByText('B2B')).toHaveAttribute('title', 'Business order (with GSTIN)');
    expect(within(li).getByText('32AAACR5055K1ZG')).toBeInTheDocument();
  });

  it('a website retail order shows B2C and no GSTIN line at all', async () => {
    renderList([row('web2', { buyerType: 'b2c', gstNumber: null })]);
    const li = await rowOf('Customer web2');
    expect(within(li).getByText('B2C')).toBeInTheDocument();
    expect(within(li).queryByText(/GSTIN/)).not.toBeInTheDocument();
  });

  it('a B2B order without the GSTIN for this viewer shows the badge only', async () => {
    renderList([row('web3', { buyerType: 'b2b', gstNumber: null })]);
    const li = await rowOf('Customer web3');
    expect(within(li).getByText('B2B')).toBeInTheDocument();
    expect(within(li).queryByText(/GSTIN/)).not.toBeInTheDocument();
  });

  it('a GTM order keeps its sales-type badge and reason', async () => {
    renderList([row('gtm1', {
      source: 'sales', salesPerson: 'Asha', buyerType: 'b2b', gstNumber: '32AAACR5055K1ZG',
      salesType: { type: 'b2b', label: 'B2B', reason: 'Business order — no discount on the total.', shipBeforePayment: 'allowed', company: null, check: null, alert: null },
    })]);
    const li = await rowOf('Customer gtm1');
    expect(within(li).getByText('B2B')).toHaveAttribute('title', 'Business order — no discount on the total.');
    expect(within(li).getAllByText('B2B')).toHaveLength(1);
  });
});
