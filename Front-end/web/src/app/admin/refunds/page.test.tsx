import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AdminRefundsPage from './page';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';

import { addressBar } from '@/test-utils/addressBarMock';

// Mock apiClient
jest.mock('@/components/payments/extras/ExtraChargesList', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/staff/returns/RefundsToPayNotice', () => ({ __esModule: true, default: () => null }));
jest.mock('@/lib/api');
// The filters live in the page address.
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
// Every test starts on a clean address (a shared-link test must not leak into the next).
beforeEach(() => addressBar.reset('/admin/refunds'));

// Mock icons
jest.mock('lucide-react', () => ({
  Search: () => <span data-testid="icon-search">Search</span>,
  DollarSign: () => <span data-testid="icon-dollar">Dollar</span>,
  Eye: () => <span data-testid="icon-eye">Eye</span>,
  X: () => <span data-testid="icon-x">X</span>,
}));

describe('AdminRefundsPage', () => {
  const mockRefunds = [
    {
      _id: 'r1',
      order: { _id: 'o1', orderNumber: 'ORD-001' },
      user: { name: 'User 1' },
      amount: 1000,
      refundType: 'full_refund',
      refundMethod: 'bank_transfer',
      status: 'pending',
      requestedAt: '2023-01-01T00:00:00Z',
    },
    {
      _id: 'r2',
      order: { _id: 'o2', orderNumber: 'ORD-002' },
      user: { name: 'User 2' },
      amount: 500,
      refundType: 'partial_refund',
      refundMethod: 'wallet',
      status: 'completed',
      requestedAt: '2023-01-02T00:00:00Z',
    },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    (apiClient.get as jest.Mock).mockResolvedValue({
      refunds: mockRefunds
    });
  });

  it('renders refunds list', async () => {
    render(<AdminRefundsPage />);

    expect(screen.getByText('Loading refunds...')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Refunds Management')).toBeInTheDocument();
      expect(screen.getByText('#ORD-001')).toBeInTheDocument();
      expect(screen.getByText('User 1')).toBeInTheDocument();
      expect(screen.getByText('pending')).toBeInTheDocument();
      
      expect(screen.getByText('#ORD-002')).toBeInTheDocument();
      expect(screen.getByText('User 2')).toBeInTheDocument();
      expect(screen.getByText('completed')).toBeInTheDocument();
    });
  });

  it('handles filtering by status', async () => {
    render(<AdminRefundsPage />);

    await waitFor(() => {
      expect(screen.getByText('Refunds Management')).toBeInTheDocument();
    });

    const filterSelect = screen.getByLabelText('Status');
    fireEvent.change(filterSelect, { target: { value: 'pending' } });

    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledWith(expect.stringContaining('status=pending'));
    });
  });

  /*
    Search is SERVER-SIDE as of the 2026-09 optimisation pass.

    It used to filter a fully-loaded list in the browser, and this test asserted that.
    That only worked because the endpoint returned every matching order; once the query
    was bounded to a page, client-side filtering would have silently become "search
    within the rows you happen to have loaded" — which looks like working search while
    hiding results. So the contract under test changed deliberately, and the assertion
    moved with it: the term must reach the server.
  */
  it('sends the search term to the server rather than filtering locally', async () => {
    render(<AdminRefundsPage />);

    await waitFor(() => {
      expect(screen.getByText('#ORD-001')).toBeInTheDocument();
    });

    (apiClient.get as jest.Mock).mockClear();
    fireEvent.change(screen.getByPlaceholderText('Search by order or customer...'), {
      target: { value: 'Priya' },
    });

    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledWith(expect.stringContaining('search=Priya'));
    });

    // Both rows are still shown: what comes back is the server's answer, and this screen
    // no longer second-guesses it.
    expect(screen.getByText('#ORD-001')).toBeInTheDocument();
  });

  it('sends the order dates and oldest-first to the server, and keeps them in the address', async () => {
    render(<AdminRefundsPage />);
    await screen.findByText('#ORD-001');
    fireEvent.change(screen.getByLabelText('Order placed: from'), { target: { value: '2026-09-01' } });
    fireEvent.change(screen.getByLabelText('Order placed: to'), { target: { value: '2026-09-30' } });
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'oldest' } });
    await waitFor(() => expect(apiClient.get).toHaveBeenLastCalledWith(
      expect.stringContaining('from=2026-09-01&to=2026-09-30&sort=oldest&limit=50'),
    ));
    expect(addressBar.replace).toHaveBeenLastCalledWith('/admin/refunds?from=2026-09-01&to=2026-09-30&sort=oldest', { scroll: false });
  });

  it('a shared link opens filtered; Clear all keeps the sort', async () => {
    addressBar.search = 'status=failed&q=Priya&from=2026-09-01&sort=oldest';
    render(<AdminRefundsPage />);
    await screen.findByText('#ORD-001');
    expect(apiClient.get).toHaveBeenCalledWith(expect.stringContaining('status=failed&search=Priya&from=2026-09-01&sort=oldest'));
    expect(screen.getByRole('status')).toHaveTextContent('2 refunds found');
    fireEvent.click(screen.getByRole('button', { name: /Clear all/ }));
    expect(addressBar.replace).toHaveBeenLastCalledWith('/admin/refunds?sort=oldest', { scroll: false });
  });

  it('requests a bounded page', async () => {
    // The unbounded form was a latent outage, not just slow: a collection scan feeding an
    // in-memory sort, which MongoDB aborts above 32 MB.
    render(<AdminRefundsPage />);
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith(expect.stringContaining('limit=50')));
  });

  it('pages with the cursor the server handed back, and appends', async () => {
    (apiClient.get as jest.Mock).mockResolvedValueOnce({
      refunds: [mockRefunds[0]],
      nextCursor: { createdAt: '2026-09-01T00:00:00.000Z', id: 'o1' },
    });
    render(<AdminRefundsPage />);

    const loadMore = await screen.findByRole('button', { name: /Load more/ });
    (apiClient.get as jest.Mock).mockResolvedValueOnce({ refunds: [mockRefunds[1]], nextCursor: null });
    fireEvent.click(loadMore);

    await waitFor(() => {
      expect(apiClient.get).toHaveBeenCalledWith(expect.stringContaining('cursorId=o1'));
    });
    // Appended, not replaced — paging must not throw away the rows already on screen.
    await waitFor(() => {
      expect(screen.getByText('#ORD-001')).toBeInTheDocument();
      expect(screen.getByText('#ORD-002')).toBeInTheDocument();
    });
    // Last page: nothing more to offer.
    expect(screen.queryByRole('button', { name: /Load more/ })).not.toBeInTheDocument();
  });

  it('offers no "Load more" when the server reports no next page', async () => {
    render(<AdminRefundsPage />);
    await waitFor(() => expect(screen.getByText('#ORD-001')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Load more/ })).not.toBeInTheDocument();
  });

  it('handles empty state', async () => {
    (apiClient.get as jest.Mock).mockResolvedValue({ refunds: [] });

    render(<AdminRefundsPage />);

    await waitFor(() => {
      expect(screen.getByText('No refunds found')).toBeInTheDocument();
    });
  });

  it('handles API error', async () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    (apiClient.get as jest.Mock).mockRejectedValue(new Error('API Error'));

    render(<AdminRefundsPage />);

    await waitFor(() => {
      expect(screen.getByText('Refunds Management')).toBeInTheDocument();
    });
    
    expect(consoleSpy).toHaveBeenCalledWith('Failed to fetch refunds:', expect.any(Error));
    consoleSpy.mockRestore();
  });
});

