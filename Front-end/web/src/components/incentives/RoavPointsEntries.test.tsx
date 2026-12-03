import { fireEvent, render, screen, within } from '@testing-library/react';
import RoavPointsEntries, { defaultEntryFilters } from './RoavPointsEntries';
import RoavPointsMonth from './RoavPointsMonth';
import type { EntryFilters } from '@/lib/incentives';

type Q = { data?: unknown; isLoading?: boolean; error?: unknown };
let entries: Q = {};
let totals: Q = {};
let month: Q = {};
const entryCalls: { filters: EntryFilters; cursor: string | null }[] = [];
const totalsCalls: EntryFilters[] = [];
jest.mock('@/hooks/queries/useIncentives', () => ({
  useIncentiveEntries: (filters: EntryFilters, cursor: string | null) => { entryCalls.push({ filters, cursor }); return entries; },
  useIncentiveEntriesTotals: (filters: EntryFilters) => { totalsCalls.push(filters); return totals; },
  useIncentiveMonth: () => month,
  useIncentiveRows: () => ({ data: { rows: [], nextCursor: null } }),
}));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: jest.fn() }) }));
jest.mock('@/components/ui/EntityLink', () => ({
  __esModule: true,
  default: ({ id, value }: { id?: string; value?: string }) => <a href={`/orders/${id}`}>{value}</a>,
}));

const earned = {
  _id: 'e1', type: 'earn', status: 'earned', month: '2026-11', monthStatus: 'open', person: { earnerKey: 'u:a', name: 'Asha' },
  order: 'o1', orderNumber: '#1001', component: 'core', points: 100, reason: null, eventAt: '2026-11-03T06:00:00Z',
  inputs: { valueExGst: 10000 },
};
const reversedRow = { ...earned, _id: 'e2', type: 'reverse', status: 'reversed', points: -80, reason: 'return', orderNumber: '#1002', order: 'o2', monthStatus: 'locked', inputs: {} };
const review = { ...earned, _id: 'e3', component: 'review', order: null, orderNumber: '', points: 5, inputs: { customerName: 'Ravi' } };
const totalsData = {
  from: '2026-11-01', to: '2026-11-30',
  totals: { entries: 7, points: 205, earnedPoints: 285, reversedPoints: -80, orders: 3, orderValue: 35000 },
  byPerson: [
    { earnerKey: 'u:a', name: 'Asha', points: 155, earnedPoints: 235, reversedPoints: -80, entries: 6, orders: 2 },
    { earnerKey: 'u:b', name: 'Bilal', points: 50, earnedPoints: 50, reversedPoints: 0, entries: 1, orders: 1 },
  ],
  people: [{ earnerKey: 'u:a', name: 'Asha' }, { earnerKey: 'u:b', name: 'Bilal' }],
};

beforeEach(() => {
  entryCalls.length = 0; totalsCalls.length = 0;
  entries = { data: { entries: [earned, reversedRow, review], nextCursor: 'c1' } };
  totals = { data: totalsData };
});

