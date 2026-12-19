/**
 * Follow-ups → Website → Rescue. The price on the button is the server's quote, Send
 * carries back only the total that was shown, a blocked row cannot be sent, and the
 * list re-reads after a send instead of guessing the outcome.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CheckoutRescueList, { type RescueRow } from './CheckoutRescueList';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));

const row = (over: Partial<RescueRow> = {}): RescueRow => ({
  leadId: 'lead1', name: 'Rahul', phoneEnd: '1234', phone: null, amount: 62400, attempts: 2,
  reason: 'Payment failed', lastAt: '2026-12-19T06:00:00.000Z',
  items: [{ name: 'Android screen', variant: null, quantity: 1 }],
  followingUp: null, rescue: null, canSend: true, blocked: null, ...over,
});
const page = (rows: RescueRow[], extra = {}) => ({ rows, nextCursor: null, templateReady: true, canSend: true, lookbackDays: 30, gapDays: 3, ...extra });

beforeEach(() => { get.mockReset(); post.mockReset(); });
const renderList = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CheckoutRescueList /></QueryClientProvider>,
);

it('shows one card per customer with the amount, masked number and "not messaged yet"', async () => {
  get.mockResolvedValue(page([row()]));
  renderList();
  expect(await screen.findByText(/Rahul/)).toBeInTheDocument();
  expect(screen.getByText(/…1234/)).toBeInTheDocument();
  expect(screen.getByText('₹62,400')).toBeInTheDocument();
  expect(screen.getByText(/tried 2 times/)).toBeInTheDocument();
  expect(screen.getByText('Not messaged yet')).toBeInTheDocument();
});

it('checks today\'s price first, then sends only the total that was shown', async () => {
  get.mockImplementation((url: string) => url.includes('/quote')
    ? Promise.resolve({ total: 59900, previousTotal: 62400, changed: true, note: 'Today\'s price.', lines: [{ name: 'Android screen', variant: null, quantity: 1, price: 59900 }] })
    : Promise.resolve(page([row()])));
  post.mockResolvedValue({ outcome: 'sent', message: 'Sent on WhatsApp with a fresh payment link.', total: 59900 });
  renderList();
  fireEvent.click(await screen.findByRole('button', { name: /Send WhatsApp link/ }));
  expect(await screen.findByText(/they tried to pay ₹62,400/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Send ₹59,900 link/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/checkout-rescue/lead1/send', { expectedTotal: 59900 }));
  expect(await screen.findByText(/Sent on WhatsApp/)).toBeInTheDocument();
  // The list is read again from the server (no optimistic "sent" row).
  await waitFor(() => expect(get.mock.calls.filter((c) => c[0] === '/staff/checkout-rescue').length).toBeGreaterThan(1));
});

it('a server refusal (price moved, someone else sent) is shown and nothing is marked sent', async () => {
  get.mockImplementation((url: string) => url.includes('/quote')
    ? Promise.resolve({ total: 5000, previousTotal: 5000, changed: false, note: '', lines: [] })
    : Promise.resolve(page([row()])));
  post.mockRejectedValue({ rawData: { message: 'The price changed to ₹5,600 since you checked. Check it again before sending.' } });
  renderList();
  fireEvent.click(await screen.findByRole('button', { name: /Send WhatsApp link/ }));
  fireEvent.click(await screen.findByRole('button', { name: /Send ₹5,000 link/ }));
  expect(await screen.findByText(/price changed to ₹5,600/)).toBeInTheDocument();
});

it('a blocked row cannot be sent and says why', async () => {
  get.mockResolvedValue(page([row({ canSend: false, blocked: 'This customer replied STOP on WhatsApp. Call them instead.' })]));
  renderList();
  expect(await screen.findByRole('button', { name: /Send WhatsApp link/ })).toBeDisabled();
  expect(screen.getByText(/replied STOP/)).toBeInTheDocument();
});

it('says when the template is not approved yet', async () => {
  get.mockResolvedValue(page([], { templateReady: false }));
  renderList();
  expect(await screen.findByText(/waiting for Meta to approve/)).toBeInTheDocument();
  expect(screen.getByText(/Nobody to rescue/)).toBeInTheDocument();
});

it('pages with the cursor the server gave', async () => {
  get.mockImplementation((url: string) => Promise.resolve(url.includes('cursor=')
    ? page([row({ leadId: 'lead2', name: 'Priya' })])
    : { ...page([row()]), nextCursor: 'abc' }));
  renderList();
  fireEvent.click(await screen.findByRole('button', { name: /Show more/ }));
  expect(await screen.findByText(/Priya/)).toBeInTheDocument();
  expect(get).toHaveBeenCalledWith('/staff/checkout-rescue?cursor=abc');
});
