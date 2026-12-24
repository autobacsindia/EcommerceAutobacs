import { render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import ShippingPage from './page';

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
const mockGet = apiClient.get as jest.Mock;

const page = () => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } })}>
    <ShippingPage />
  </QueryClientProvider>
);
const answer = (chargeAtCheckout: boolean) =>
  mockGet.mockResolvedValue({
    success: true,
    deliveryFees: { chargeAtCheckout, offer: { code: 'christmas', live: false, endsAt: null } },
  });

describe('Shipping page: delivery fee wording', () => {
  beforeEach(() => mockGet.mockReset());

  it('never promises "no delivery fee" in the server HTML, before the fee mode is known', () => {
    const html = renderToString(page());
    expect(html).not.toMatch(/no delivery fee/i);
    expect(html).toContain('Itemised delivery fees, shown before you pay');
  });

  it('never promises "no delivery fee" when the fee request fails', async () => {
    mockGet.mockRejectedValue(new Error('down'));
    render(page());
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/no delivery fee/i)).toBeNull();
  });

  it('shows itemised fees when fees are charged', async () => {
    answer(true);
    render(page());
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    expect(screen.getByText('Itemised delivery fees, shown before you pay')).toBeInTheDocument();
    expect(screen.queryByText(/no delivery fee/i)).toBeNull();
  });

  it('says "No delivery fee" once the server confirms fees are off', async () => {
    answer(false);
    render(page());
    expect(await screen.findByText('No delivery fee')).toBeInTheDocument();
  });
});
