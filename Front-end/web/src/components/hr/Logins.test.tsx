/** Logins: what each person is offered, what is sent, and a password shown once. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { LoginRow } from '@/lib/hr/types';
import Logins, { filterLogins } from './Logins';
import { actionsFor } from './LoginManager';
import { wrap } from './testUtils';

const api: Record<string, jest.Mock> = Object.fromEntries(['staffLogins', 'loginAction', 'placeLogin', 'editLogin', 'setPassword'].map((k) => [k, jest.fn()]));
jest.mock('@/lib/hr/api', () => ({ hrApi: new Proxy({}, { get: (_t, k: string) => (...a: unknown[]) => api[k](...a) }) }));
let role = 'admin';
let params = '';
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { _id: 'me', role } }) }));
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(params) }));

const row = (x: Partial<LoginRow> = {}): LoginRow => ({
  id: 'u1', name: 'Asha', email: '', username: 'asha.ops', companyAccount: true, phone: '9876543210', isHead: false, subRole: null, roleLabel: 'Member',
  team: 'operations', teamLabel: 'Operations', role: 'staff', status: 'active', lastLoginAt: null, removedAt: null,
  employee: { id: 'E1', name: 'Asha', employeeCode: 'EMP-1' }, canManage: true, isSelf: false, ...x,
});
const boss = row({ id: 'a1', name: 'Boss', username: 'boss', role: 'admin', team: null, teamLabel: '', employee: null });

beforeEach(() => { Object.values(api).forEach((f) => f.mockReset().mockResolvedValue({})); role = 'admin'; params = ''; });

it('offers only what this login can take', () => {
  expect(actionsFor(row(), true)).toEqual(['edit', 'password', 'pause', 'sign-out', 'make-admin', 'deactivate']);
  expect(actionsFor(row(), false)).not.toContain('make-admin'); // HR
  expect(actionsFor(row({ companyAccount: false, status: 'paused' }), true)).toEqual(['edit', 'resume', 'sign-out', 'make-admin', 'deactivate']);
  expect(actionsFor(boss, true)).toEqual(['edit', 'password', 'pause', 'sign-out', 'remove-admin']);
  expect(actionsFor(row({ status: 'removed', role: 'removed' }), true)).toEqual(['restore']);
  expect(actionsFor(row({ isSelf: true }), true)).toEqual(['edit']);
  expect(actionsFor({ ...boss, canManage: false }, false)).toEqual([]);
});

it('finds people by any word, and Admins on their own', () => {
  const rows = [row(), boss];
  expect(filterLogins(rows, { q: 'asha 98765', team: '' })).toHaveLength(1);
  expect(filterLogins(rows, { q: 'emp-1', team: '' })).toHaveLength(1);
  expect(filterLogins(rows, { q: '', team: 'admin' })).toEqual([boss]);
  expect(filterLogins(rows, { q: '', team: 'operations' })).toEqual([rows[0]]);
});

it('HR cannot touch an Admin login', async () => {
  role = 'staff';
  api.staffLogins.mockResolvedValue({ logins: [{ ...boss, canManage: false }] });
  wrap(<Logins />);
  fireEvent.click(await screen.findByRole('button', { name: 'Manage Boss' }));
  expect(screen.getByText(/Only an Admin can change/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'New password' })).toBeNull();
});

it('a new password is shown once, after the server saved it', async () => {
  api.staffLogins.mockResolvedValue({ logins: [row()] });
  wrap(<Logins />);
  fireEvent.click(await screen.findByRole('button', { name: 'Manage Asha' }));
  fireEvent.click(screen.getByRole('button', { name: 'New password' }));
  const form = screen.getByRole('form', { name: 'New password: Asha' });
  fireEvent.click(within(form).getByRole('button', { name: 'Save password' }));
  expect(within(form).getByRole('alert')).toHaveTextContent('at least 8');
  expect(api.setPassword).not.toHaveBeenCalled();
  fireEvent.change(within(form).getByLabelText('New password'), { target: { value: 'Choose#2027x' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Save password' }));
  await waitFor(() => expect(api.setPassword).toHaveBeenCalledWith('u1', 'Choose#2027x'));
  expect(await screen.findByText('Choose#2027x')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /hide these details/ }));
  expect(screen.queryByText('Choose#2027x')).toBeNull();
});

it('removing access asks why, and shows the server refusal in its own words', async () => {
  api.staffLogins.mockResolvedValue({ logins: [row()] });
  api.loginAction.mockRejectedValue(Object.assign(new Error('Only an administrator can change an Admin login.'), { status: 403 }));
  wrap(<Logins />);
  fireEvent.click(await screen.findByRole('button', { name: 'Manage Asha' }));
  fireEvent.click(screen.getByRole('button', { name: 'Remove access' }));
  const form = screen.getByRole('form');
  fireEvent.click(within(form).getByRole('button', { name: 'Remove access' }));
  expect(api.loginAction).not.toHaveBeenCalled();
  fireEvent.change(within(form).getByLabelText('Why'), { target: { value: 'left us' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Remove access' }));
  await waitFor(() => expect(api.loginAction).toHaveBeenCalledWith('u1', 'deactivate', 'left us'));
  expect(await within(form).findByText(/Only an administrator/)).toBeInTheDocument();
});

it('giving access back to a company login needs a team and a new password', async () => {
  params = 'id=u1';
  api.staffLogins.mockImplementation((state: string) => Promise.resolve({ logins: state === 'removed' ? [row({ status: 'removed', role: 'removed' })] : [] }));
  wrap(<Logins />);
  fireEvent.click(screen.getByRole('tab', { name: 'Access removed' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Manage Asha' }));
  fireEvent.click(screen.getByRole('button', { name: 'Give access back' }));
  const form = screen.getByRole('form');
  fireEvent.change(within(form).getByLabelText('Team'), { target: { value: 'sales' } });
  fireEvent.change(within(form).getByLabelText('New password'), { target: { value: 'Choose#2027x' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Give access back' }));
  await waitFor(() => expect(api.placeLogin).toHaveBeenCalledWith('u1', 'restore', { team: 'sales', isHead: false, subRole: 'lead', password: 'Choose#2027x', reason: '' }));
});

it('a link from someone’s page opens them', async () => {
  params = 'id=u1';
  api.staffLogins.mockResolvedValue({ logins: [boss, row()] });
  wrap(<Logins />);
  expect(await screen.findByRole('button', { name: 'Manage Asha' })).toHaveAttribute('aria-expanded', 'true');
});
