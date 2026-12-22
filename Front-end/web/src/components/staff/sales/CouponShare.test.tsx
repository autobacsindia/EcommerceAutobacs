/**
 * Sending a gift coupon: the card shows the server-made coupon, WhatsApp opens a
 * chat with the customer's number and the message, Email opens the mail app, and
 * each send is noted in the coupon's history.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CouponShare, { emailLink, whatsappLink } from './CouponShare';
import type { CouponForMessage } from './couponMessages';

const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { post: (...a: unknown[]) => post(...a) } }));
jest.mock('html-to-image', () => ({ toBlob: jest.fn(() => Promise.resolve(new Blob(['png'], { type: 'image/png' }))) }));

const c: CouponForMessage = {
  code: 'GTM7KQ2PX', name: "Rahul's Gift", type: 'fixed', value: 2000, maxDiscount: null, minOrder: 25000,
  expiresAt: '2026-12-22T11:00:00Z', customer: { phone: '9847012345', name: 'Rahul' },
};

const wrap = () => render(
  <QueryClientProvider client={new QueryClient()}><CouponShare coupon={c} couponId="c1" seller="Asha" /></QueryClientProvider>,
);

beforeEach(() => { post.mockReset(); post.mockResolvedValue({ ok: true }); });

it('shows the gift card with the amount, minimum, code and customer', () => {
  wrap();
  const card = screen.getByTestId('gift-card');
  expect(within(card).getByText('₹2,000')).toBeInTheDocument();
  expect(within(card).getByText('on your order of ₹25,000 or more')).toBeInTheDocument();
  expect(within(card).getByText('GTM7KQ2PX')).toBeInTheDocument();
  expect(within(card).getByText('For Rahul')).toBeInTheDocument();
  expect(within(card).getByText("Rahul's Gift")).toBeInTheDocument();
});

it('WhatsApp opens the customer\'s chat with the message and notes the share', async () => {
  wrap();
  const wa = screen.getByRole('link', { name: /WhatsApp/ });
  expect(wa).toHaveAttribute('href', whatsappLink(c, 'Asha'));
  expect(wa.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/919847012345\?text=/);
  expect(decodeURIComponent(wa.getAttribute('href')!.split('text=')[1])).toContain('Code: *GTM7KQ2PX*');
  fireEvent.click(wa);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sales-coupons/c1/share', { channel: 'whatsapp' }));
});

it('Email opens the mail app with subject and body, and notes the share', async () => {
  wrap();
  const mail = screen.getByRole('link', { name: /Email/ });
  expect(mail).toHaveAttribute('href', emailLink(c, 'Asha'));
  expect(decodeURIComponent(mail.getAttribute('href')!)).toContain('subject=Your Autobacs India gift coupon: ₹2,000 off');
  fireEvent.click(mail);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sales-coupons/c1/share', { channel: 'email' }));
});

it('Download makes a PNG of the card and notes it', async () => {
  const created = jest.fn(() => 'blob:x');
  Object.assign(URL, { createObjectURL: created, revokeObjectURL: jest.fn() });
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  wrap();
  fireEvent.click(screen.getByRole('button', { name: /Download card/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sales-coupons/c1/share', { channel: 'download' }));
  expect(created).toHaveBeenCalled();
  expect(click).toHaveBeenCalled();
  click.mockRestore();
});

it('a failed history note never blocks sending', async () => {
  post.mockRejectedValue(new Error('offline'));
  wrap();
  fireEvent.click(screen.getByRole('link', { name: /WhatsApp/ }));
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(screen.queryByRole('alert')).toBeNull();
});
