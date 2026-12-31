/**
 * Supplier ratings: Procurement rates the suppliers of a past order, corrects an entry,
 * and reads how each supplier has done. What the server is asked and sent, and what each
 * viewer is offered. The rules themselves are tested on the server.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SupplierRatingsScreen from './SupplierRatingsScreen';
import RatingBadge from './RatingBadge';
import type { FeedbackEntry, PastOrder, SupplierRating } from './api';
import { addressBar } from '@/test-utils/addressBarMock';

jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
const get = jest.fn(); const post = jest.fn(); const put = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a) } }));
const said = jest.fn();
jest.mock('@/components/ui/ActionMessage', () => ({ ...jest.requireActual('@/components/ui/ActionMessage'), showActionMessage: (m: unknown) => said(m) }));

const CRITERIA = [['quality', 'Product quality'], ['delivery', 'Delivery time']].map(([key, label]) => ({ key, label }));
const OPTIONS = { criteria: CRITERIA, problems: [{ key: 'damaged', label: 'Damaged product' }] };
const RATING: SupplierRating = { count: 12, overall: 4.2, band: 'good', bandLabel: 'Consistently good', lowCount: 1, problemOrders: 2, lastAt: '2026-12-20T06:00:00.000Z', criteria: CRITERIA.map((c) => ({ ...c, average: 4.2, count: 12 })) };
const NONE: SupplierRating = { ...RATING, count: 0, overall: null, band: 'none', bandLabel: 'No ratings yet', lowCount: 0, problemOrders: 0, lastAt: null };
const ENTRY: FeedbackEntry = {
  id: 'f1', supplierId: 's1', supplierName: 'Test Parts', orderId: 'o1', orderNumber: 'AAAA1111', orderDate: '2026-12-01T06:00:00.000Z', items: ['Roof rack'],
  scores: [{ key: 'quality', label: 'Product quality', score: 2 }, { key: 'delivery', label: 'Delivery time', score: null }], score: 2, problems: [{ key: 'damaged', label: 'Damaged product' }],
  comment: 'Box was crushed', byName: 'Buyer', at: '2026-12-20T06:00:00.000Z', reason: 'Wrong stars', createdAt: '2026-12-19T06:00:00.000Z', rev: 1,
  earlier: [{ scores: [{ key: 'quality', label: 'Product quality', score: 5 }], score: 5, problems: [], comment: 'All fine', byName: 'Buyer', at: '2026-12-19T06:00:00.000Z', reason: '' }],
  can: { correct: true },
};
const ITEM = { itemId: 'i1', name: 'Roof rack', what: 'Rack', outcome: 'Delivered', ready: true };
const ORDER: PastOrder = {
  id: 'o1', orderNumber: 'AAAA1111', date: '2026-12-01T06:00:00.000Z', status: 'delivered',
  suppliers: [{ supplierId: 's1', name: 'Test Parts', ready: true, items: [ITEM], feedback: null }, { supplierId: 's2', name: 'Second Traders', ready: true, items: [ITEM], feedback: null }],
  unlinked: [{ name: 'Corner Shop', items: [ITEM] }],
};
const detail = (give: boolean, first: FeedbackEntry | null = null) => ({
  order: { ...ORDER, suppliers: ORDER.suppliers.map((s, i) => ({ ...s, items: [{ ...ITEM, returnReasons: i ? [] : ['Broken'] }], feedback: i ? null : first, can: { give: give && !(first && !i) } })) },
  options: OPTIONS,
});

let state: { give: boolean; saved: FeedbackEntry | null };
const open = (first: 'orders' | 'suppliers') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SupplierRatingsScreen first={first} /></QueryClientProvider>,
);
const urls = () => get.mock.calls.map((c) => String(c[0]));

beforeEach(() => {
  jest.clearAllMocks();
  state = { give: true, saved: null };
  addressBar.reset('/team/supplier-ratings');
  get.mockImplementation((url: string) => {
    if (url.startsWith('/supplier-feedback/orders/')) return Promise.resolve(detail(state.give, state.saved));
    if (url.startsWith('/supplier-feedback/orders')) return Promise.resolve({ orders: [ORDER], nextAfter: null, can: { give: state.give } });
    if (url.startsWith('/supplier-feedback/suppliers/')) return Promise.resolve({ supplier: { id: 's1', name: 'Test Parts', active: true, rating: RATING }, entries: [ENTRY], nextAfter: null, options: OPTIONS });
    return Promise.resolve({
      suppliers: [{ id: 's1', name: 'Test Parts', active: true, rating: RATING }, { id: 's2', name: 'Second Traders', active: true, rating: NONE }],
      nextAfter: null, summary: { count: 2, capped: false, bands: [{ key: 'good', label: 'Consistently good', count: 1 }] }, can: { give: true },
    });
  });
});

const openOrder = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
  return screen.findByRole('form', { name: 'Feedback for Test Parts' });
};

describe('past orders', () => {
  it('opens on the ones waiting, and shows every supplier, listed or not', async () => {
    open('orders');
    expect(await screen.findByText('Second Traders')).toBeInTheDocument();
    expect(screen.getByText('Corner Shop').closest('li')).toHaveTextContent('not in the supplier list');
    expect(urls()[0]).toBe('/supplier-feedback/orders?view=waiting');
  });

  it('will not send an unfinished form, or a low score with no comment', async () => {
    open('orders');
    const form = within(await openOrder());
    fireEvent.click(form.getByRole('button', { name: 'Save feedback' }));
    expect(form.getByRole('alert')).toHaveTextContent('Product quality, Delivery time');
    fireEvent.click(form.getByLabelText('Product quality: 2 out of 5, Poor'));
    fireEvent.click(form.getByLabelText('Delivery time: can\'t say'));
    fireEvent.click(form.getByRole('button', { name: 'Save feedback' }));
    expect(form.getByRole('alert')).toHaveTextContent('needs a comment');
    expect(post).not.toHaveBeenCalled();
  });

  it('saves one supplier, shows the saved entry in its place, and leaves the other to rate', async () => {
    post.mockImplementation(async () => { state.saved = ENTRY; return { entry: ENTRY }; });
    open('orders');
    const form = within(await openOrder());
    fireEvent.click(form.getByLabelText('Product quality: 2 out of 5, Poor'));
    fireEvent.click(form.getByLabelText('Delivery time: can\'t say'));
    fireEvent.click(form.getByLabelText('Damaged product'));
    fireEvent.change(form.getByLabelText(/^Comment/), { target: { value: ' Box was crushed ' } });
    fireEvent.click(form.getByRole('button', { name: 'Save feedback' }));
    fireEvent.click(form.getByRole('button', { name: 'Save feedback' }));
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Feedback for Test Parts' })).toBeNull());
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/supplier-feedback/orders/o1/suppliers/s1', { scores: { quality: 2, delivery: null }, problems: ['damaged'], comment: 'Box was crushed' });
    expect(said).toHaveBeenCalledWith(expect.objectContaining({ title: 'Feedback saved for Test Parts' }));
    expect(screen.getByText('Box was crushed')).toBeInTheDocument();
    expect(screen.getByText('rated 2.0 by Buyer')).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Feedback for Second Traders' })).toBeInTheDocument();
  });

  it('keeps what was typed when saving fails, and says so', async () => {
    post.mockRejectedValue(new Error('offline'));
    open('orders');
    const form = within(await openOrder());
    fireEvent.click(form.getByLabelText('Product quality: 5 out of 5, Very good'));
    fireEvent.click(form.getByLabelText('Delivery time: 4 out of 5, Good'));
    fireEvent.click(form.getByRole('button', { name: 'Save feedback' }));
    expect(await form.findByRole('alert')).toBeInTheDocument();
    expect(form.getByLabelText('Product quality: 5 out of 5, Very good')).toBeChecked();
    expect(form.getByRole('button', { name: 'Save feedback' })).toBeEnabled();
  });

  it('shows the admin the order and its return reason, with nothing to fill in', async () => {
    state.give = false;
    open('orders');
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    expect(await screen.findByText(/Return reason: Broken/)).toBeInTheDocument();
    expect(screen.queryByRole('form')).toBeNull();
  });
});

describe('suppliers', () => {
  it('lists best first with the count behind each rating; a filter goes to the server', async () => {
    open('suppliers');
    const row = await screen.findByRole('button', { name: /Test Parts/ });
    expect(row).toHaveTextContent('4.2');
    expect(row).toHaveTextContent('12 ratings');
    expect(row).toHaveTextContent('Problems on 2 of 12 rated orders');
    expect(screen.getByRole('button', { name: /Second Traders/ })).toHaveTextContent('No ratings yet');
    fireEvent.change(screen.getByLabelText('Rating'), { target: { value: 'good' } });
    await waitFor(() => expect(urls().some((u) => u.includes('rating=good') && u.includes('sort=best'))).toBe(true));
  });

  it('opens the history with earlier versions, and corrects an entry with a reason', async () => {
    put.mockResolvedValue({ entry: ENTRY });
    open('suppliers');
    fireEvent.click(await screen.findByRole('button', { name: /Test Parts/ }));
    expect(await screen.findByText('Box was crushed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show earlier version' }));
    expect(screen.getByText('All fine')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Correct this' }));
    const form = within(screen.getByRole('form', { name: 'Correct feedback for Test Parts' }));
    fireEvent.click(form.getByRole('button', { name: 'Save correction' }));
    expect(form.getByRole('alert')).toHaveTextContent('Say why');
    fireEvent.change(form.getByLabelText(/Why are you correcting/), { target: { value: 'Wrong order' } });
    fireEvent.click(form.getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith('/supplier-feedback/entries/f1', {
      scores: { quality: 2, delivery: null }, problems: ['damaged'], comment: 'Box was crushed', reason: 'Wrong order', rev: 1,
    }));
  });
});

describe('the badge', () => {
  it('says nothing without a rating, and never shows an unrated supplier as 0', () => {
    const { container, rerender } = render(<RatingBadge />);
    expect(container).toBeEmptyDOMElement();
    rerender(<RatingBadge rating={NONE} />);
    expect(container).toHaveTextContent('No ratings yet');
    expect(container).not.toHaveTextContent('0');
  });
});
