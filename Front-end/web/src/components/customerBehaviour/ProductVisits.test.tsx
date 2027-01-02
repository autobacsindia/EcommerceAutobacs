import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import CustomerBehaviourPage from './CustomerBehaviourPage';
import type { ProductVisitRow, ProductVisitsReport } from './types';

let params = new URLSearchParams();
const replace = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace }), usePathname: () => '/admin/customer-behaviour', useSearchParams: () => params,
}));
jest.mock('next/dynamic', () => ({ __esModule: true, default: () => (p: { rows: object[]; field: string }) => <div data-testid={`chart-${p.field}`}>{p.rows.length}</div> }));
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn() } }));
const get = apiClient.get as jest.Mock;

const row = (name: string, rank: number, over: Partial<ProductVisitRow> = {}): ProductVisitRow => ({
  id: name, rank, name, slug: name.toLowerCase(), image: null, price: 1000, stock: 'in', views: 100 - rank, visitors: 50, carted: 0, cartPct: 0, orders: { web: 0, team: 0 }, viewsBefore: null, ...over,
});
const report = (over: Partial<ProductVisitsReport> = {}): ProductVisitsReport => ({
  asOf: '2027-01-20T06:00:00Z', filter: { from: '2027-01-14', to: '2027-01-20', by: 'day' }, before: null,
  totals: { views: 300, visitors: 120, products: 3, carted: 1, sold: 1, unsold: 1, viewsBefore: null },
  chart: [{ start: '2027-01-19', views: 100, visitors: 40 }, { start: '2027-01-20', views: 200, visitors: 80 }],
  products: [row('Wheel', 1), row('Lamp', 2, { carted: 9, cartPct: 18, orders: { web: 1, team: 2 } }), row('Grill', 3, { visitors: 5 })],
  unsold: [row('Wheel', 1)], unsoldMin: 10,
  categories: [{ id: 'c1', name: 'Lighting', views: 90, products: 4, soldProducts: 1 }], categoryOptions: [{ id: 'c1', name: 'Lighting' }], ...over,
});
const show = (data = report()) => {
  get.mockResolvedValue({ data });
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CustomerBehaviourPage /></QueryClientProvider>);
};
const ranking = async () => within(await screen.findByRole('region', { name: 'Product ranking' }));
const names = (card: ReturnType<typeof within>) => card.getAllByRole('link').map((a: HTMLElement) => a.textContent);

beforeEach(() => { params = new URLSearchParams('tab=products'); replace.mockClear(); get.mockReset(); });

it('the tab is in the address, asks only for its own figures, and keeps the dates', async () => {
  params = new URLSearchParams('tab=products&from=2027-01-14&to=2027-01-20');
  show();
  await ranking();
  expect(get.mock.calls.map(([url]) => url)).toEqual(['/journey/products?from=2027-01-14&to=2027-01-20']);
  fireEvent.click(screen.getByRole('tab', { name: 'Visitor behaviour' }));
  expect(replace.mock.calls[0][0]).toBe('/admin/customer-behaviour?from=2027-01-14&to=2027-01-20');
});

it.each([['', '2026-12-27', true], ['tab=products&', '2027-01-01', true], ['', '2027-01-02', false], ['tab=products&', '2027-01-02', false]])(
  'dates from before recording began say so, on both tabs (%s%s)', (tab, from, shown) => {
    params = new URLSearchParams(`${tab}from=${from}&to=2027-01-20`);
    get.mockReturnValue(new Promise(() => {}));
    render(<QueryClientProvider client={new QueryClient()}><CustomerBehaviourPage /></QueryClientProvider>);
    expect(!!screen.queryByText(/Counting since 1 January 2027/)).toBe(shown);
  });

it('ranks by views, and by anything else on request', async () => {
  show();
  const card = await ranking();
  expect(names(card)).toEqual(['Wheel', 'Lamp', 'Grill']);
  fireEvent.change(card.getByLabelText('Rank by'), { target: { value: 'orders' } });
  expect(names(card)[0]).toBe('Lamp');
  expect(card.getByText('2 by team')).toBeInTheDocument();
});

it('says what stands out, only from enough people', async () => {
  show();
  const list = within(await screen.findByRole('list', { name: 'What stands out' }));
  expect(list.getByText('18% of 50 visitors added it to the cart.')).toBeInTheDocument();
  expect(list.getByText('50 visitors, 0 added it to the cart, no paid order.')).toBeInTheDocument();
  expect(list.queryByText('Rising')).toBeNull();
});

it('a handful of visitors: no suggestion', async () => {
  show(report({ products: [row('Grill', 1, { visitors: 5, carted: 4, cartPct: 80 })], unsold: [] }));
  expect(await screen.findByText(/Suggestions appear once a product has at least 30 visitors/)).toBeInTheDocument();
});

it('a change is shown only against days that were recorded', async () => {
  show();
  expect((await ranking()).queryByText('Change in views')).toBeNull();
});

it('a change against the days before', async () => {
  show(report({ before: { from: '2027-01-07', to: '2027-01-13' }, products: [row('Wheel', 1, { views: 90, viewsBefore: 60 }), row('Lamp', 2, { views: 9, viewsBefore: 3 })] }));
  const card = await ranking();
  expect(card.getByText('50%')).toBeInTheDocument();
  expect(card.getByText('–')).toBeInTheDocument(); // 3 views before: too few to compare
});

it('daily, weekly, monthly, and choosing a category', async () => {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Weekly' }));
  expect(replace.mock.calls[0][0]).toContain('by=week');
  fireEvent.click(screen.getByRole('button', { name: 'Lighting' }));
  expect(replace.mock.calls[1][0]).toContain('category=c1');
});

it('nothing opened: says so', async () => {
  show(report({ totals: { ...report().totals, views: 0 }, products: [] }));
  expect(await screen.findByText(/No product was opened/)).toBeInTheDocument();
});
