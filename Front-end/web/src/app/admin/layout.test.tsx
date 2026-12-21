/**
 * The /admin layout's gate (audit 2026-12-21). redirect() throws NEXT_REDIRECT;
 * it used to be called inside the try, so the catch swallowed it: a signed-in
 * non-admin went to /login instead of home.
 */
import { render, screen } from '@testing-library/react';

const redirect = jest.fn((to: string) => { throw Object.assign(new Error(`REDIRECT ${to}`), { digest: 'NEXT_REDIRECT' }); });
jest.mock('next/navigation', () => ({ redirect: (to: string) => redirect(to) }));
jest.mock('next/headers', () => ({ cookies: async () => ({ toString: () => 'accessToken=abc' }) }));
jest.mock('./AdminLayoutClient', () => ({
  __esModule: true,
  default: ({ children, userName }: { children: React.ReactNode; userName: string }) => (
    <div data-testid="admin-shell" data-user={userName}>{children}</div>
  ),
}));

import AdminLayout from './layout';

const page = <p>admin page</p>;
const reply = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

beforeEach(() => {
  redirect.mockClear();
  global.fetch = jest.fn() as unknown as typeof fetch;
});

it('an admin sees the panel', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(reply(200, { success: true, user: { id: 'a', role: 'admin', name: 'Boss' } }));
  render(await AdminLayout({ children: page }));
  expect(screen.getByTestId('admin-shell')).toHaveAttribute('data-user', 'Boss');
});

it('a signed-in NON-admin goes home, not to login (the redirect is no longer swallowed)', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(reply(200, { success: true, user: { id: 'c', role: 'customer' } }));
  await expect(AdminLayout({ children: page })).rejects.toThrow('REDIRECT /');
  expect(redirect).toHaveBeenCalledTimes(1);
  expect(redirect).toHaveBeenCalledWith('/');
});

it('an expired session goes to login (once)', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(reply(401, {}));
  await expect(AdminLayout({ children: page })).rejects.toThrow('REDIRECT /login?redirect=/admin');
  expect(redirect).toHaveBeenCalledTimes(1);
});

it('an unreachable backend fails closed to login', async () => {
  (global.fetch as jest.Mock).mockRejectedValue(new Error('ECONNREFUSED'));
  await expect(AdminLayout({ children: page })).rejects.toThrow('REDIRECT /login?redirect=/admin');
});

it('the auth check has a timeout', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(reply(200, { success: true, user: { role: 'admin', name: 'Boss' } }));
  await AdminLayout({ children: page });
  expect((global.fetch as jest.Mock).mock.calls[0][1].signal).toBeDefined();
});