/**
 * Regressions from the 2026-09 code review.
 */
describe('AdminRefundsPage — review regressions', () => {
  // Its own fixture + beforeEach: this block is a sibling of the suite above, so it does
  // not inherit that one's mock setup.
  const pendingRefund = {
    _id: 'r1',
    order: { _id: 'o1', orderNumber: 'ORD-001' },
    user: { name: 'User 1' },
    amount: 1000,
    refundType: 'full',
    refundMethod: 'original_payment',
    status: 'pending',
    requestedAt: '2026-09-01T00:00:00Z',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (apiClient.get as jest.Mock).mockResolvedValue({ refunds: [pendingRefund] });
  });

  const completedOffline = {
    _id: 'r9',
    order: { _id: 'o9', orderNumber: 'ORD-009' },
    user: { name: 'User 9' },
    amount: 1500,
    refundType: 'full',
    refundMethod: 'offline',
    offlineMethod: 'bank_transfer',
    offlineReference: 'UTR-991',
    status: 'completed',
    requestedAt: '2026-09-10T00:00:00Z',
  };

  it('offers Revert for a genuinely offline record', async () => {
    (apiClient.get as jest.Mock).mockResolvedValue({ refunds: [completedOffline] });
    render(<AdminRefundsPage />);
    expect(await screen.findByRole('button', { name: /Revert/ })).toBeInTheDocument();
  });

  it('does NOT offer Revert for a RETURN-sourced mirror', async () => {
    /*
      REGRESSION. A return's offline refund mirrors onto the order with
      `refundMethod: 'offline'` but never sets `offlineMethod` (its reference lives in
      `transactionId`). `claimRefundRevert` excludes those mirrors by their `Return <id>`
      note, so gating on `refundMethod` alone offered a button that ALWAYS 409'd with a
      message contradicting the row it sat on.
    */
    (apiClient.get as jest.Mock).mockResolvedValue({
      refunds: [{ ...completedOffline, offlineMethod: null, offlineReference: null }],
    });
    render(<AdminRefundsPage />);

    await screen.findByText('#ORD-009');
    expect(screen.queryByRole('button', { name: /Revert/ })).not.toBeInTheDocument();
  });

  it('keeps the search input mounted and focused across a debounced refetch', async () => {
    /*
      REGRESSION. `loading` drives a full-page replacement, and it was being set on every
      refetch — so each debounced search unmounted the <input> mid-keystroke and threw
      focus to the body. The admin typed two characters and was then typing into nothing.
    */
    render(<AdminRefundsPage />);
    await waitFor(() => expect(screen.getByText('#ORD-001')).toBeInTheDocument());

    const input = screen.getByPlaceholderText('Search by order or customer...') as HTMLInputElement;
    input.focus();
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: 'Pri' } });
    await waitFor(() => expect(apiClient.get).toHaveBeenCalledWith(expect.stringContaining('search=Pri')));

    expect(screen.queryByText('Loading refunds...')).not.toBeInTheDocument();
    // Same element instance, still focused — not a remount.
    expect(screen.getByPlaceholderText('Search by order or customer...')).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it('still shows the full-page loader on the FIRST load only', async () => {
    render(<AdminRefundsPage />);
    expect(screen.getByText('Loading refunds...')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('#ORD-001')).toBeInTheDocument());
  });
});

