/**
 * GTM gift coupons screen: sends only the salesperson's choices (never a price),
 * mirrors the owner's limits before asking the server, shows the server's refusal,
 * shows the new code, and lists each coupon's history (customer, status, order, shares).
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SalesCoupons, { DEFAULT_RULES, draftProblem, sharedText, type CouponDraft, type SalesCoupon } from './SalesCoupons';
import { emailMessage, offText, whatsappMessage } from './couponMessages';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const coupon = (over: Partial<SalesCoupon> = {}): SalesCoupon => ({
  id: 'c1', code: 'GTM7KQ2PX', name: "Rahul's Gift", type: 'fixed', value: 2000, maxDiscount: null, minOrder: 25000,
  expiresAt: '2026-12-22T11:00:00Z', createdAt: '2026-12-22T10:30:00Z', status: 'unused', order: null,
  customer: { phone: '9847012345', name: 'Rahul' }, shares: [], products: [], ...over,
});

const wrap = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SalesCoupons /></QueryClientProvider>,
);
const serve = (coupons: SalesCoupon[] = [], nextCursor: string | null = null) => {
  get.mockResolvedValue({ coupons, nextCursor, rules: DEFAULT_RULES, sellerName: 'Asha' });
};
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => { get.mockReset(); post.mockReset(); serve(); });

it('makes a coupon from the choices only (defaults ₹25,000 and 30 minutes), then shows the code', async () => {
  post.mockResolvedValue({ coupon: coupon() });
  wrap();
  fill('Coupon name', "Rahul's Gift");
  fill('Customer mobile', '+91 98470 12345');
  fill('Customer name', 'Rahul');
  fill('Rupees off', '2000');
  expect(screen.getByLabelText('Minimum order')).toHaveValue('25000');
  expect(screen.getByLabelText('Valid for')).toHaveValue('30');
  fireEvent.click(screen.getByRole('button', { name: 'Make gift coupon' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sales-coupons', {
    name: "Rahul's Gift", customerPhone: '9847012345', customerName: 'Rahul',
    type: 'fixed', value: 2000, minOrder: 25000, expiresInMinutes: 30,
  }));
  const ready = await screen.findByRole('status');
  expect(within(ready).getByText('GTM7KQ2PX')).toBeInTheDocument();
  expect(within(ready).getByText(/₹2,000 off on orders of ₹25,000\+/)).toBeInTheDocument();
});

it('stops above the limits before asking the server, and shows a server refusal', async () => {
  post.mockRejectedValue({ rawData: { message: 'You have made 10 coupons in the last 24 hours. Try again later.' } });
  wrap();
  fill('Coupon name', 'Gift');
  fill('Customer mobile', '9847012345');
  fill('Rupees off', '2600');
  expect(screen.getByRole('alert')).toHaveTextContent('At most ₹2,500 off');
  fill('Minimum order', '10000');
  fill('Rupees off', '1500');
  expect(screen.getByRole('alert')).toHaveTextContent('At most ₹1,000 off on a ₹10,000 minimum');
  fill('Minimum order', '9000');
  expect(screen.getByRole('alert')).toHaveTextContent('cannot be below ₹10,000');
  expect(screen.getByRole('button', { name: 'Make gift coupon' })).toBeDisabled();
  expect(post).not.toHaveBeenCalled();

  fill('Minimum order', '25000');
  fireEvent.click(screen.getByRole('radio', { name: '% off' }));
  fill('Percent off', '6');
  expect(screen.getByRole('alert')).toHaveTextContent('At most 5% off');
  fill('Percent off', '5');
  fireEvent.click(screen.getByRole('button', { name: 'Make gift coupon' }));
  expect(await screen.findByText(/made 10 coupons/)).toBeInTheDocument();
});

it('lists the history: customer, status, order link, shares; share buttons only while usable', async () => {
  serve([
    coupon({ shares: [{ channel: 'whatsapp', at: '2026-12-22T10:31:00Z' }] }),
    coupon({ id: 'c2', code: 'GTMUSED22', status: 'used', order: { id: 'o9', number: '#AB12CD34', total: 28000, paymentStatus: 'paid' } }),
    coupon({ id: 'c3', code: 'GTMOLD333', status: 'expired' }),
  ], 'next1');
  wrap();
  const list = await screen.findByRole('region', { name: 'My coupons' });
  const rows = await within(list).findAllByRole('listitem');
  expect(rows).toHaveLength(3);
  expect(within(rows[0]).getByText('Ready to use')).toBeInTheDocument();
  expect(within(rows[0]).getByText(/Rahul · 9847012345/)).toBeInTheDocument();
  expect(within(rows[0]).getByText(/Shared \(WhatsApp\)/)).toBeInTheDocument();
  expect(within(rows[0]).getByRole('button', { name: /Copy code/ })).toBeInTheDocument();
  expect(within(rows[1]).getByText('Used')).toBeInTheDocument();
  expect(within(rows[1]).getByRole('link', { name: '#AB12CD34' })).toHaveAttribute('href', '/team/orders/o9');
  expect(within(rows[1]).queryByRole('button', { name: /Copy/ })).toBeNull();
  expect(within(rows[2]).getByText('Expired')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
  await waitFor(() => expect(get).toHaveBeenCalledWith('/staff/sales-coupons?cursor=next1'));
});

it('checks a draft the same way the server does', () => {
  const ok: CouponDraft = { name: 'Gift', phone: '9847012345', customerName: '', type: 'fixed', value: '2500', minOrder: '25000', minutes: 30 };
  expect(draftProblem(ok, DEFAULT_RULES)).toBe('');
  expect(draftProblem({ ...ok, phone: '12345' }, DEFAULT_RULES)).not.toBe('');
  expect(draftProblem({ ...ok, name: 'ab' }, DEFAULT_RULES)).toMatch(/name/);
  expect(draftProblem({ ...ok, value: '99.5' }, DEFAULT_RULES)).toMatch(/whole rupees/);
  expect(sharedText([])).toBe('Not shared yet');
});

it('writes the WhatsApp and email messages from the server-made coupon', () => {
  const c = coupon();
  const wa = whatsappMessage(c, 'Asha');
  expect(wa).toContain("*Rahul's Gift*");
  expect(wa).toContain('*₹2,000 off* on your order of ₹25,000 or more.');
  expect(wa).toContain('Code: *GTM7KQ2PX*');
  expect(wa).toContain('— Asha, Autobacs India');
  const mail = emailMessage(c, 'Asha');
  expect(mail.subject).toBe('Your Autobacs India gift coupon: ₹2,000 off');
  expect(mail.body).toMatch(/^Dear Rahul,/);
  expect(mail.body).toContain('Coupon code: GTM7KQ2PX');
  expect(offText({ type: 'percentage', value: 5, maxDiscount: 2500 })).toBe('5% off (up to ₹2,500)');
});
