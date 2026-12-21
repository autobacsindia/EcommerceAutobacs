/** The /team layout's gate, against what the session check returned. */
import { render, screen } from '@testing-library/react';
import type { MeResponse } from './staffSession';

const fetchMe = jest.fn<Promise<MeResponse | null>, []>();
jest.mock('./staffSession', () => ({ fetchMe: () => fetchMe() }));
const redirect = jest.fn((to: string) => { throw new Error(`REDIRECT ${to}`); });
jest.mock('next/navigation', () => ({ redirect: (to: string) => redirect(to) }));
jest.mock('./TeamLayoutClient', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <div data-testid="team-shell">{children}</div>,
}));

import TeamLayout from './layout';

const page = <p>panel page</p>;
beforeEach(() => { fetchMe.mockReset(); redirect.mockClear(); });

it.each([
  ['a signed-out visitor', null, '/login?redirect=/team'],
  ['an admin', { success: true, user: { id: 'a', role: 'admin' } }, '/admin/staff'],
  ['a customer', { success: true, user: { id: 'c', role: 'customer' } }, '/'],
])('sends %s elsewhere', async (_who, me, to) => {
  fetchMe.mockResolvedValue(me as MeResponse | null);
  await expect(TeamLayout({ children: page })).rejects.toThrow(`REDIRECT ${to}`);
});

it('shows staff the panel', async () => {
  fetchMe.mockResolvedValue({ success: true, user: { id: 's', role: 'staff', staff: { team: 'sales', teamLabel: 'GTM', isHead: false } } });
  render(await TeamLayout({ children: page }));
  expect(screen.getByTestId('team-shell')).toHaveTextContent('panel page');
});

it('an outage shows "try again", not the login page or the panel', async () => {
  fetchMe.mockResolvedValue({ unavailable: true });
  render(await TeamLayout({ children: page }));
  expect(screen.getByRole('link', { name: 'Try again' })).toHaveAttribute('href', '/team');
  expect(screen.queryByText('panel page')).toBeNull();
  expect(redirect).not.toHaveBeenCalled();
});
