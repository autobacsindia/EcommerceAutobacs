import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import CustomerBehaviourPage from './CustomerBehaviourPage';
import type { FunnelStage, Report, Visit } from './types';
import { problemName } from './words';

let params = new URLSearchParams();
const replace = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace }), usePathname: () => '/admin/customer-behaviour', useSearchParams: () => params,
}));
jest.mock('next/dynamic', () => ({ __esModule: true, default: () => () => null }));
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
const get = apiClient.get as jest.Mock;

const stage = (key: FunnelStage['key'], people: number, left: number | null, known: FunnelStage['known'] = null): FunnelStage => ({
  key, people, left, continued: left === null ? null : people - left, known,
  leftPct: left === null ? null : Math.round((left / people) * 100), continuedPct: left === null ? null : 100 - Math.round((left / people) * 100), ofAllPct: people / 10,
});
const report = (over: Partial<Report> = {}): Report => ({
  asOf: '2026-12-31T06:00:00Z', seesCustomers: true, filter: { from: '2026-12-25', to: '2026-12-31' },
  totals: { visits: 1200, visitors: 1000, remembered: 400, returning: 90, productViews: 900, withCart: 120, checkouts: 40, payments: 30, paid: 18, searches: 60, abandonedCarts: 102, converted: 18, conversionPct: 1.8, leftForSocialLogin: 7 },
  orders: { placed: 60, paid: 20 },
  funnel: [stage('visit', 1000, 400), stage('product', 600, 480), stage('cart', 120, 75, { fault: 0, refused: 0 }), stage('login', 45, 5, { fault: 0, refused: 0 }), stage('checkout', 40, 10, { fault: 3, refused: 1 }), stage('payment', 30, 12, { fault: 0, refused: 4, closed: 5 }), stage('order', 18, null)],
  worst: 'product', types: [{ key: 'login_left', people: 75 }, { key: 'converted', people: 18 }],
  days: [], topPages: [], exitPages: [], products: [{ id: 'p1', name: 'Alloy wheel', slug: 'w', viewed: 50, carted: 12, notBought: 11 }], unbought: [], searches: [], emptySearches: [], devices: [], sources: [], problems: [],
  insights: { enough: true, needed: 30, items: [{ key: 'login', kind: 'pattern', title: '75 people left at the login page', detail: '120 people added products.', advice: 'Consider guest checkout.' }] },
  ...over,
});
const VISIT: Visit = {
  id: 'v1', hour: '2027-01-02T04:30:00.000Z', seconds: 107, device: 'mobile', source: 'google', type: 'browsing', exitArea: 'login', reason: 'login_not_tried',
  steps: [{ k: 'page', p: '/', sec: 5 }, { k: 'page', p: '/products/alloy-wheel', sec: 60 }, { k: 'cart_add', product: 'Alloy wheel' }, { k: 'search', q: 'fog lamp', n: 0 }, { k: 'page', p: '/login', sec: 12 }],
};
const answer = (data: Report) => get.mockImplementation((url: string) =>
  Promise.resolve({ data: url.includes('/visits') ? { visits: [VISIT], next: null } : url.includes('customers') ? { customers: [{ id: 'c1', name: 'Asha', type: 'checkout_left', visits: 2, last: '2026-12-31T06:00:00Z', products: ['Alloy wheel'], problems: [], contacted: null, lead: null }] } : data }));
const show = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CustomerBehaviourPage /></QueryClientProvider>);

beforeEach(() => { params = new URLSearchParams(); replace.mockClear(); get.mockReset(); answer(report()); });

it('shows each step, how many left, and what is and is not known about why', async () => {
  show();
  const funnel = within(await screen.findByTestId('funnel'));
  expect(funnel.getByText('Biggest drop')).toBeInTheDocument();
  expect(funnel.getAllByText('No error recorded, so the reason is not known.')).toHaveLength(2);
  expect(funnel.getByText('3 hit an error on our side, 1 were told why they could not go on.')).toBeInTheDocument();
  expect(funnel.getByText('4 had a payment declined, 5 closed the payment window.')).toBeInTheDocument();
});

it('advice carries its numbers and says whether it is a problem or a pattern', async () => {
  show();
  expect(await screen.findByText('75 people left at the login page')).toBeInTheDocument();
  expect(screen.getByText('Pattern')).toBeInTheDocument();
  expect(screen.getByText('120 people added products.')).toBeInTheDocument();
});

it('too few visitors: says so instead of advising', async () => {
  answer(report({ insights: { enough: false, needed: 30, items: [] } }));
  show();
  expect(await screen.findByText(/Not enough visitors yet/)).toBeInTheDocument();
});

it('paid orders come from the order book, with how many were matched', async () => {
  show();
  expect(await screen.findByText('from the order book; 18 matched to a visit')).toBeInTheDocument();
});

it('no visits: says recording may be off when there were orders', async () => {
  answer(report({ totals: { ...report().totals, visits: 0 } }));
  show();
  expect(await screen.findByText(/recording may have been switched off/)).toBeInTheDocument();
});

it('choosing a product filters by it', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Alloy wheel' }));
  expect(replace.mock.calls[0][0]).toContain('product=p1');
});

it.each([true, false])('named customers are asked for only when the API says so: %s', async (sees) => {
  answer(report({ seesCustomers: sees }));
  show();
  await screen.findByTestId('funnel');
  expect(get.mock.calls.some(([url]) => String(url).includes('customers'))).toBe(sees);
  if (sees) expect(await screen.findByText('Asha')).toBeInTheDocument();
  else expect(screen.queryByText('Asha')).toBeNull();
});

it('where people leave: each place with its reasons, and choosing one filters', async () => {
  answer(report({ leaving: [{ area: 'login', visits: 9, reasons: [{ reason: 'login_not_tried', visits: 6 }, { reason: 'login_refused', visits: 3 }] }] }));
  show();
  const card = within(await screen.findByRole('region', { name: 'Where people leave, and why' }));
  expect(card.getByText('Recorded')).toBeInTheDocument();
  expect(card.getByText('Clue')).toBeInTheDocument();
  fireEvent.click(card.getByRole('button', { name: 'Saw the login page and did not try' }));
  expect(replace.mock.calls[0][0]).toContain('area=login&reason=login_not_tried');
});

it('a visit is shown step by step, with where and why it ended', async () => {
  show();
  const visit = within(await screen.findByTestId('visit'));
  expect(visit.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    'Home page 5 sec', 'Product: alloy wheel 1 min', 'Added to cart: Alloy wheel', 'Searched “fog lamp”, found nothing', 'Login 12 sec', 'Left',
  ]);
  expect(visit.getByText('Left at: Login or sign-up')).toBeInTheDocument();
});

it('an answer from before the release, without the new lists, still opens', async () => {
  show();
  expect(await screen.findByRole('region', { name: 'Most common routes' })).toBeInTheDocument();
});

it('names faults in plain words, and unknown codes as they are', () => {
  expect(problemName('checkout', 'place-order.409')).toBe('Checkout: Placing the order failed (409)');
  expect(problemName('payment', 'card_declined_by_bank')).toBe('Payment: card declined by bank');
});