describe('All entries (admin + Accounts)', () => {
  test('defaults to this IST month so far', () => {
    expect(defaultEntryFilters(new Date('2026-11-20T20:00:00Z'))).toEqual({ from: '2026-11-01', to: '2026-11-21', person: '', status: '' });
  });

  test('shows the server totals, not a sum of the page', () => {
    render(<RoavPointsEntries />);
    const t = screen.getByLabelText('Totals');
    expect(t).toHaveTextContent('205');
    expect(t).toHaveTextContent('+285 earned · -80 reversed');
    expect(t).toHaveTextContent('₹35,000.00');
    expect(t).toHaveTextContent('Asha · 155 pts · 2 orders');
    // Page sum is 25 — never displayed as the total.
    expect(t).not.toHaveTextContent(/^.*Total points25/);
  });

  test('each entry: person, points, clickable order, date, status, month', () => {
    render(<RoavPointsEntries />);
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Asha');
    expect(within(rows[1]).getByRole('link', { name: '#1001' })).toHaveAttribute('href', '/orders/o1');
    expect(rows[1]).toHaveTextContent('₹10,000.00');
    expect(rows[1]).toHaveTextContent('+100');
    expect(rows[1]).toHaveTextContent('Earned');
    expect(rows[1]).toHaveTextContent('November 2026 · estimate');
    expect(rows[2]).toHaveTextContent('Reversed');
    expect(rows[2]).toHaveTextContent('Order value — returned');
    expect(rows[2]).toHaveTextContent('locked');
    expect(rows[3]).toHaveTextContent('Google review · Ravi');
  });

  test('filters reach the API, and a new filter goes back to page one', () => {
    render(<RoavPointsEntries />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Older' })[0]);
    expect(entryCalls.at(-1)?.cursor).toBe('c1');
    fireEvent.change(screen.getByLabelText('Person'), { target: { value: 'u:b' } });
    expect(totalsCalls.at(-1)).toMatchObject({ person: 'u:b' });
    expect(entryCalls.at(-1)).toMatchObject({ filters: { person: 'u:b' }, cursor: null });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'reversed' } });
    expect(totalsCalls.at(-1)).toMatchObject({ person: 'u:b', status: 'reversed' });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-10-01' } });
    expect(entryCalls.at(-1)?.filters.from).toBe('2026-10-01');
  });

  test('a person chip filters to that person', () => {
    render(<RoavPointsEntries />);
    fireEvent.click(screen.getByRole('button', { name: /Bilal · 50 pts/ }));
    expect(totalsCalls.at(-1)).toMatchObject({ person: 'u:b' });
  });

  test('loading, empty and error', () => {
    entries = { isLoading: true }; totals = { isLoading: true };
    const { unmount } = render(<RoavPointsEntries />);
    expect(screen.getByLabelText('Loading totals')).toBeInTheDocument();
    expect(screen.getByText('Loading entries…')).toBeInTheDocument();
    unmount();
    entries = { data: { entries: [], nextCursor: null } }; totals = { data: totalsData };
    const r2 = render(<RoavPointsEntries />);
    expect(screen.getByText('No entries for these filters.')).toBeInTheDocument();
    r2.unmount();
    entries = { error: { rawData: { message: "Only admin or the Accounts team can see everyone's Roav Points" } } };
    totals = { error: { rawData: { message: 'nope' } } };
    render(<RoavPointsEntries />);
    expect(screen.getByText(/Only admin or the Accounts team/)).toBeInTheDocument();
  });
});

describe('Month view, read-only for Accounts', () => {
  const statement = {
    earnerKey: 'u:a', name: 'Asha', orders: 2, returnedOrders: 0, ratingCount: 0, ratingAvg: null, ledgerPoints: 155,
    returnRate: 0, returnFactor: 1, ratingFactor: 1, finalPoints: 155, slab: null, ratePerPoint: 0, payoutPaise: 0, payout: 0,
  };
  test('locked month: admin gets the buttons, Accounts does not', () => {
    month = { data: { month: '2026-10', status: 'locked', rulesVersion: 1, statements: [statement], champion: null, history: [], totalPayout: 3400 } };
    const { unmount } = render(<RoavPointsMonth />);
    expect(screen.getByRole('button', { name: /Approve/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Re-open/ })).toBeInTheDocument();
    unmount();
    render(<RoavPointsMonth readOnly />);
    expect(screen.queryByRole('button', { name: /Approve|Recompute|Re-open|Lock month|Payroll CSV/ })).toBeNull();
    expect(screen.getByText('Locked — waiting for admin approval')).toBeInTheDocument();
    expect(screen.getByText('Total company cost')).toBeInTheDocument();
    expect(screen.getByText('₹3,400.00')).toBeInTheDocument();
  });
});
