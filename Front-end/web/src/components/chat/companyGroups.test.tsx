/** Finding a group open to the whole company and joining it; letting people in; opening a group up. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChatChannel } from '@/hooks/queries/useTeamChat';
import CompanyGroupsDialog from './CompanyGroupsDialog';
import MembersPanel from './MembersPanel';

const api = { get: jest.fn(), post: jest.fn(), delete: jest.fn(), patch: jest.fn(), put: jest.fn() };
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: Object.fromEntries(['get', 'post', 'delete', 'patch', 'put'].map((m) => [m, (...a: unknown[]) => (api as Record<string, jest.Mock>)[m](...a)])),
}));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'staff', staff: { team: 'sales' } } }) }));

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const G = (id: string, name: string, over: object = {}) => ({ id, name, description: '', audience: 'members', key: null, memberCount: 3, whoJoins: 'open', state: 'out', ...over });
const P = (id: string, name: string) => ({ id, name, role: 'staff' as const, team: 'sales', teamLabel: 'GTM', isHead: false });

beforeEach(() => { Object.values(api).forEach((f) => f.mockReset()); window.confirm = jest.fn(() => true); });

describe('Company groups', () => {
  const show = (groups: object[], canOpenAll = false) => {
    const onOpen = jest.fn();
    api.get.mockResolvedValue({ groups });
    wrap(<CompanyGroupsDialog canOpenAll={canOpenAll} onClose={() => {}} onOpen={onOpen} />);
    return onOpen;
  };

  it('joining an open group opens it', async () => {
    const onOpen = show([G('g1', 'Diwali Sale')]);
    api.post.mockResolvedValue({ state: 'in' });
    fireEvent.click(await screen.findByRole('button', { name: 'Join Diwali Sale' }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('g1'));
    expect(api.post).toHaveBeenCalledWith('/chat/channels/g1/join', {});
  });

  it('asking to join waits, and can be taken back', async () => {
    const onOpen = show([G('g1', 'Pricing Talk', { whoJoins: 'ask' }), G('g2', 'Event Plans', { whoJoins: 'ask', state: 'asked' })]);
    api.post.mockResolvedValue({ state: 'asked' });
    api.delete.mockResolvedValue({ state: 'out' });
    fireEvent.click(await screen.findByRole('button', { name: 'Ask to join Pricing Talk' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: /Take back your request to join Event Plans/ }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/chat/channels/g2/join'));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('opens a group you are in; the admin opens any; an empty list says how to open one', async () => {
    show([G('g1', 'My Group', { state: 'in' })]);
    expect(await screen.findByRole('button', { name: 'Open My Group' })).toBeInTheDocument();
    show([G('g2', 'Their Group')], true);
    expect(await screen.findByRole('button', { name: 'Open Their Group' })).toBeInTheDocument();
    show([]);
    expect(await screen.findByText(/No group is open to everyone yet/)).toBeInTheDocument();
  });

  it('shows the reason when joining is refused', async () => {
    show([G('g1', 'Diwali Sale')]);
    api.post.mockRejectedValue({ rawData: { message: 'This group just changed who can join. Please look again.' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Join Diwali Sale' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('just changed who can join');
  });
});

describe('Group info', () => {
  const C = { id: 'c1', kind: 'space', audience: 'members', name: 'Launch' } as ChatChannel;
  const show = (over: object) => {
    api.get.mockImplementation((url: string) => Promise.resolve(url === '/chat/people' ? { people: [] }
      : { members: [P('u1', 'Hari')], canManage: true, canRun: true, createdBy: 'u1', whoJoins: 'invite', canOpenUp: true, requests: [], ...over }));
    wrap(<MembersPanel channel={C} />);
  };

  it('lets someone who asked in, or not', async () => {
    api.put.mockResolvedValue({});
    show({ whoJoins: 'ask', requests: [{ ...P('u2', 'Olu'), askedAt: '2026-12-31T05:00:00Z' }] });
    fireEvent.click(await screen.findByRole('button', { name: 'Let Olu in' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/chat/channels/c1/requests/u2', { accept: true }));
  });

  it('opening a private group warns that old messages can be read; saying no changes nothing', async () => {
    api.patch.mockResolvedValue({ channel: { id: 'c1', name: 'Launch', description: '' } });
    (window.confirm as jest.Mock).mockReturnValueOnce(false);
    show({});
    const pick = await screen.findByRole('combobox', { name: /Who can find and join it/ });
    fireEvent.change(pick, { target: { value: 'open' } });
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/everything already written here/));
    expect(api.patch).not.toHaveBeenCalled();
    fireEvent.change(pick, { target: { value: 'ask' } });
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/chat/channels/c1', { whoJoins: 'ask' }));
  });

  it('only whoever may open it sees the choice', async () => {
    show({ canOpenUp: false });
    expect(await screen.findByText('Hari')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /find and join/ })).not.toBeInTheDocument();
  });
});

it('change history is read only when opened, and says who changed what', async () => {
  api.get.mockImplementation((url: string) => Promise.resolve(url === '/chat/people' ? { people: [] }
    : url.endsWith('/history') ? { entries: [{ id: 'h1', at: '2026-12-31T05:00:00Z', by: 'Boss', text: 'removed Mona' }], nextBefore: null }
      : { members: [P('u1', 'Hari')], canManage: true, canRun: true, createdBy: 'u1' }));
  wrap(<MembersPanel channel={{ id: 'c1', kind: 'space', audience: 'members', name: 'Launch' } as ChatChannel} />);
  const show = await screen.findByRole('button', { name: 'Show who changed what' });
  expect(api.get.mock.calls.some(([u]) => String(u).endsWith('/history'))).toBe(false);
  fireEvent.click(show);
  expect(await screen.findByText(/removed Mona/)).toHaveTextContent('Boss removed Mona');
});
