/**
 * A custom group's members: the group's creator / an admin adds people after
 * the group was made and removes them; an ordinary member only sees the list.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChatChannel } from '@/hooks/queries/useTeamChat';
import MembersPanel from './MembersPanel';

const get = jest.fn();
const post = jest.fn();
const del = jest.fn();
const patch = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), delete: (...a: unknown[]) => del(...a), patch: (...a: unknown[]) => patch(...a) },
}));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'staff', staff: { team: 'procurement' } } }) }));

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const P = (id: string, name: string) => ({ id, name, role: 'staff' as const, team: 'procurement', teamLabel: 'Procurement', isHead: false });

const C = { id: 'c1', name: 'team-leads', description: '', canManageMembers: false } as ChatChannel;

beforeEach(() => { patch.mockReset(); get.mockReset(); post.mockReset(); del.mockReset(); window.confirm = jest.fn(() => true); });

it('the group creator adds people who are not in it yet, and removes a member', async () => {
  get.mockImplementation((url: string) => Promise.resolve(url === '/chat/people'
    ? { people: [P('u1', 'Hari'), P('u2', 'Mona'), P('u3', 'Lata')] }
    : { members: [P('u1', 'Hari'), P('u2', 'Mona')], canManage: true, createdBy: 'u1' }));
  post.mockResolvedValue({ members: [P('u1', 'Hari'), P('u2', 'Mona'), P('u3', 'Lata')] });
  del.mockResolvedValue({ members: [P('u1', 'Hari')] });
  wrap(<MembersPanel channel={C} />);

  expect(await screen.findByText('2 members')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Remove Hari' })).not.toBeInTheDocument(); // the creator stays
  fireEvent.click(await screen.findByRole('checkbox', { name: /Lata/ }));
  fireEvent.click(screen.getByRole('button', { name: /Add 1 to group/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/chat/channels/c1/members', { userIds: ['u3'] }));
  expect(await screen.findByText('3 members')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Remove Mona' }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/chat/channels/c1/members/u2'));
});

it('an ordinary member sees the list but cannot add or remove', async () => {
  get.mockResolvedValue({ members: [P('u1', 'Hari'), P('u2', 'Mona')], canManage: false, createdBy: 'u1' });
  wrap(<MembersPanel channel={C} />);
  expect(await screen.findByText('Mona')).toBeInTheDocument();
  expect(screen.queryByText('Add people')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument();
  expect(get).not.toHaveBeenCalledWith('/chat/people');
  expect(screen.queryByRole('button', { name: /Delete group/ })).not.toBeInTheDocument();
});

it('a head can add and remove but not delete; the admin can delete, after confirming', async () => {
  get.mockImplementation((url: string) => Promise.resolve(url === '/chat/people'
    ? { people: [] } : { members: [P('u1', 'Hari')], canManage: true, canDelete: false, createdBy: 'u1' }));
  const { unmount } = wrap(<MembersPanel channel={C} />);
  expect(await screen.findByText('Add people')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Delete group/ })).not.toBeInTheDocument();
  unmount();

  get.mockImplementation((url: string) => Promise.resolve(url === '/chat/people'
    ? { people: [] } : { members: [P('u1', 'Hari')], canManage: true, canDelete: true, createdBy: 'u1' }));
  del.mockResolvedValue({ deleted: true });
  const onDeleted = jest.fn();
  wrap(<MembersPanel channel={C} onDeleted={onDeleted} />);
  (window.confirm as jest.Mock).mockReturnValueOnce(false);
  fireEvent.click(await screen.findByRole('button', { name: /Delete group/ }));
  expect(del).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Delete group/ }));
  await waitFor(() => expect(del).toHaveBeenCalledWith('/chat/channels/c1'));
  await waitFor(() => expect(onDeleted).toHaveBeenCalled());
});

describe('name and description', () => {
  beforeEach(() => get.mockImplementation((url: string) => Promise.resolve(url === '/chat/people'
    ? { people: [] } : { members: [P('u1', 'Hari')], canManage: true, createdBy: 'u1' })));

  it('whoever runs the group renames it and describes it; only what changed is sent', async () => {
    patch.mockResolvedValue({ channel: { id: 'c1', name: 'leads', description: '' } });
    wrap(<MembersPanel channel={{ ...C, canManageMembers: true }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit group' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled(); // nothing changed yet
    fireEvent.change(screen.getByLabelText(/Group name/), { target: { value: 'leads' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/chat/channels/c1', { name: 'leads' }));
    expect(await screen.findByRole('button', { name: 'Edit group' })).toBeInTheDocument();
  });

  it('a refusal is shown and the typed name stays', async () => {
    patch.mockRejectedValue({ rawData: { message: 'A space with that name already exists' } });
    wrap(<MembersPanel channel={{ ...C, canManageMembers: true }} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit group' }));
    fireEvent.change(screen.getByLabelText(/Group name/), { target: { value: 'taken' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already exists');
    expect(screen.getByLabelText(/Group name/)).toHaveValue('taken');
  });

  it('an ordinary member reads the details but gets no Edit button', async () => {
    wrap(<MembersPanel channel={{ ...C, description: 'Weekly plans' }} />);
    expect(await screen.findByText('Weekly plans')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit group' })).not.toBeInTheDocument();
  });
});

it('lists every person who can be added, however many', async () => {
  const everyone = Array.from({ length: 40 }, (_, i) => P(`p${i}`, `Person ${i}`));
  get.mockImplementation((url: string) => Promise.resolve(url === '/chat/people'
    ? { people: everyone } : { members: everyone.slice(0, 9), canManage: true, createdBy: 'p0' }));
  wrap(<MembersPanel channel={C} />);
  expect(await screen.findByText(/31 people you can add/)).toBeInTheDocument();
  screen.getAllByRole('checkbox').forEach((b) => fireEvent.click(b));
  fireEvent.click(screen.getByRole('button', { name: /Add 31 to group/ }));
  await waitFor(() => expect(post.mock.calls[0][1].userIds).toHaveLength(31));
});
