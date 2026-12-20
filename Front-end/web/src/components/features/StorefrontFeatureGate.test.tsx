import type { ReactNode } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import StorefrontFeatureGate from './StorefrontFeatureGate';

/** A switched-off website page shows "temporarily unavailable"; links hide via <html data-ff-off>. */

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
let mockPath = '/installers';
jest.mock('next/navigation', () => ({ usePathname: () => mockPath }));
const api = apiClient as unknown as { get: jest.Mock };

function renderGate() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return render(<StorefrontFeatureGate><p>page content</p></StorefrontFeatureGate>, { wrapper });
}

beforeEach(() => {
  api.get.mockReset(); window.localStorage.clear(); delete document.documentElement.dataset.ffOff; mockPath = '/installers';
});

it('a switched-off page shows the notice and marks links to hide', async () => {
  api.get.mockResolvedValue({ flags: { 'installer-finder': false, blog: false, reviews: true }, version: 2 });
  renderGate();
  expect(await screen.findByText(/temporarily unavailable/)).toBeInTheDocument();
  expect(screen.queryByText('page content')).not.toBeInTheDocument();
  expect(document.documentElement.dataset.ffOff).toBe('blog installer-finder');
});

it('renders the page while switches load and when the server is down', async () => {
  api.get.mockRejectedValue(new Error('offline'));
  renderGate();
  expect(screen.getByText('page content')).toBeInTheDocument();
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(screen.getByText('page content')).toBeInTheDocument();
  expect(document.documentElement.dataset.ffOff).toBeUndefined();
});

it('never asks inside the staff panel', () => {
  mockPath = '/team/features';
  renderGate();
  expect(screen.getByText('page content')).toBeInTheDocument();
  expect(api.get).not.toHaveBeenCalled();
});