describe('AdminRefundsPage — one row per cancelled item group', () => {
  const base = { user: { name: 'Asha' }, refundType: 'cancelled_items', refundMethod: 'original_payment', requestedAt: '2026-10-07T00:00:00Z' };
  const rows = [
    { ...base, _id: 'o9-c1', kind: 'cancellation', cancellationId: 'c1', order: { _id: 'o9', orderNumber: 'o9' }, amount: 10, items: ['Test item × 1'], status: 'pending' },
    { ...base, _id: 'o9-c2', kind: 'cancellation', cancellationId: 'c2', order: { _id: 'o9', orderNumber: 'o9' }, amount: 5, items: ['Wax × 1'], status: 'failed', failureReason: 'timeout' },
    { ...base, _id: 'o8-repair', kind: 'repair', order: { _id: 'o8', orderNumber: 'o8' }, amount: null, items: ['Polish × 1'], status: 'pending' },
    { ...base, _id: 'o7', kind: 'order', order: { _id: 'o7', orderNumber: 'o7' }, amount: 99, refundType: 'full', status: 'pending' },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    (apiClient.get as jest.Mock).mockResolvedValue({ refunds: rows });
    (apiClient.post as jest.Mock).mockResolvedValue({ message: 'ok' });
  });

  const processButtons = async () => {
    await screen.findByText('Test item × 1');
    return screen.getAllByRole('button', { name: /Process Refund|Retry/ });
  };

  it('shows what each row covers, and the failure reason', async () => {
    render(<AdminRefundsPage />);
    expect(await screen.findByText('Test item × 1')).toBeInTheDocument();
    expect(screen.getByText('Wax × 1')).toBeInTheDocument();
    expect(screen.getByText(/last attempt: timeout/)).toBeInTheDocument();
    expect(screen.getByText('Priced on refund')).toBeInTheDocument();
    expect(screen.getByText(/no refund record yet/)).toBeInTheDocument();
  });

  it('sends each kind of row to its own endpoint', async () => {
    render(<AdminRefundsPage />);
    const [cx, retry, repair, whole] = await processButtons();

    fireEvent.click(cx);
    await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith('/orders/o9/cancellations/c1/refund', {}));
    fireEvent.click(retry);
    await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith('/orders/o9/cancellations/c2/refund', {}));
    fireEvent.click(repair);
    await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith('/orders/o8/refund-all', {}));
    fireEvent.click(whole);
    await waitFor(() => expect(apiClient.post).toHaveBeenLastCalledWith(API_ENDPOINTS.REFUND_PROCESS('o7'), {}));
  });

  it('sends nothing when the admin cancels the confirm', async () => {
    (window.confirm as jest.Mock).mockReturnValue(false);
    render(<AdminRefundsPage />);
    const [cx] = await processButtons();
    fireEvent.click(cx);
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it('offers Mark offline on item rows but not on a repair row (nothing recorded yet)', async () => {
    render(<AdminRefundsPage />);
    await screen.findByText('Test item × 1');
    // cancellation ×2 + whole-order — the repair row has none.
    expect(screen.getAllByRole('button', { name: 'Mark offline' })).toHaveLength(3);
  });

  it('records an offline payout against THAT item, not the whole order', async () => {
    render(<AdminRefundsPage />);
    await screen.findByText('Test item × 1');
    fireEvent.click(screen.getAllByRole('button', { name: 'Mark offline' })[0]);
    fireEvent.change(screen.getByLabelText(/reference/i), { target: { value: 'UTR123' } });
    fireEvent.click(screen.getByRole('button', { name: /Record refund/ }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith(
      '/orders/o9/cancellations/c1/refund', expect.objectContaining({ method: 'offline', reference: 'UTR123' })));
  });
});
