/**
 * "Send review request" on a delivered order: shown to the sales team and admin only;
 * nothing for an order that is not delivered; a sent order reads "sent on <date> by
 * <name>" with no button; a blocked one shows why with the button disabled; "Sent"
 * appears only after the server says so (never optimistic).
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AuthContext from '@/context/AuthContext';
import apiClient from '@/lib/api-client';
import ReviewWhatsAppButton from './ReviewWhatsAppButton';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const get = apiClient.get as jest.Mock;
const post = apiClient.post as jest.Mock;

const SALES = { role: 'staff', staff: { team: 'sales', isHead: false } };
const ACCOUNTS = { role: 'staff', staff: { team: 'accounts', isHead: false } };

function renderAs(user: object | null) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={{ user } as never}>
        <ReviewWhatsAppButton orderId="O1" />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => { get.mockReset(); post.mockReset(); });

it('is not shown, and asks nothing, for staff outside sales', async () => {
  renderAs(ACCOUNTS);
  await new Promise((r) => setTimeout(r, 0));
  expect(get).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /send review request/i })).toBeNull();
});

it('is not shown for an order that is not delivered', async () => {
  get.mockResolvedValue({ delivered: false, sent: null, blocked: 'Only a delivered order can be asked for a review.', googleIncluded: false });
  renderAs(SALES);
  await waitFor(() => expect(get).toHaveBeenCalledWith('/staff/sales-inbox/reviews/O1/whatsapp'));
  expect(screen.queryByRole('button', { name: /send review request/i })).toBeNull();
});

it('sends once and then shows who sent it, only after the server answers', async () => {
  get.mockResolvedValueOnce({ delivered: true, sent: null, blocked: null, googleIncluded: true });
  let answer!: (v: unknown) => void;
  post.mockReturnValue(new Promise((r) => { answer = r; }));
  renderAs(SALES);
  const button = await screen.findByRole('button', { name: /send review request/i });
  expect(screen.getByText(/review us on Google/)).toBeInTheDocument();

  get.mockResolvedValue({ delivered: true, sent: { at: '2026-12-19T06:00:00Z', byName: 'Anu', status: 'sent' }, blocked: null, googleIncluded: false });
  fireEvent.click(button);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sales-inbox/reviews/O1/whatsapp', {}));
  expect(screen.queryByText(/Review request sent on/)).toBeNull(); // not optimistic
  answer({ outcome: 'sent', message: 'Review request sent on WhatsApp.', sent: { at: '2026-12-19T06:00:00Z', byName: 'Anu', status: 'sent' } });
  expect(await screen.findByText(/Review request sent on .+ by Anu\./)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /send review request/i })).toBeNull();
});

it('an order already sent shows the date and sender, with no button', async () => {
  get.mockResolvedValue({ delivered: true, sent: { at: '2026-12-10T06:00:00Z', byName: 'Ben', status: 'sent' }, blocked: null, googleIncluded: false });
  renderAs({ role: 'admin' });
  expect(await screen.findByText(/sent on .+ by Ben\./)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /send review request/i })).toBeNull();
});

it('a blocked send shows why, button disabled', async () => {
  get.mockResolvedValue({ delivered: true, sent: null, blocked: 'This customer replied STOP on WhatsApp. Call them instead.', googleIncluded: false });
  renderAs(SALES);
  expect(await screen.findByRole('button', { name: /send review request/i })).toBeDisabled();
  expect(screen.getByText(/replied STOP/)).toBeInTheDocument();
});

it('a send that did not go out says why and keeps the button', async () => {
  get.mockResolvedValue({ delivered: true, sent: null, blocked: null, googleIncluded: false });
  post.mockResolvedValue({ outcome: 'not_sent', message: "Today's WhatsApp limit is used up. Try again tomorrow.", sent: null });
  renderAs(SALES);
  fireEvent.click(await screen.findByRole('button', { name: /send review request/i }));
  expect(await screen.findByText(/limit is used up/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /send review request/i })).toBeInTheDocument();
});
