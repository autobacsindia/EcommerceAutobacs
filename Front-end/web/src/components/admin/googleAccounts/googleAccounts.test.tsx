import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import GoogleAccountsPage from './GoogleAccountsPage';
import GoogleReturn from './GoogleReturn';
import { goToGoogle } from './goToGoogle';

/** The admin's page for department Google accounts, and the page Google sends the browser back to. */
jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() } }));
jest.mock('./goToGoogle', () => ({ goToGoogle: jest.fn() }));
const api = apiClient as unknown as Record<'get' | 'post' | 'patch' | 'delete', jest.Mock>;

const sales = {
  id: 'calendar:sales@autobacsindia.com', account: 'sales@autobacsindia.com', service: 'calendar', serviceLabel: 'Calendar and Meet', status: 'off',
  connectedAt: null, connectedByName: '', lastOkAt: null, brokenAt: null, teams: ['sales'], allow: [], deny: [], rev: 3,
};
const overview = (c = {}, over = {}) => ({
  ready: true, staffOn: false, domain: 'autobacsindia.com', connections: [{ ...sales, ...c }], services: [{ key: 'calendar', label: 'Calendar and Meet' }],
  staff: [{ id: 'u1', name: 'Asha', team: 'sales' }, { id: 'u2', name: 'Ravi', team: 'hr' }], ...over,
});
const PATH = '/google-connections/calendar%3Asales%40autobacsindia.com';
const open = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><GoogleAccountsPage /></QueryClientProvider>);

beforeEach(() => { jest.resetAllMocks(); window.confirm = jest.fn(() => true); });

it('shows who may use an account and that staff are switched off', async () => {
  api.get.mockResolvedValue(overview());
  open();
  expect(await screen.findByText('GTM and admins')).toBeInTheDocument();
  expect(screen.getByText('Not connected')).toBeInTheDocument();
  expect(screen.getByText(/Switched off for staff/)).toBeInTheDocument();
});

it('Connect goes to the address the server gives', async () => {
  api.get.mockResolvedValue(overview());
  api.post.mockResolvedValue({ url: 'https://accounts.google.com/x' });
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Connect' }));
  await waitFor(() => expect(goToGoogle).toHaveBeenCalledWith('https://accounts.google.com/x'));
  expect(api.post).toHaveBeenCalledWith(`${PATH}/connect`, {});
});

it('cannot connect before the server is set up', async () => {
  api.get.mockResolvedValue(overview({}, { ready: false }));
  open();
  expect(await screen.findByRole('button', { name: 'Connect' })).toBeDisabled();
});

it('saves who may use it with the version it saw, and shows a refusal', async () => {
  api.get.mockResolvedValue(overview());
  api.patch.mockRejectedValue(new Error('Someone changed this just now. Reload and try again.'));
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Change who may use it' }));
  fireEvent.click(screen.getByLabelText('Marketing'));
  fireEvent.change(screen.getByLabelText(/Also these people/), { target: { value: 'u2' } });
  // Someone added is no longer offered in the other list.
  expect(within(screen.getByLabelText(/Never these people/)).queryByText(/Ravi/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/Never these people/), { target: { value: 'u1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Someone changed this just now');
  expect(api.patch).toHaveBeenCalledWith(PATH, { rev: 3, teams: ['sales', 'marketing'], allow: ['u2'], deny: ['u1'] });
});

it('a broken one asks to be connected again; disconnecting says when Google could not be told', async () => {
  api.get.mockResolvedValue(overview({ status: 'broken' }));
  api.post.mockResolvedValue({ cancelledAtGoogle: false });
  open();
  expect(await screen.findByText('Needs connecting again')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Connect again' })).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
  expect(await screen.findByText(/Google could not be told/)).toBeInTheDocument();
});

it('adds a full address from just the name', async () => {
  api.get.mockResolvedValue(overview({}, { connections: [] }));
  api.post.mockResolvedValue({});
  open();
  fireEvent.click(await screen.findByRole('button', { name: /Add an account/ }));
  fireEvent.change(screen.getByLabelText(/Company email/), { target: { value: 'hr' } });
  fireEvent.click(screen.getByLabelText('HR'));
  fireEvent.click(screen.getByRole('button', { name: 'Add to the list' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/google-connections', { account: 'hr@autobacsindia.com', service: 'calendar', teams: ['hr'] }));
});

describe('back from Google', () => {
  const back = (query: string) => { window.history.replaceState(null, '', `/admin/google-accounts/return${query}`); render(<StrictMode><GoogleReturn /></StrictMode>); };

  it('sends the answer once and clears it from the address bar', async () => {
    api.post.mockResolvedValue({ connection: { ...sales, status: 'connected' } });
    back('?state=s1&code=c1');
    expect(await screen.findByText(/is connected for sales@autobacsindia.com/)).toBeInTheDocument();
    expect(window.location.search).toBe('');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/google-connections/finish', { state: 's1', code: 'c1' });
  });

  it('says so when permission was refused, and asks the server nothing', async () => {
    back('?error=access_denied&state=s1');
    expect(await screen.findByRole('alert')).toHaveTextContent('nothing was connected');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('shows the server\'s reason', async () => {
    api.post.mockRejectedValue(new Error('You signed in to a different Google account.'));
    back('?state=s1&code=c1');
    expect(await screen.findByRole('alert')).toHaveTextContent('different Google account');
  });
});
