/** Running a group: admins, hand over, settings, leaving, restoring, and the closed message box. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ChatChannel } from '@/hooks/queries/useTeamChat';
import MembersPanel from './MembersPanel';
import DeletedGroupsDialog from './DeletedGroupsDialog';
import { ChannelIcon } from './chatUi';

const api = { get: jest.fn(), post: jest.fn(), put: jest.fn(), patch: jest.fn(), delete: jest.fn() };
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: Object.fromEntries(['get', 'post', 'put', 'patch', 'delete'].map((m) => [m, (...a: unknown[]) => api[m as keyof typeof api](...a)])),
}));
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'staff', staff: { team: 'gtm' } } }) }));

const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const P = (id: string, name: string, groupAdmin = false) => ({ id, name, role: 'staff', team: 'gtm', teamLabel: 'GTM', isHead: false, groupAdmin });
const C = { id: 'c1', name: 'team-leads', description: '', kind: 'space', audience: 'members', canEditDetails: true, canLeave: true } as ChatChannel;
const members = [P('u1', 'Hari', true), P('u2', 'Mona')];
const serve = (over = {}) => api.get.mockImplementation((url: string) => Promise.resolve(
  url === '/chat/people' ? { people: [] }
    : url === '/chat/me' ? { userId: 'u1', canCreateSpace: true }
      : { members, canManage: true, canRun: true, canDelete: true, createdBy: 'u1', whoPosts: 'everyone', whoEdits: 'admins', ...over },
));

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  window.confirm = jest.fn(() => true);
});

it('a group admin makes someone an admin and hands the group over', async () => {
  serve();
  api.put.mockResolvedValue({ members: [members[0], P('u2', 'Mona', true)] });
  api.post.mockResolvedValue({ members: [P('u1', 'Hari'), P('u2', 'Mona', true)] });
  wrap(<MembersPanel channel={C} />);
  expect(await screen.findByText('Group admin')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Remove Hari' })).not.toBeInTheDocument(); // an admin is stepped down first
  fireEvent.click(screen.getByRole('button', { name: 'Options for Mona' }));
  fireEvent.click(screen.getByRole('button', { name: 'Make group admin' }));
  await waitFor(() => expect(api.put).toHaveBeenCalledWith('/chat/channels/c1/admins/u2', { on: true }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Make group admin' })).not.toBeInTheDocument());

  fireEvent.click(screen.getByRole('button', { name: 'Options for Mona' }));
  fireEvent.click(screen.getByRole('button', { name: 'Hand over the group' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/chat/channels/c1/handover', { userId: 'u2' }));
});

it('changes who can send messages', async () => {
  serve();
  api.patch.mockResolvedValue({ channel: { id: 'c1', name: 'team-leads', description: '' } });
  wrap(<MembersPanel channel={C} />);
  fireEvent.change(await screen.findByLabelText('Who can send messages'), { target: { value: 'admins' } });
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/chat/channels/c1', { whoPosts: 'admins' }));
});

it('an ordinary member gets no admin controls, only Leave; a refusal is shown', async () => {
  serve({ canManage: false, canRun: false, canDelete: false });
  api.post.mockRejectedValueOnce({ rawData: { message: 'You are the only group admin.' } });
  const onDeleted = jest.fn();
  wrap(<MembersPanel channel={{ ...C, canEditDetails: false }} onDeleted={onDeleted} />);
  const leave = await screen.findByRole('button', { name: 'Leave group' });
  for (const name of [/Options for/, /Delete group/, /Edit group/]) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  expect(screen.queryByText('Group settings')).not.toBeInTheDocument();
  fireEvent.click(leave);
  expect(await screen.findByRole('alert')).toHaveTextContent('only group admin');
  expect(onDeleted).not.toHaveBeenCalled();
  api.post.mockResolvedValue({ left: true });
  fireEvent.click(leave);
  await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  expect(api.post).toHaveBeenLastCalledWith('/chat/channels/c1/leave', {});
});

it('the company admin restores a deleted group', async () => {
  api.get.mockResolvedValue({ groups: [{ id: 'g1', name: 'old-leads', description: '', memberCount: 9, deletedAt: '2026-12-21T06:00:00Z', deletedBy: 'Hari' }] });
  api.post.mockResolvedValue({ channel: { id: 'g1', name: 'old-leads' } });
  const onRestored = jest.fn();
  wrap(<DeletedGroupsDialog onClose={jest.fn()} onRestored={onRestored} />);
  expect(await screen.findByText(/9 people · deleted 21 Dec 2026 by Hari/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Restore old-leads' }));
  await waitFor(() => expect(onRestored).toHaveBeenCalledWith('g1'));
  expect(api.post).toHaveBeenCalledWith('/chat/groups/g1/restore', {});
});

it("shows the group's own photo as its icon", () => {
  const { container } = render(<ChannelIcon channel={{ ...C, photoUrl: '/api/v1/chat/files/x.jpg' }} />);
  expect(container.querySelector('img')).toHaveAttribute('src', '/api/v1/chat/files/x.jpg');
});
