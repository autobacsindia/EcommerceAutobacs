/**
 * GTM Coupons screen: picks products from the catalogue search, sends only ids +
 * discount + expiry (never a price), blocks above the 10% rule before asking the
 * server, shows the server's refusal, shows the new code with a customer message,
 * and lists each coupon with its status and order.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SalesCoupons, { customerMessage, endOfDayIST, type SalesCoupon } from './SalesCoupons';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const RULES = { maxPercent: 10, maxProducts: 20, maxExpiryDays: 180 };
const guard = { id: 'p1', name: 'Bumper guard', sku: 'BG1', image: '', price: 12000, available: true, variants: [] };
const coupon = (over: Partial<SalesCoupon> = {}): SalesCoupon => ({
  id: 'c1', code: 'GTM7KQ2PX', type: 'percentage', value: 5, expiresAt: null, createdAt: '2026-12-14T06:00:00Z',
  status: 'unused', order: null, products: [{ id: 'p1', name: 'Bumper guard', slug: 'bumper-guard' }], ...over,
});

const wrap = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SalesCoupons /></QueryClientProvider>,
);
const serve = (coupons: SalesCoupon[] = [], nextCursor: string | null = null) => {
  get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/staff/sales/products')
    ? { products: [guard] }
    : { coupons, nextCursor, rules: RULES }));
};

async function pickGuard() {
  fireEvent.change(screen.getByLabelText('Search products'), { target: { value: 'bumper' } });
  fireEvent.click(await screen.findByRole('option', { name: /Bumper guard/ }));
  expect(within(screen.getByRole('list', { name: 'Products picked' })).getByText(/Bumper guard/)).toBeInTheDocument();
}

beforeEach(() => { get.mockReset(); post.mockReset(); serve(); });

it('makes a coupon from ids + discount + expiry only, then shows the code and the message', async () => {
  post.mockResolvedValue({ coupon: coupon({ expiresAt: '2026-12-20T18:29:59Z' }) });
  wrap();
  await pickGuard();
  fireEvent.change(screen.getByLabelText('Percent off'), { target: { value: '5' } });
  fireEvent.change(screen.getByLabelText('Expires on'), { target: { value: '2026-12-20' } });
  fireEvent.click(screen.getByRole('button', { name: 'Make coupon code' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sales-coupons', {
    productIds: ['p1'], type: 'percentage', value: 5, expiresAt: '2026-12-20T23:59:59+05:30',
  }));
  const ready = await screen.findByRole('status');
  expect(within(ready).getByText('GTM7KQ2PX')).toBeInTheDocument();
  expect(within(ready).getByText(/5% off on Bumper guard/)).toBeInTheDocument();
});

it('stops above 10% before asking the server, and shows a server refusal', async () => {
  post.mockRejectedValue({ rawData: { message: 'At most ₹1200 off: 10% of the cheapest product picked.' } });
  wrap();
  await pickGuard();
  fireEvent.change(screen.getByLabelText('Percent off'), { target: { value: '15' } });
  expect(screen.getByRole('alert')).toHaveTextContent('At most 10% off');
  expect(screen.getByRole('button', { name: 'Make coupon code' })).toBeDisabled();

  fireEvent.click(screen.getByRole('radio', { name: '₹ off' }));
  fireEvent.change(screen.getByLabelText('Rupees off'), { target: { value: '5000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Make coupon code' }));
  expect(await screen.findByText(/At most ₹1200 off/)).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith('/staff/sales-coupons', { productIds: ['p1'], type: 'fixed', value: 5000 });
});

it('lists my coupons with status, order link and copy buttons only while unused', async () => {
  serve([
    coupon(),
    coupon({ id: 'c2', code: 'GTMUSED22', status: 'used', order: { id: 'o9', number: '#AB12CD34', total: 11400, paymentStatus: 'paid' } }),
    coupon({ id: 'c3', code: 'GTMOLD333', status: 'expired', expiresAt: '2026-12-01T18:29:59Z' }),
  ], 'next1');
  wrap();
  const list = await screen.findByRole('region', { name: 'My coupons' });
  const rows = await within(list).findAllByRole('listitem');
  expect(rows).toHaveLength(3);
  expect(within(rows[0]).getByText('Not used yet')).toBeInTheDocument();
  expect(within(rows[0]).getByRole('button', { name: /Copy code/ })).toBeInTheDocument();
  expect(within(rows[1]).getByText('Used')).toBeInTheDocument();
  expect(within(rows[1]).getByRole('link', { name: '#AB12CD34' })).toHaveAttribute('href', '/team/orders/o9');
  expect(within(rows[1]).queryByRole('button', { name: /Copy/ })).toBeNull();
  expect(within(rows[2]).getByText('Expired')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  await waitFor(() => expect(get).toHaveBeenCalledWith('/staff/sales-coupons?cursor=next1'));
});

it('builds the customer message and the end-of-day expiry', () => {
  expect(endOfDayIST('2026-12-20')).toBe('2026-12-20T23:59:59+05:30');
  expect(customerMessage(coupon({ type: 'fixed', value: 500 }))).toBe(
    'Your Autobacs coupon: GTM7KQ2PX — ₹500 off on Bumper guard. Add it to your cart on autobacsindia.com and enter the code at checkout. One-time use.',
  );
});
