import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MySoup from './MySoup';
import HeatBoard from './HeatBoard';
import { heldFor, clockLabel } from './types';
import type { Board, MySoup as MySoupData, SoupItem } from './types';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: jest.fn(), patch: jest.fn() },
}));
jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { ensureCsrfToken: jest.fn().mockResolvedValue(undefined), getHeaders: () => ({}) },
}));
jest.mock('next/link', () => ({ __esModule: true, default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const item = (over: Partial<SoupItem>): SoupItem => ({
  key: 'k', subject: 'lead', sourceLabel: 'Website leads', stage: 'lead.follow_up', stageLabel: 'Website lead follow-up', title: 'Joby',
  ref: 'Joby', team: 'sales', owner: { id: 'u1', name: 'Akash', team: 'sales', source: 'holder' },
  enteredAt: '2026-11-30T04:00:00Z', dueAt: '2026-12-01T04:00:00Z', heldMin: 960, pct: 220, heat: 'burning', late: true,
  hrefAdmin: '/admin/leads/l1', hrefTeam: '/team/leads', delayId: 'd'.repeat(24), lastReason: null, ...over,
});
const reasons = [
  { code: 'waiting_customer', label: "Waiting for the customer's reply", control: 'outside' as const, noteRequired: false },
  { code: 'other', label: 'Other', control: 'inside' as const, noteRequired: true },
];
const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
beforeEach(() => { get.mockReset(); post.mockReset(); });

it('helpers: office time and the summary clock', () => {
  expect(heldFor(45)).toBe('45m');
  expect(heldFor(200)).toBe('3h 20m');
  expect(heldFor(480)).toBe('1 day'); // one office day = 10:00–18:00
  expect(heldFor(960)).toBe('2 days');
  expect(clockLabel(17 * 60 + 30)).toBe('5:30 pm');
});

describe('My hot soup', () => {
  const data: MySoupData = {
    items: [item({ key: 'a' }), item({ key: 'b', heat: 'warm', pct: 60, late: false, delayId: null, title: 'Fit LED', ref: 'T-42', subject: 'task', stageLabel: 'Task', hrefTeam: '/team/tasks?task=t1' })],
    counts: { burning: 1, hot: 0, warm: 1, cool: 0 }, truncated: [], summaryAt: 1050, reasons,
  };

  it('shows heat, links each item, and asks a reason only for late ones', async () => {
    get.mockResolvedValue(data);
    wrap(<MySoup admin={false} />);
    expect(await screen.findByText(/1 late item: say why/)).toBeInTheDocument();
    expect(screen.getByText(/5:30 pm/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open T-42' })).toHaveAttribute('href', '/team/tasks?task=t1');
    expect(screen.getAllByRole('button', { name: 'Give a reason' })).toHaveLength(1);
    expect(screen.getByText(/Held 2 days · 220% of its time/)).toBeInTheDocument();
  });

  it('saves the reason, next step and date straight from the list', async () => {
    get.mockResolvedValue(data);
    post.mockResolvedValue({ success: true });
    wrap(<MySoup admin={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Give a reason' }));
    const form = screen.getByRole('form', { name: 'Reason for Joby' });
    fireEvent.change(within(form).getByLabelText('Reason'), { target: { value: 'other' } });
    expect(within(form).getByRole('button', { name: 'Save' })).toBeDisabled(); // "Other" needs a note
    fireEvent.change(within(form).getByLabelText('Next step'), { target: { value: 'Calling him at 11' } });
    fireEvent.change(within(form).getByLabelText('Follow up on'), { target: { value: '2026-12-03T11:00' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith(`/staff/hot-soup/${'d'.repeat(24)}/reason`, expect.objectContaining({ code: 'other', note: 'Calling him at 11', nextAt: expect.any(String) })));
  });

  it('nothing held → says so', async () => {
    get.mockResolvedValue({ ...data, items: [], counts: { burning: 0, hot: 0, warm: 0, cool: 0 } });
    wrap(<MySoup admin={false} />);
    expect(await screen.findByText(/Nothing on your plate/)).toBeInTheDocument();
  });
});

describe('Heat board', () => {
  const board: Board = {
    scope: { team: null, admin: true },
    totals: { burning: 1, hot: 0, warm: 1, cool: 0 },
    byTeam: { sales: { burning: 1, hot: 0, warm: 0, cool: 0 }, accounts: { burning: 0, hot: 0, warm: 1, cool: 0 } },
    bySource: { lead: { burning: 1, hot: 0, warm: 0, cool: 0 }, bank_transfer: { burning: 0, hot: 0, warm: 1, cool: 0 } },
    hottestHolders: [{ id: 'u1', name: 'Akash', team: 'sales', counts: { burning: 1, hot: 0, warm: 0, cool: 0 }, total: 1, maxPct: 220, longestMin: 960 }],
    items: [
      item({ key: 'a' }),
      item({ key: 'c', subject: 'bank_transfer', sourceLabel: 'Bank transfers', heat: 'warm', pct: 60, late: false, team: 'accounts', ref: 'Transfer · #9', owner: { id: 'u2', name: 'Meera', team: 'accounts', source: 'team_head' }, hrefAdmin: '/admin/bank-transfers' }),
    ],
    nextCursor: 'NEXT', truncated: [], failed: [],
  };

  it('a column per team, cards coloured by heat, holders, and more pages', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/staff/hot-soup/trend')
      ? { days: 7, team: null, rows: [{ day: '2026-12-01', subject: 'lead', late: 2, stillOpen: 1, excused: 0 }] }
      : board));
    wrap(<HeatBoard admin />);
    const teams = await screen.findByRole('region', { name: 'By team' });
    expect(within(teams).getByText('GTM')).toBeInTheDocument();
    expect(within(teams).getByText('Accounts')).toBeInTheDocument();
    expect(within(teams).getByRole('link', { name: 'Open Transfer · #9' })).toHaveAttribute('href', '/admin/bank-transfers');
    expect(screen.getByRole('button', { name: /Akash/ })).toBeInTheDocument();
    expect(await screen.findByRole('list', { name: 'Late items per day' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^1\s*Burning$/ }));
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringContaining('heat=burning')));
    fireEvent.click(screen.getByRole('button', { name: /Akash/ }));
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringContaining('person=u1')));
    fireEvent.click(screen.getByRole('button', { name: 'Show more cards' }));
    await waitFor(() => expect(get).toHaveBeenCalledWith(expect.stringContaining('cursor=NEXT')));
  });

  it('a team head gets no team picker', async () => {
    get.mockImplementation((url: string) => Promise.resolve(url.startsWith('/staff/hot-soup/trend')
      ? { days: 7, team: 'sales', rows: [] }
      : { ...board, scope: { team: 'sales', admin: false }, byTeam: { sales: board.byTeam.sales }, items: [board.items[0]], nextCursor: null }));
    wrap(<HeatBoard admin={false} />);
    expect(await screen.findByText('Your team: GTM')).toBeInTheDocument();
    expect(screen.queryByLabelText('Team')).not.toBeInTheDocument();
  });
});
