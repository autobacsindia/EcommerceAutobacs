import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { useFeature, useFeatureFlags } from './useFeature';
import { STOREFRONT_ROUTES, TEAM_PANEL_ROUTES, isRouteOff, routeFeature } from './routeFeatures';

/**
 * Apps read their switches: the server's answer wins; until it arrives the last
 * remembered answer is used; with neither (first visit, server down) the feature
 * counts as ON — a switch outage never hides a working feature.
 */

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
const api = apiClient as unknown as { get: jest.Mock };

function wrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return Wrapper;
}

beforeEach(() => { api.get.mockReset(); window.localStorage.clear(); });

it('uses the server\'s answer and remembers it', async () => {
  api.get.mockResolvedValue({ flags: { blog: false, reviews: true }, version: 5 });
  const { result } = renderHook(() => useFeature('storefront', 'blog'), { wrapper: wrapper() });
  await waitFor(() => expect(result.current).toBe(false));
  expect(api.get).toHaveBeenCalledWith('/features/storefront', expect.objectContaining({ background: true }));
  expect(JSON.parse(window.localStorage.getItem('ff:storefront') || '{}')).toEqual({ flags: { blog: false, reviews: true }, version: 5 });
});

it('server down and nothing remembered → on', async () => {
  api.get.mockRejectedValue(new Error('offline'));
  const { result } = renderHook(() => useFeature('storefront', 'blog'), { wrapper: wrapper() });
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(result.current).toBe(true);
});

it('server down → the last remembered answer', async () => {
  window.localStorage.setItem('ff:team-panel', JSON.stringify({ flags: { sprocket: false }, version: 1 }));
  api.get.mockRejectedValue(new Error('offline'));
  const { result } = renderHook(() => useFeature('team-panel', 'sprocket'), { wrapper: wrapper() });
  await waitFor(() => expect(result.current).toBe(false));
});

it('a degraded answer (server database down) is used but not remembered', async () => {
  api.get.mockResolvedValue({ flags: { blog: true }, version: 0, degraded: true });
  const { result } = renderHook(() => useFeatureFlags('storefront'), { wrapper: wrapper() });
  await waitFor(() => expect(result.current).toEqual({ blog: true }));
  expect(window.localStorage.getItem('ff:storefront')).toBeNull();
});

it('an unknown key uses the fallback', async () => {
  api.get.mockResolvedValue({ flags: {}, version: 0 });
  const { result } = renderHook(() => useFeature('storefront', 'nope', false), { wrapper: wrapper() });
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(result.current).toBe(false);
});

describe('route switches', () => {
  it('a prefix covers the page and its children, not look-alikes', () => {
    expect(routeFeature(TEAM_PANEL_ROUTES, '/team/roav-points/all')?.key).toBe('roav-points');
    expect(routeFeature(STOREFRONT_ROUTES, '/blog/best-mats')?.key).toBe('blog');
    expect(routeFeature(STOREFRONT_ROUTES, '/blogger')).toBeNull();
  });
  it('only an explicit false switches a page off', () => {
    expect(isRouteOff(STOREFRONT_ROUTES, '/installers', { 'installer-finder': false })).toBe(true);
    expect(isRouteOff(STOREFRONT_ROUTES, '/installers', undefined)).toBe(false);
    expect(isRouteOff(STOREFRONT_ROUTES, '/installers', {})).toBe(false);
    expect(isRouteOff(STOREFRONT_ROUTES, '/checkout', { 'installer-finder': false })).toBe(false);
  });
});
