/**
 * The red "Emails are not sending" strip on admin pages.
 * Shows only while the backend says ZeptoMail is out of credit; silent otherwise,
 * and silent when the status call itself fails (no crying wolf).
 */
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import EmailOutageBanner from './EmailOutageBanner';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a) } }));

function renderBanner() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><EmailOutageBanner /></QueryClientProvider>);
}

beforeEach(() => get.mockReset());

test('shows the outage, since when, and where to fix it', async () => {
  get.mockResolvedValue({ creditExhausted: true, since: '2026-12-09T20:18:44Z', lastFailureAt: '2026-12-11T03:42:00Z' });
  renderBanner();
  expect(await screen.findByRole('alert')).toHaveTextContent('Emails are not sending: ZeptoMail credit exhausted');
  expect(screen.getByRole('alert')).toHaveTextContent(/Failing since/);
  expect(screen.getByRole('alert')).toHaveTextContent(/zeptomail\.zoho\.in/);
  expect(get).toHaveBeenCalledWith('/customer-messages/email-status');
});

test('nothing while emails are sending', async () => {
  get.mockResolvedValue({ creditExhausted: false, since: null, lastFailureAt: null });
  renderBanner();
  await waitFor(() => expect(get).toHaveBeenCalled());
  expect(screen.queryByRole('alert')).toBeNull();
});

test('nothing when the status check fails', async () => {
  get.mockRejectedValue(new Error('403'));
  renderBanner();
  await waitFor(() => expect(get).toHaveBeenCalled());
  expect(screen.queryByRole('alert')).toBeNull();
});
