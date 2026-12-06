/**
 * The import tracker in the panel: the badge, the timeline with who / when / note /
 * file, "Move to" only for procurement (view-only teams see no buttons), a move sent
 * with its rev, and "Track as import" on a procurement record.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ImportBadge, ImportSection, ImportTimeline } from './ImportShipment';
import type { ImportShipment } from './imports';
import AuthContext from '@/context/AuthContext';

let mockTeam = 'procurement';
const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: jest.fn() },
}));
jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { ensureCsrfToken: jest.fn().mockResolvedValue(undefined), getHeaders: () => ({ 'Content-Type': 'application/json' }) },
}));

const shipment = (over: Partial<ImportShipment> = {}): ImportShipment => ({
  id: 'i1', requestId: 'r1', number: 'PR-0191', order: { id: 'o1', number: 'AB-12345678' }, itemNames: ['Auxbeam 7" LED'],
  mode: 'air', trackingNumber: 'AWB 176-1', carrier: 'DHL', stage: 'customs', stageLabel: 'Indian customs clearance',
  stageAt: '2026-12-02T10:00:00Z', destination: '', followsOrder: true, rev: 4,
  history: [
    { id: 'h1', stage: 'purchased', stageLabel: 'Purchased from supplier', from: '', at: '2026-11-25T10:00:00Z', byName: 'Aromal', role: 'procurement', note: 'Alibaba order', source: 'start', file: null },
    { id: 'h2', stage: 'customs', stageLabel: 'Indian customs clearance', from: 'arrived_india', at: '2026-12-02T10:00:00Z', byName: 'Aromal', role: 'procurement', note: '', source: 'manual', file: { id: 'f1', name: 'bill-of-entry.pdf', contentType: 'application/pdf' } },
  ],
  nextStages: ['in_storage'], can: { update: true, correct: false }, createdAt: '2026-11-25T10:00:00Z', ...over,
});

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AuthContext.Provider value={{ user: { role: 'staff', staff: { team: mockTeam, active: true } } } as unknown as React.ContextType<typeof AuthContext>}>{ui}</AuthContext.Provider></QueryClientProvider>,
);

let fetchMock: jest.Mock;
beforeEach(() => {
  mockTeam = 'procurement';
  get.mockReset();
  post.mockReset();
  fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ shipment: shipment({ stage: 'in_storage', rev: 5 }) }) });
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('Import tracker', () => {
  it('the badge says import, the stage and the mode', () => {
    render(<ImportBadge s={{ stage: 'in_transit', mode: 'sea', stageLabel: 'In transit' }} />);
    expect(screen.getByText(/Import · In transit/)).toBeInTheDocument();
  });

  it('timeline: who, when, note and file; procurement moves it with the rev', async () => {
    get.mockResolvedValue({ shipment: shipment() });
    wrap(<ImportTimeline id="i1" />);
    expect(await screen.findByText('Alibaba order')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /bill-of-entry.pdf/ })).toHaveAttribute('href', '/api/v1/import-shipments/i1/files/f1');
    expect(screen.getByText(/follow this order’s parcel/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'At our storage' }));
    fireEvent.click(screen.getByRole('button', { name: /Mark “At our storage”/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/v1/import-shipments/i1/stage');
    const form = init.body as FormData;
    expect(form.get('stage')).toBe('in_storage');
    expect(form.get('rev')).toBe('4');
  });

  it('view-only teams see the timeline but no buttons', async () => {
    mockTeam = 'accounts';
    get.mockResolvedValue({ shipment: shipment({ nextStages: [], can: { update: false, correct: false } }) });
    wrap(<ImportTimeline id="i1" />);
    expect(await screen.findByText('Alibaba order')).toBeInTheDocument();
    expect(screen.queryByText('Move to')).toBeNull();
    expect(screen.queryByText('Edit details')).toBeNull();
    expect(screen.queryByText(/Correct stage/)).toBeNull();
  });

  it('"Track as import" for procurement only', async () => {
    post.mockResolvedValue({ shipment: shipment({ stage: 'purchased' }) });
    const { unmount } = wrap(<ImportSection requestId="r1" importable />);
    fireEvent.click(screen.getByRole('button', { name: /Track as import/ }));
    fireEvent.change(screen.getByLabelText('Mode'), { target: { value: 'sea' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start tracking' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/import-shipments', { requestId: 'r1', mode: 'sea', trackingNumber: '', carrier: '' }));
    unmount();
    mockTeam = 'operations';
    wrap(<ImportSection requestId="r1" importable />);
    expect(screen.queryByRole('button', { name: /Track as import/ })).toBeNull();
  });

  it('renders without a login provider (other payment screens and their tests): no crash, no buttons', () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ImportSection requestId="r1" importable />
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('button', { name: /Track as import/ })).toBeNull();
  });
});
