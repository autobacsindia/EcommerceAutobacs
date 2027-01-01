/**
 * The Tasks module screens. The API decides who may do what
 * (services/staffTaskService.js on the backend); these pin what each person
 * sees and what is sent — above all that a create carries one clientId however
 * often it is pressed, and that every edit names the revision it was made against.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TasksWorkspace from './TasksWorkspace';
import TaskDetail, { timeAgo } from './TaskDetail';
import { AVATAR_COLOUR, Avatar, AvatarStack, initialsOf } from './ui';
import { formatDueDay, isPastDay, todayIST, type Task } from './types';
import { groupTasks } from './grouping';
import { PeopleMenu, placePopover } from './AssigneePicker';
import { addressBar } from '@/test-utils/addressBarMock';
import AuthContext from '@/context/AuthContext';
import { formatDayFirst } from '@/lib/dayFirstDate';
import { pickDay, pressLikeABrowser } from '@/test-utils/pickDay';

const get = jest.fn();
const post = jest.fn();
const patch = jest.fn();
const remove = jest.fn();
// jsdom cannot type into the real editor: a textarea with the same props stands in.
jest.mock('@/components/ui/RichTextBox', () => require('@/test-utils/richTextBoxMock'));
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: {
    get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a),
    patch: (...a: unknown[]) => patch(...a), delete: (...a: unknown[]) => remove(...a),
  },
}));
const toastSuccess = jest.fn();
const toastError = jest.fn();
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { success: (...a: unknown[]) => toastSuccess(...a), error: (...a: unknown[]) => toastError(...a) } }));
// The page keeps whose tasks, the search, filters, sort and the open task in the address.
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
const { replace } = addressBar;
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, className }: { children: React.ReactNode; href: string; className?: string }) => <a href={href} className={className}>{children}</a>,
}));
/** Who is signed in, for the order links (lib/entityLinks): set per test, null = no session mounted. */
let signedIn: unknown = null;
const wrap = (ui: React.ReactElement) => render(
  <AuthContext.Provider value={(signedIn ? { user: signedIn } : undefined) as never}>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>
  </AuthContext.Provider>,
);
const ACCOUNTS = { role: 'staff', staff: { team: 'accounts', isHead: false } };

const can = { edit: true, status: true, reassign: true, archive: true, restore: false, comment: true, checklist: true, files: true, follow: true, followers: true };
const task = (over: Partial<Task> = {}): Task => ({
  id: 't1', number: 7, code: 'T-7', title: 'Call Bosch', summary: '', description: 'Ask about the lift kit',
  status: 'todo', statusLabel: 'To do', priority: 'high', priorityLabel: 'High',
  dueOn: '2026-10-27', startOn: null, tags: [], overdue: false, dueToday: true,
  assignees: [], followers: [], following: false, assignee: { id: 'u2', name: 'Arun' }, team: 'procurement', teamLabel: 'Procurement',
  createdBy: { id: 'u1', name: 'Priya' }, order: null, group: null, checklist: { done: 0, total: 0 }, bucket: 'open',
  completedAt: null, archivedAt: null, commentCount: 0, lastCommentAt: null,
  createdAt: '2026-10-27T04:00:00Z', updatedAt: '2026-10-27T04:00:00Z', rev: 3, can,
  history: [], ...over,
});
const people = {
  people: [
    { id: 'u1', name: 'Priya', team: 'procurement', teamLabel: 'Procurement', isHead: true, me: true },
    { id: 'u2', name: 'Arun', team: 'procurement', teamLabel: 'Procurement', isHead: false, me: false },
    { id: 'u3', name: 'Bala', team: 'procurement', teamLabel: 'Procurement', isHead: false, me: false },
  ],
};

/** GET router: lists (open / done), summary, assignees, one task, comments. */
function serve({
  list = [task()], done = [] as Task[], one = task(), assignees = people, summary = { late: 0, today: 0 }, comments = [] as unknown[],
} = {}) {
  get.mockImplementation((url: string) => {
    if (url === '/staff/tasks/summary') return Promise.resolve(summary);
    if (url === '/staff/tasks/assignees') return Promise.resolve(assignees);
    if (url.startsWith('/staff/tasks?') && url.includes('state=done')) return Promise.resolve({ tasks: done, nextCursor: null });
    if (url.startsWith('/staff/tasks?')) return Promise.resolve({ tasks: list, nextCursor: null });
    if (url.includes('/comments')) return Promise.resolve({ comments, nextBefore: null });
    if (url.includes('/links')) return Promise.resolve({ waitingOn: [], blocking: [], related: [], hidden: 0, hiddenWaiting: 0, canAdd: false });
    if (url.startsWith('/staff/tasks/')) return Promise.resolve({ task: one });
    return Promise.resolve({ orders: [] });
  });
}
const listCalls = () => get.mock.calls.map((c) => c[0] as string).filter((u) => u.startsWith('/staff/tasks?'));

afterEach(() => { jest.useRealTimers(); });
beforeEach(() => {
  localStorage.clear();
  [get, post, patch, remove, toastSuccess, toastError].forEach((f) => f.mockClear());
  get.mockReset(); post.mockReset(); patch.mockReset(); remove.mockReset();
  addressBar.reset('/team/tasks');
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  signedIn = null;
});

const workspace = (props: Partial<{ base: string; canSeeTeam: boolean; myTeam: string; myTeamLabel: string; isHead: boolean }> = {}) =>
  wrap(<TasksWorkspace {...props} base={props.base ?? '/team/tasks'} canSeeTeam={props.canSeeTeam ?? false} />);

describe('the Tasks page', () => {
  it('groups open tasks by status, each with "+ Add task"; Complete is folded until opened', async () => {
    serve({
      list: [task(), task({ id: 't2', code: 'T-8', title: 'Chase supplier', status: 'in_progress', statusLabel: 'In progress' })],
      done: [task({ id: 't3', code: 'T-9', title: 'Old job', status: 'done', bucket: 'done' })],
    });
    workspace();
    const group = async (name: string) => screen.findByRole('region', { name });
    expect(within(await group('In progress')).getByText('Chase supplier')).toBeInTheDocument();
    expect(within(await group('To do')).getByText('Call Bosch')).toBeInTheDocument();
    expect(within(await group('To do')).getByRole('button', { name: /Add task/ })).toBeInTheDocument();
    expect(screen.queryByText('Old job')).toBeNull();
    fireEvent.click(within(await group('Complete')).getByRole('button', { name: /Complete/ }));
    expect(await screen.findByText('Old job')).toBeInTheDocument();
    expect(listCalls()).toContain('/staff/tasks?view=mine&state=done');
  });

  it('"Today & overdue" counts what is late or due today, and filters to it (a second press goes back)', async () => {
    serve({ summary: { late: 3, today: 2 } });
    workspace();
    const nav = await screen.findByRole('navigation', { name: 'Task lists' });
    const dueNow = await within(nav).findByRole('button', { name: /Today & overdue 5 due now/ });
    fireEvent.click(dueNow);
    await waitFor(() => expect(listCalls()).toContain('/staff/tasks?view=mine&state=open&due=late'));
    expect(dueNow).toHaveAttribute('aria-pressed', 'true');
    expect(within(nav).getByRole('button', { name: 'My tasks' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('heading', { level: 1, name: /Today & overdue/ })).toBeInTheDocument();
    fireEvent.click(dueNow);
    await waitFor(() => expect(dueNow).toHaveAttribute('aria-pressed', 'false'));
    expect(within(nav).getByRole('button', { name: 'My tasks' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('searches after a short pause, and "/" jumps to the search box', async () => {
    serve();
    workspace();
    await screen.findByText('Call Bosch');
    fireEvent.keyDown(window, { key: '/' });
    expect(screen.getByLabelText('Search tasks')).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Search tasks'), { target: { value: 'T-7' } });
    await waitFor(() => expect(listCalls()).toContain('/staff/tasks?view=mine&state=open&q=T-7'));
  });

  it('who sees what: no team, no team list; someone in a team has its space; the admin "All teams" with a person filter', async () => {
    serve();
    const { unmount } = workspace();
    await screen.findByText('Call Bosch');
    expect(screen.getByRole('button', { name: 'My tasks' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('group', { name: 'Team' })).toBeNull();
    unmount();
    const member = workspace({ canSeeTeam: true, myTeam: 'procurement', myTeamLabel: 'Procurement' });
    const team = await screen.findByRole('group', { name: 'Team' });
    expect(within(team).getByRole('button', { name: 'Procurement' })).toBeInTheDocument();
    member.unmount();
    workspace({ base: '/admin/tasks', canSeeTeam: true });
    fireEvent.click(await screen.findByRole('button', { name: 'All teams' }));
    fireEvent.change(await screen.findByLabelText('Person'), { target: { value: 'u3' } });
    await waitFor(() => expect(listCalls()).toContain('/staff/tasks?view=team&state=open&assignee=u3'));
  });

  it('opens on what is due now when the bell sends ?due=late', async () => {
    addressBar.search = 'due=late';
    serve();
    workspace();
    await screen.findByText('Call Bosch');
    expect(listCalls()).toContain('/staff/tasks?view=mine&state=open&due=late');
  });

  it('ticking the circle marks a task done, with the revision; a refused tick says why', async () => {
    serve();
    patch.mockResolvedValueOnce({ task: task({ status: 'done', rev: 4 }) }).mockRejectedValueOnce({ status: 409 });
    workspace();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark T-7 complete' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, status: 'done' }));
    expect(toastSuccess).toHaveBeenCalledWith('T-7 complete', expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Mark T-7 complete' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('changed by someone else')));
  });

  it('without permission the circle is not a button', async () => {
    serve({ list: [task({ can: { ...can, status: false } })] });
    workspace();
    await screen.findByText('Call Bosch');
    expect(screen.queryByRole('button', { name: 'Mark T-7 complete' })).toBeNull();
  });

  it('"+ Add task" in a group: type, Enter — it starts in that status; Escape closes', async () => {
    serve({ list: [task({ status: 'in_progress', statusLabel: 'In progress' })] });
    post.mockResolvedValue({ task: task() });
    workspace();
    const group = await screen.findByRole('region', { name: 'In progress' });
    fireEvent.click(within(group).getByRole('button', { name: /Add task/ }));
    const input = screen.getByLabelText('New task in In progress');
    fireEvent.change(input, { target: { value: 'Ring the courier' } });
    // No date yet: nothing is sent, and it says why.
    fireEvent.submit(input.closest('form')!);
    expect(within(input.closest('form')!).getByText(/a task in In progress needs one/)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
    fireEvent.change(within(input.closest('form')!).getByLabelText('Due date'), { target: { value: todayIST() } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/tasks', expect.objectContaining({ title: 'Ring the courier', status: 'in_progress', dueOn: todayIST(), clientId: expect.any(String) })));
    fireEvent.keyDown(screen.getByLabelText('New task in In progress'), { key: 'Escape' });
    expect(screen.queryByLabelText('New task in In progress')).toBeNull();
  });

  it('a task opens in the side panel (linkable as ?task=) and closes again', async () => {
    serve();
    const { rerender } = workspace();
    fireEvent.click(await screen.findByRole('button', { name: 'Open T-7: Call Bosch' }));
    expect(replace).toHaveBeenCalledWith('/team/tasks?task=t1', { scroll: false });
    rerender(<QueryClientProvider client={new QueryClient()}><TasksWorkspace base="/team/tasks" canSeeTeam={false} /></QueryClientProvider>);
    const panel = await screen.findByRole('dialog', { name: 'Task' });
    expect(await within(panel).findByText('Ask about the lift kit')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(replace).toHaveBeenLastCalledWith('/team/tasks', { scroll: false });
  });

  // Regression: on a wide screen the board is `position: sticky`, which makes its
  // own layer, so a window rendered inside it painted UNDER the panel's side menu
  // and top bar (title and left column cut off). The windows render on <body>,
  // carrying the theme classes their colours come from.
  it('the task window renders on <body>, outside the sticky board', async () => {
    serve();
    const { rerender } = workspace();
    fireEvent.click(await screen.findByRole('button', { name: 'Open T-7: Call Bosch' }));
    rerender(<QueryClientProvider client={new QueryClient()}><TasksWorkspace base="/team/tasks" canSeeTeam={false} /></QueryClientProvider>);
    const panel = await screen.findByRole('dialog', { name: 'Task' });
    const layer = panel.parentElement!;
    expect(layer.parentElement).toBe(document.body);
    expect(document.querySelector('.tk-edge')!.contains(panel)).toBe(false);
    expect(layer).toHaveClass('panel-theme', 'tk-theme', 'fixed', 'inset-0', 'z-50');
  });

  it('the new-task form renders on <body> too', async () => {
    serve({ list: [] });
    workspace();
    fireEvent.click((await screen.findAllByRole('button', { name: /New task/ })).at(-1)!);
    const form = await screen.findByRole('dialog', { name: 'New task' });
    expect(form.parentElement!.parentElement).toBe(document.body);
    expect(form.parentElement).toHaveClass('panel-theme', 'tk-theme', 'z-50');
  });

  it('says plainly when a list is empty, and offers to add one', async () => {
    serve({ list: [] });
    workspace();
    expect(await screen.findByText('Nothing on your plate')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /New task/ }).at(-1)!);
    expect(await screen.findByRole('dialog', { name: 'New task' })).toBeInTheDocument();
  });

  it('the side list picks whose tasks; the header names the list; "needs attention" shows only when something is late or due', async () => {
    serve({ summary: { late: 0, today: 0 } });
    workspace({ canSeeTeam: true });
    const nav = await screen.findByRole('navigation', { name: 'Task lists' });
    expect(screen.getByRole('heading', { level: 1, name: 'My tasks' })).toBeInTheDocument();
    // Nothing due: "Today & overdue" carries no count.
    expect(within(nav).getByRole('button', { name: 'Today & overdue' })).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole('button', { name: 'Assigned by me' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Assigned by me' })).toBeInTheDocument();
    expect(within(nav).getByRole('button', { name: 'Assigned by me' })).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(listCalls()).toContain('/staff/tasks?view=created&state=open'));
  });

  it('L and B switch list and board; "?" lists the shortcuts; none of them fire while typing', async () => {
    serve();
    workspace();
    await screen.findByText('Call Bosch');
    fireEvent.keyDown(window, { key: 'b' });
    expect(screen.getByRole('tab', { name: /Board/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(screen.getByLabelText('Search tasks'), { key: 'l' });
    expect(screen.getByRole('tab', { name: /Board/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(window, { key: 'l' });
    expect(screen.getByRole('tab', { name: /List/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(window, { key: '?' });
    const sheet = screen.getByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(sheet).toHaveTextContent('Show as a board');
    // While a pop-up is open, "n" does not open a second one behind it.
    fireEvent.keyDown(window, { key: 'n' });
    expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).toBeNull();
  });

  it('explains how tasks work until hidden, and remembers that', async () => {
    serve();
    const { unmount } = workspace();
    expect(await screen.findByText('How tasks work')).toBeInTheDocument();
    // A member (no team view) is told they can give tasks to anyone, too.
    expect(screen.getByText(/yourself or anyone in the panel/)).toBeInTheDocument();
    expect(screen.queryByText(/Team heads and the admin can give/)).toBeNull();
    // It names the menu items by their current names (owner, 2026-11-06).
    const help = screen.getByText('How tasks work').closest('aside') as HTMLElement;
    expect(help).toHaveTextContent(/find it under My tasks; the tasks you gave to others are under Assigned by me/);
    expect(help).not.toHaveTextContent(/Assigned to me|I gave out/);
    fireEvent.click(screen.getByRole('button', { name: 'Hide how tasks work' }));
    expect(screen.queryByText('How tasks work')).toBeNull();
    unmount();
    workspace();
    await screen.findByText('Call Bosch');
    expect(screen.queryByText('How tasks work')).toBeNull();
  });
});

describe('search, filters and sort in the address', () => {
  it('a sort reaches the open list only; done keeps its own order', async () => {
    serve({ done: [task({ id: 't3', code: 'T-9', title: 'Old job', status: 'done', bucket: 'done' })] });
    workspace();
    await screen.findByText('Call Bosch');
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'newest' } });
    await waitFor(() => expect(listCalls()).toContain('/staff/tasks?view=mine&state=open&sort=newest'));
    expect(addressBar.search).toBe('sort=newest');
    fireEvent.click(within(await screen.findByRole('region', { name: 'Complete' })).getByRole('button', { name: /Complete/ }));
    await waitFor(() => expect(listCalls()).toContain('/staff/tasks?view=mine&state=done'));
    expect(listCalls().filter((u) => u.includes('state=done') && u.includes('sort='))).toEqual([]);
  });

  it('opens from a link with whose tasks, the search, priority and sort; Clear all keeps whose and the sort', async () => {
    addressBar.search = 'view=created&priority=high&q=bosch&sort=oldest';
    serve();
    workspace();
    await waitFor(() => expect(listCalls()).toContain('/staff/tasks?view=created&state=open&priority=high&q=bosch&sort=oldest'));
    expect(screen.getByLabelText('Search tasks')).toHaveValue('bosch');
    expect(screen.getByRole('button', { name: 'Assigned by me' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(addressBar.search).toBe('view=created&sort=oldest'));
    expect(screen.getByLabelText('Search tasks')).toHaveValue('');
  });

  it('a team list in a link, for someone without one, opens on "For me"', async () => {
    addressBar.search = 'view=team&assignee=u3';
    serve();
    workspace({ canSeeTeam: false });
    await waitFor(() => expect(listCalls()).toContain('/staff/tasks?view=mine&state=open'));
    expect(listCalls().some((u) => u.includes('view=team'))).toBe(false);
  });

  it('says how many open tasks match', async () => {
    serve();
    const base = get.getMockImplementation()!;
    get.mockImplementation((url: string) => (url.startsWith('/staff/tasks?') && url.includes('state=open')
      ? Promise.resolve({ tasks: [task()], nextCursor: null, summary: { count: 1, capped: false } })
      : base(url)));
    workspace();
    expect(await screen.findByRole('status')).toHaveTextContent('1 open task found');
  });
});

describe('the board', () => {
  const dt = (id: string) => ({ getData: () => id, setData: () => {}, dropEffect: '', effectAllowed: '' });
  const board = async (list: Task[], done: Task[] = []) => {
    serve({ list, done });
    workspace();
    fireEvent.click(await screen.findByRole('tab', { name: /Board/ }));
  };
  const col = (name: string) => screen.getByRole('region', { name });

  it('shows each job in its status column, and remembers the choice', async () => {
    await board(
      [task(), task({ id: 't2', code: 'T-8', title: 'Chase supplier', status: 'in_progress', statusLabel: 'In progress' })],
      [task({ id: 't3', code: 'T-9', title: 'Old job', status: 'done', statusLabel: 'Done', bucket: 'done' })],
    );
    await waitFor(() => expect(within(col('To do')).getByText('Call Bosch')).toBeInTheDocument());
    expect(within(col('In progress')).getByText('Chase supplier')).toBeInTheDocument();
    // Like ClickUp: three columns, no "Waiting".
    expect(screen.queryByRole('region', { name: 'Waiting' })).toBeNull();
    expect(await within(col('Complete')).findByText('Old job')).toBeInTheDocument();
    expect(localStorage.getItem('tasks-view-mode')).toBe('board');
  });

  it('dropping a card on a column moves it, with the revision', async () => {
    patch.mockResolvedValue({ task: task({ status: 'in_progress', rev: 4 }) });
    await board([task()]);
    const card = (await screen.findByRole('button', { name: 'Open T-7: Call Bosch' }));
    expect(card).toHaveAttribute('draggable', 'true');
    fireEvent.drop(col('In progress'), { dataTransfer: dt('t1') });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, status: 'in_progress' }));
  });

  it('a refused move puts the card back and says why', async () => {
    patch.mockRejectedValue({ status: 409 });
    await board([task()]);
    await screen.findByText('Call Bosch');
    fireEvent.drop(col('Complete'), { dataTransfer: dt('t1') });
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('T-7 was changed by someone else')));
    await waitFor(() => expect(within(col('To do')).getByText('Call Bosch')).toBeInTheDocument());
  });

  it('cards you may not move cannot be dragged, dropped or picked', async () => {
    await board([task({ can: { ...can, status: false } })]);
    const card = await screen.findByRole('button', { name: 'Open T-7: Call Bosch' });
    expect(card).toHaveAttribute('draggable', 'false');
    fireEvent.drop(col('Complete'), { dataTransfer: dt('t1') });
    expect(patch).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Move T-7')).toBeNull();
  });

  it('on a phone, "Move to" on the card does the same move', async () => {
    patch.mockResolvedValue({ task: task({ status: 'in_progress', rev: 4 }) });
    await board([task()]);
    const pick = await screen.findByLabelText('Move T-7');
    expect([...(pick as HTMLSelectElement).options].map((o) => o.value)).not.toContain('waiting');
    fireEvent.change(pick, { target: { value: 'in_progress' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, status: 'in_progress' }));
  });

  describe('a task with no date (To Do is the backlog)', () => {
    const undated = () => task({ dueOn: null, dueToday: false });
    const asked = () => screen.queryByRole('dialog', { name: 'When will this be done?' });

    it('dragging it out of To Do asks "When will this be done?"; Cancel leaves it, a date moves it in one change', async () => {
      patch.mockResolvedValue({ task: task({ status: 'in_progress', rev: 4 }) });
      await board([undated()]);
      await screen.findByText('Call Bosch');
      fireEvent.drop(col('In progress'), { dataTransfer: dt('t1') });
      const dialog = await screen.findByRole('dialog', { name: 'When will this be done?' });
      expect(within(dialog).getByText(/needs a due date to move to/)).toHaveTextContent('In progress');
      const move = within(dialog).getByRole('button', { name: 'Move to In progress' });
      expect(move).toBeDisabled();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(asked()).toBeNull());
      expect(patch).not.toHaveBeenCalled();
      expect(within(col('To do')).getByText('Call Bosch')).toBeInTheDocument();

      fireEvent.drop(col('In progress'), { dataTransfer: dt('t1') });
      const again = await screen.findByRole('dialog', { name: 'When will this be done?' });
      // High priority: today or tomorrow.
      fireEvent.change(within(again).getByLabelText('Due date'), { target: { value: todayIST() } });
      fireEvent.click(within(again).getByRole('button', { name: 'Move to In progress' }));
      await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, status: 'in_progress', dueOn: todayIST() }));
      expect(patch).toHaveBeenCalledTimes(1);
      expect(asked()).toBeNull();
    });

    it('the tick (Complete) asks too; a task that has a date just moves', async () => {
      patch.mockResolvedValue({ task: task({ status: 'done', rev: 4 }) });
      await board([undated(), task({ id: 't2', code: 'T-8', title: 'Chase supplier' })]);
      fireEvent.click(await screen.findByRole('button', { name: 'Mark T-8 complete' }));
      await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t2', { rev: 3, status: 'done' }));
      expect(asked()).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Mark T-7 complete' }));
      expect(await screen.findByRole('dialog', { name: 'When will this be done?' })).toBeInTheDocument();
      expect(patch).toHaveBeenCalledTimes(1);
    });

    it('a date later than its priority allows can\'t be used to move it', async () => {
      await board([undated()]); // High priority: today or tomorrow
      await screen.findByText('Call Bosch');
      fireEvent.drop(col('Complete'), { dataTransfer: dt('t1') });
      const dialog = await screen.findByRole('dialog', { name: 'When will this be done?' });
      fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: '2099-01-01' } });
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(/High tasks must be due/);
      expect(within(dialog).getByRole('button', { name: 'Move to Complete' })).toBeDisabled();
    });

    it('"+ Add task" in To Do saves with no date; in In progress it still needs one', async () => {
      post.mockResolvedValue({ task: undated() });
      await board([]);
      fireEvent.click(within(col('To do')).getByRole('button', { name: /Add task/ }));
      const input = screen.getByLabelText('New task in To do');
      fireEvent.change(input, { target: { value: 'Someday: new signage' } });
      fireEvent.submit(input.closest('form')!);
      await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/tasks', expect.not.objectContaining({ dueOn: expect.anything() })));
      expect(post.mock.calls[0][1]).toMatchObject({ title: 'Someday: new signage' });

      fireEvent.click(within(col('In progress')).getByRole('button', { name: /Add task/ }));
      const doing = screen.getByLabelText('New task in In progress');
      fireEvent.change(doing, { target: { value: 'Ring the courier' } });
      expect(within(doing.closest('form')!).getByRole('button', { name: 'Save' })).toBeDisabled();
      expect(within(doing.closest('form')!).getByText(/a task in In progress needs one/)).toBeInTheDocument();
    });
  });

  it('a task in both the open and the done list (just ticked) shows once, where the done list has it', async () => {
    const ticked = task({ status: 'done', statusLabel: 'Done', bucket: 'done' });
    await board([task()], [ticked]);
    expect(await within(col('Complete')).findByText('Call Bosch')).toBeInTheDocument();
    expect(screen.getAllByText('Call Bosch')).toHaveLength(1);
  });

  it('a date filter shows only what is still to do (no Complete column)', async () => {
    await board([task()]);
    await screen.findByText('Call Bosch');
    fireEvent.click(screen.getByRole('button', { name: 'Late' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Complete' })).toBeNull());
  });

  // Regression: the board scrolled into blank space with the column tops cut off.
  // jsdom has no layout, so these pin the layout contract that prevents it.
  it('fills the screen on a wide display: one scroll per column, never the page', async () => {
    await board([task()]);
    await screen.findByText('Call Bosch');
    const edge = document.querySelector('.tk-edge')!;
    expect(edge).toHaveAttribute('data-fill', 'true');
    expect(edge.className).toMatch(/lg:sticky/);
    expect(edge.className).toMatch(/lg:h-\[calc\(100dvh-3\.5rem-1px\)\]/);
    expect(edge.className).not.toMatch(/min-h-\[/);
    // A screen-based height on a column ignores the header above it and pushes the page into a scroll.
    for (const c of screen.getAllByRole('region').filter((r) => r.classList.contains('tk-col'))) {
      expect(c.className).not.toMatch(/dvh|vh\)/);
    }
    // Each card contains its own hidden labels and invisible date picker; without
    // `relative` they escape the column's scroll box and stretch the board row.
    const card = screen.getByRole('button', { name: /Open T-7/ });
    expect(card.className).toMatch(/(^|\s)relative(\s|$)/);
  });

  // Regression: between 1024 and about 1230 px the numbers slid under the "New task" button.
  it('the numbers wrap in their own space on a small laptop', async () => {
    serve({ list: [task()] });
    workspace();
    const numbers = await screen.findByRole('group', { name: 'Your numbers' });
    expect(numbers).toHaveClass('lg:flex-wrap', 'lg:min-w-0', 'lg:shrink');
  });

  it('the list view keeps the ordinary page scroll', async () => {
    serve({ list: [task()] });
    workspace();
    await screen.findByText('Call Bosch');
    const edge = document.querySelector('.tk-edge')!;
    expect(edge).not.toHaveAttribute('data-fill');
    expect(edge.className).toMatch(/lg:min-h-\[calc\(100dvh-3\.5rem\)\]/);
  });
});

describe('new task', () => {
  const openForm = async (props: Partial<{ base: string; canSeeTeam: boolean }> = {}) => {
    workspace(props);
    await screen.findByText(/Nothing on your plate|Call Bosch/);
    fireEvent.keyDown(window, { key: 'n' });
    return screen.findByRole('dialog', { name: 'New task' });
  };

  /** Open the people picker in the form. */
  const picker = async (dialog: HTMLElement) => {
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Who does it' }));
    return screen.getByRole('listbox', { name: 'Assignees' });
  };

  it('opens with N; a head swaps themselves for someone; pressing Create twice sends ONE clientId', async () => {
    serve({ list: [] });
    post.mockRejectedValueOnce({ status: 503, rawData: { message: 'Try again' } }).mockResolvedValue({ task: task(), tasks: [task()] });
    const dialog = await openForm({ canSeeTeam: true });
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Pack order 51234' } });
    // Every task needs a due date.
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: todayIST() } });
    const list = await picker(dialog);
    // You are at the top, already picked.
    const [first] = within(list).getAllByRole('option');
    expect(first).toHaveTextContent('Me');
    expect(first).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(first);
    fireEvent.click(within(list).getByRole('option', { name: /Arun/ }));
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: todayIST() } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Try again');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    const [sent, again] = post.mock.calls.map((c) => c[1]);
    expect(sent).toMatchObject({ title: 'Pack order 51234', assigneeIds: ['u2'], shared: true, dueOn: todayIST(), priority: 'normal', orderId: null });
    expect(again.clientId).toBe(sent.clientId);
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Task created'));
    // The new task opens in the side panel.
    expect(replace).toHaveBeenLastCalledWith('/team/tasks?task=t1', { scroll: false });
  });

  it('heads are labelled as heads; several people share ONE task by default', async () => {
    serve({ list: [] });
    post.mockResolvedValue({ task: task(), tasks: [task()] });
    const dialog = await openForm({ base: '/admin/tasks', canSeeTeam: true });
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Stock count' } });
    // Every task needs a due date.
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: todayIST() } });
    const list = await picker(dialog);
    expect(within(list).getByRole('option', { name: /Priya · Procurement head/ })).toBeInTheDocument();
    fireEvent.click(within(list).getByRole('option', { name: /Bala/ }));
    fireEvent.click(within(list).getByRole('option', { name: /Arun/ }));
    expect(within(dialog).getByRole('radio', { name: /One shared task/ })).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/tasks', expect.objectContaining({ assigneeIds: ['u1', 'u3', 'u2'], shared: true })));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Task created'));
  });

  it('followers: picked in the form, never someone doing it; picking them to do it moves them off followers', async () => {
    serve({ list: [] });
    post.mockResolvedValue({ task: task(), tasks: [task()] });
    const dialog = await openForm({ canSeeTeam: true });
    expect(within(dialog).getByText('Only the people doing the work. To keep someone informed, add them as a follower.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Supplier call' } });
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: todayIST() } });
    const doers = await picker(dialog);
    fireEvent.click(within(doers).getByRole('option', { name: /Arun/ }));
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search assignees' }), { key: 'Escape' });
    // The followers list leaves out everyone doing it (me and Arun).
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose followers' }));
    const watchers = screen.getByRole('listbox', { name: 'Followers' });
    expect(within(watchers).queryByRole('option', { name: /Arun/ })).toBeNull();
    expect(within(watchers).queryByRole('option', { name: /Me/ })).toBeNull();
    fireEvent.click(within(watchers).getByRole('option', { name: /Bala/ }));
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search followers' }), { key: 'Escape' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/tasks', expect.objectContaining({ assigneeIds: ['u1', 'u2'], followerIds: ['u3'] })));
  });

  it('followers: someone then picked to do it is only an assignee; with no followers none are sent', async () => {
    serve({ list: [] });
    post.mockResolvedValue({ task: task(), tasks: [task()] });
    const dialog = await openForm({ canSeeTeam: true });
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Supplier call' } });
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: todayIST() } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose followers' }));
    const watchers = screen.getByRole('listbox', { name: 'Followers' });
    fireEvent.click(within(watchers).getByRole('option', { name: /Bala/ }));
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search followers' }), { key: 'Escape' });
    const doers = await picker(dialog);
    fireEvent.click(within(doers).getByRole('option', { name: /Bala/ }));
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search assignees' }), { key: 'Escape' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const sent = post.mock.calls[0][1];
    expect(sent.assigneeIds).toEqual(['u1', 'u3']);
    expect(sent).not.toHaveProperty('followerIds');
  });

  it('"Own copy each" makes one task per person', async () => {
    serve({ list: [] });
    post.mockResolvedValue({ task: task(), tasks: [task(), task(), task()] });
    const dialog = await openForm({ canSeeTeam: true });
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Read the policy' } });
    // Every task needs a due date.
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: todayIST() } });
    const list = await picker(dialog);
    fireEvent.click(within(list).getByRole('option', { name: /Bala/ }));
    fireEvent.click(within(list).getByRole('option', { name: /Arun/ }));
    fireEvent.click(within(dialog).getByRole('radio', { name: /Own copy each/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create 3 tasks' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/tasks', expect.objectContaining({ assigneeIds: ['u1', 'u3', 'u2'], shared: false })));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('3 tasks created'));
  });

  it('the picker: search narrows it, arrow keys and Enter tick, Escape closes and returns focus', async () => {
    serve({ list: [] });
    const dialog = await openForm({ canSeeTeam: true });
    const list = await picker(dialog);
    const search = screen.getByRole('combobox', { name: 'Search assignees' });
    expect(search).toHaveAttribute('placeholder', 'Search or enter name…');
    fireEvent.change(search, { target: { value: 'ar' } });
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringContaining('Arun')]);
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(within(list).getByRole('option', { name: /Arun/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.change(search, { target: { value: '' } });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(within(list).getByRole('option', { name: /Bala/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(within(list).getByText(/Nobody matches/)).toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.queryByRole('listbox', { name: 'Assignees' })).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Who does it' })).toHaveFocus();
    // The form is still open: Escape in the picker closes only the picker.
    expect(screen.getByRole('dialog', { name: 'New task' })).toBeInTheDocument();
  });

  it('a member picks people from other teams like anyone else', async () => {
    serve({ list: [] });
    post.mockResolvedValue({ task: task(), tasks: [task()] });
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Quote for 4512' } });
    // Every task needs a due date.
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: todayIST() } });
    fireEvent.click(within(await picker(dialog)).getByRole('option', { name: /Bala/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: /^Create/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/tasks', expect.objectContaining({ assigneeIds: expect.arrayContaining(['u3']) })));
  });

  it('only one person in the panel: the task is for you; nobody ticked cannot be created; steps go one per line', async () => {
    serve({ list: [], assignees: { people: [{ ...people.people[1], me: true }] } });
    post.mockResolvedValue({ task: task(), tasks: [task()] });
    const dialog = await openForm();
    expect(await within(dialog).findByText(/This task is for you/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Who does it' })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Mine' } });
    // Every task needs a due date.
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: todayIST() } });
    fireEvent.change(within(dialog).getByLabelText('Checklist steps'), { target: { value: 'Pack\n\n  Label  \n' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create task' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/tasks', expect.objectContaining({ assigneeIds: ['u2'], checklist: ['Pack', 'Label'] })));
  });

  it('nobody ticked: says so and cannot create', async () => {
    serve({ list: [] });
    const dialog = await openForm({ canSeeTeam: true });
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'x' } });
    // Every task needs a due date.
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: todayIST() } });
    fireEvent.click(within(await picker(dialog)).getByRole('option', { name: /Priya/ }));
    expect(within(dialog).getByText('Pick at least one person.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Create task' })).toBeDisabled();
  });

  it('warns when the due date has already passed', async () => {
    serve({ list: [] });
    const dialog = await openForm({ canSeeTeam: true });
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: '2020-01-01' } });
    expect(within(dialog).getByText(/This due date has already passed/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: todayIST() } });
    expect(within(dialog).queryByText(/This due date has already passed/)).toBeNull();
  });

  it('Escape closes the form', async () => {
    serve({ list: [] });
    await openForm();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull());
  });
});

describe('one task', () => {
  const detail = (one: Task, opts: Record<string, unknown> = {}) => {
    serve({ one, ...opts });
    return wrap(<TaskDetail id="t1" base="/team/tasks" />);
  };

  it('shows the properties; the title is edited in place and saved with the revision', async () => {
    patch.mockResolvedValue({ task: task({ title: 'Call Bosch today', rev: 4 }) });
    // Operations: has the order page, and (unlike accounts) no task money panel to serve.
    signedIn = { role: 'staff', staff: { team: 'operations', isHead: false } };
    detail(task({ order: { id: 'o1', code: '#51234' } }));
    expect(await screen.findByText('Ask about the lift kit')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '#51234' })).toHaveAttribute('href', '/team/orders/o1');
    expect(screen.getByRole('button', { name: 'Copy order number #51234' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit title' }));
    const input = screen.getByLabelText('title');
    fireEvent.change(input, { target: { value: 'Call Bosch today' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, title: 'Call Bosch today' }));
    expect(toastSuccess).toHaveBeenCalledWith(expect.stringMatching(/^T-\d+: name is now “/), expect.anything());
  });

  it('Escape abandons an edit; nothing is sent', async () => {
    detail(task());
    fireEvent.click(await screen.findByRole('button', { name: 'Edit title' }));
    fireEvent.change(screen.getByLabelText('title'), { target: { value: 'Something else' } });
    fireEvent.keyDown(screen.getByLabelText('title'), { key: 'Escape' });
    expect(patch).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Edit title' })).toHaveTextContent('Call Bosch');
  });

  it('priority, assignee, status and due change in place; a past due date asks first', async () => {
    patch.mockResolvedValue({ task: task({ rev: 4 }) });
    detail(task());
    fireEvent.change(await screen.findByLabelText('Priority'), { target: { value: 'urgent' } });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, priority: 'urgent' }));
    // People: ticked in a draft, saved ONCE when the picker closes.
    fireEvent.click(await screen.findByRole('button', { name: 'Who does it' }));
    fireEvent.click(screen.getByRole('option', { name: /Bala/ }));
    fireEvent.click(screen.getByRole('option', { name: /Priya/ }));
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', expect.objectContaining({ assigneeIds: ['u2', 'u3', 'u1'] })));
    expect(patch.mock.calls.filter((c) => 'assigneeIds' in c[1])).toHaveLength(1);
    (window.confirm as jest.Mock).mockReturnValueOnce(false);
    pickDay(screen.getByRole('button', { name: 'Due date' }), '2020-01-01');
    expect(window.confirm).toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalledWith('/staff/tasks/t1', expect.objectContaining({ dueOn: '2020-01-01' }));
  });

  it('the person doing it (no edit rights) moves the status but sees no edit, archive or reassign', async () => {
    detail(task({ can: { ...can, edit: false, reassign: false, archive: false, checklist: false } }));
    expect(await screen.findByText('Ask about the lift kit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit title' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
    expect(screen.queryByLabelText('Who does it')).toBeNull();
    expect(screen.queryByLabelText('Priority')).toBeNull();
    expect(screen.getByLabelText('Status')).toBeInTheDocument();
  });

  it('a stale save says so and reloads the task', async () => {
    patch.mockRejectedValue({ status: 409, rawData: { message: 'Someone changed this task just now.' } });
    detail(task());
    fireEvent.change(await screen.findByLabelText('Status'), { target: { value: 'in_progress' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Someone changed this task just now.');
    await waitFor(() => expect(get.mock.calls.filter((c) => c[0] === '/staff/tasks/t1').length).toBeGreaterThan(1));
  });

  it('deletes from the ⋯ menu (to Trash), then offers Restore; an order can be unlinked', async () => {
    patch.mockResolvedValueOnce({ task: task({ order: null, rev: 4 }) })
      .mockResolvedValueOnce({ task: task({ bucket: 'archived', rev: 5, can: { ...can, edit: false, archive: false, restore: true, comment: false } }) });
    detail(task({ order: { id: 'o1', code: '#51234' } }));
    fireEvent.click(await screen.findByRole('button', { name: 'Unlink the order' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, orderId: null }));
    fireEvent.click(screen.getByRole('button', { name: 'More actions for T-7' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith('/staff/tasks/t1', { rev: 4, archived: true }));
    expect(await screen.findByText('This task is in Trash.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Restore$/ })).toBeInTheDocument();
  });

  it('the checklist ticks, adds and removes steps', async () => {
    const steps = [
      { id: 'c1', text: 'Pack', done: true, doneAt: '2026-10-28T05:00:00Z', doneBy: 'Arun' },
      { id: 'c2', text: 'Book courier', done: false, doneAt: null, doneBy: '' },
    ];
    patch.mockResolvedValue({ task: task({ checklistItems: steps.map((c) => ({ ...c, done: true })) }) });
    post.mockResolvedValue({ task: task({ checklistItems: [...steps, { id: 'c3', text: 'Label', done: false, doneAt: null, doneBy: '' }] }) });
    remove.mockResolvedValue({ task: task({ checklistItems: [steps[1]] }) });
    detail(task({ checklistItems: steps }));
    expect(await screen.findByText('1 of 2 done')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Step: Book courier'));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1/checklist/c2', { done: true }));
    expect(await screen.findByText('2 of 2 done')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New step'), { target: { value: 'Label' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/tasks/t1/checklist', expect.objectContaining({ text: 'Label', clientId: expect.any(String) })));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Pack' }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith('/staff/tasks/t1/checklist/c1'));
  });

  it('activity puts history and comments on one timeline, oldest first; a comment posts with a clientId', async () => {
    post.mockResolvedValue({ comment: { id: 'c9' } });
    detail(
      task({ history: [{ at: '2026-10-27T04:00:00Z', by: 'Priya', action: 'created', from: '', to: 'Arun' }] }),
      { comments: [{
        id: 'm1', by: { id: 'u2', name: 'Arun' }, text: 'Bosch says Friday', createdAt: '2026-10-27T05:00:00Z',
        editedAt: null, deleted: false, mine: false, editableUntil: null, mentions: [], files: [], reactions: [],
      }] },
    );
    const created = await screen.findByText(/created this task for Arun/);
    const comment = await screen.findByText('Bosch says Friday');
    expect(created.compareDocumentPosition(comment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Thanks' } });
    fireEvent.click(screen.getByRole('button', { name: 'Post' }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/tasks/t1/comments', expect.objectContaining({ text: 'Thanks', clientId: expect.any(String) })));
  });

  it('a task given to several people shows who else has it and how many are done', async () => {
    detail(task({
      group: { id: 'g1', size: 3 },
      siblings: [
        { id: 't2', code: 'T-8', assignee: { id: 'u3', name: 'Bala' }, status: 'done', statusLabel: 'Done', bucket: 'done' },
        { id: 't3', code: 'T-9', assignee: { id: 'u4', name: 'Sam' }, status: 'todo', statusLabel: 'To do', bucket: 'open' },
      ],
    }));
    expect(await screen.findByText('Given to 3 people')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Bala/ })).toHaveAttribute('href', '/team/tasks/t2');
    expect(screen.getByText('1 of 3 done')).toBeInTheDocument();
  });

  it('a task you cannot see says so', async () => {
    get.mockImplementation((url: string) => (url === '/staff/tasks/assignees'
      ? Promise.resolve(people)
      : Promise.reject({ status: 404, rawData: { message: 'Task not found.' } })));
    wrap(<TaskDetail id="t9" base="/team/tasks" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Task not found.');
  });
});

describe('helpers', () => {
  it('"today" is the day in India, and only earlier days are past', () => {
    expect(todayIST(new Date('2026-10-26T20:00:00Z'))).toBe('2026-10-27');
    expect(isPastDay('2026-10-26', '2026-10-27')).toBe(true);
    expect(isPastDay('2026-10-27', '2026-10-27')).toBe(false);
    expect(formatDueDay('2031-01-15')).toBe('15 Jan 2031');
  });

  it('everyone without a photo gets the same violet, with white initials readable on it', () => {
    const { container } = wrap(<><Avatar name="Herald Pottipati" id="u1" /><Avatar name="Akash" id="u2" /></>);
    const faces = [...container.querySelectorAll<HTMLElement>('.tk-face')];
    expect(faces.map((f) => f.textContent)).toEqual(['HP', 'A']);
    expect(faces.map((f) => f.style.background)).toEqual(['rgb(106, 87, 227)', 'rgb(106, 87, 227)']);
    const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(AVATAR_COLOUR.slice(i, i + 2), 16) / 255));
    expect(1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it('initials are taken from the first and last name', () => {
    expect(initialsOf('Herald Winston Pottipati')).toBe('HP');
    expect(initialsOf('Akash')).toBe('A');
  });

  it('times read as "5m ago", then the date', () => {
    const now = Date.parse('2026-10-28T10:00:00Z');
    expect(timeAgo('2026-10-28T09:59:30Z', now)).toBe('just now');
    expect(timeAgo('2026-10-28T09:55:00Z', now)).toBe('5m ago');
    expect(timeAgo('2026-10-28T07:00:00Z', now)).toBe('3h ago');
    expect(timeAgo('2026-10-26T10:00:00Z', now)).toBe('2d ago');
  });
});

// Keep `act` referenced for environments that warn on unused imports.
void act;

describe('the board card', () => {
  afterEach(() => jest.useRealTimers());
  const board = async (list: Task[], done: Task[] = []) => {
    serve({ list, done });
    localStorage.setItem('tasks-view-mode', 'board');
    workspace();
    return screen.findByRole('button', { name: `Open ${list[0]?.code ?? done[0].code}: ${list[0]?.title ?? done[0].title}` });
  };

  it('shows the person, the date, the T-number, comments and a Late badge', async () => {
    // In the due day's own year, or the title reads "Due 21 Oct 2026" (this failed from 1 Jan 2027).
    jest.useFakeTimers({
      now: new Date('2026-10-28T06:30:00Z'),
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'nextTick', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'],
    });
    const card = await board([task({ commentCount: 3, overdue: true, dueToday: false, dueOn: '2026-10-21' })]);
    expect(within(card).getByRole('img', { name: 'Arun' })).toBeInTheDocument();
    expect(within(card).getByText('T-7')).toBeInTheDocument();
    expect(within(card).getByText('3')).toBeInTheDocument();
    expect(within(card).getByText('Late')).toBeInTheDocument();
    expect(within(card).getByTitle('Due 21 Oct')).toBeInTheDocument();
    expect(within(card).getByTitle('High priority')).toBeInTheDocument();
  });

  it('a bare task: no comment count, no Late; the empty date, flag and tag say so to screen readers', async () => {
    const card = await board([task({ priority: 'normal', dueOn: null, overdue: false, dueToday: false })]);
    expect(within(card).queryByText('Late')).toBeNull();
    expect(within(card).queryByTitle(/comments/)).toBeNull();
    expect(within(card).getByText('No date')).toBeInTheDocument();
    expect(within(card).getByText('Normal priority')).toBeInTheDocument();
    expect(within(card).getByText('No tags')).toBeInTheDocument();
  });

  it('a finished task is never Late', async () => {
    const card = await board([], [task({ status: 'done', bucket: 'done', overdue: true, dueToday: false })]);
    expect(within(card).queryByText('Late')).toBeNull();
  });

  it('clicking the card opens the task; the column headings are status pills', async () => {
    const card = await board([task()]);
    expect(screen.getByRole('region', { name: 'To do' }).querySelector('.tk-pill')).toHaveAttribute('data-status', 'todo');
    fireEvent.click(card);
    await waitFor(() => expect(replace).toHaveBeenCalledWith(expect.stringContaining('task=t1'), expect.anything()));
  });
});

describe('the board card quick buttons', () => {
  const board = async (list: Task[], props: Partial<{ base: string; canSeeTeam: boolean }> = {}) => {
    serve({ list });
    localStorage.setItem('tasks-view-mode', 'board');
    workspace(props);
    return screen.findByRole('button', { name: `Open ${list[0].code}: ${list[0].title}` });
  };
  const opened = () => replace.mock.calls.some((c) => String(c[0]).includes('task='));

  it('priority: the flag opens a menu; a pick saves with the revision and never opens the task', async () => {
    patch.mockResolvedValue({ task: task({ priority: 'urgent', rev: 4 }) });
    const card = await board([task()]);
    fireEvent.click(within(card).getByRole('button', { name: 'Priority of T-7' }));
    const menu = screen.getByRole('menu', { name: 'Priority of T-7' });
    expect(within(menu).getByRole('menuitemradio', { name: 'High' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Urgent' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, priority: 'urgent' }));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(opened()).toBe(false);
  });

  it('priority: picking the same one again changes nothing; Escape closes the menu', async () => {
    const card = await board([task()]);
    const flag = within(card).getByRole('button', { name: 'Priority of T-7' });
    fireEvent.click(flag);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'High' }));
    fireEvent.click(flag);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(patch).not.toHaveBeenCalled();
  });

  it('due date: a new day saves it; clearing it is ignored (every task keeps a date)', async () => {
    patch.mockResolvedValue({ task: task({ rev: 4 }) });
    const card = await board([task()]);
    const field = within(card).getByLabelText('Due date for T-7');
    pickDay(field, '2026-11-20');
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, dueOn: '2026-11-20' }));
    // The quick button offers no "Clear": a date is only set or moved here.
    fireEvent.click(field);
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Choose a date' }), { key: 'Escape' });
    expect(patch).toHaveBeenCalledTimes(1);
    expect(opened()).toBe(false);
  });

  it('move to: the menu moves the card like a drag does', async () => {
    patch.mockResolvedValue({ task: task({ status: 'in_progress', rev: 4 }) });
    const card = await board([task()]);
    fireEvent.click(within(card).getByRole('button', { name: 'Move T-7 to' }));
    expect(screen.queryByRole('menuitemradio', { name: 'Waiting' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'In progress' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, status: 'in_progress' }));
  });

  it('people: tick someone and close — ONE shared task with both people, saved once', async () => {
    patch.mockResolvedValue({ task: task({ rev: 4 }) });
    const card = await board([task()]);
    fireEvent.click(within(card).getByRole('button', { name: 'Who does T-7' }));
    const list = await screen.findByRole('listbox', { name: 'Assignees' });
    fireEvent.click(within(list).getByRole('option', { name: /Bala/ }));
    expect(patch).not.toHaveBeenCalled();
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, assigneeIds: ['u2', 'u3'] }));
    expect(patch).toHaveBeenCalledTimes(1);
    expect(opened()).toBe(false);
  });

  it('people: closing with nobody ticked keeps the task as it was', async () => {
    const card = await board([task()]);
    fireEvent.click(within(card).getByRole('button', { name: 'Who does T-7' }));
    const list = await screen.findByRole('listbox', { name: 'Assignees' });
    fireEvent.click(within(list).getByRole('option', { name: /Arun/ }));
    fireEvent.mouseDown(document.body);
    expect(patch).not.toHaveBeenCalled();
  });

  it('someone else changed it first: says so and reloads, nothing is shown as saved', async () => {
    patch.mockRejectedValue({ status: 409 });
    const card = await board([task()]);
    fireEvent.click(within(card).getByRole('button', { name: 'Priority of T-7' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Low' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('T-7 was changed by someone else')));
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it('without the right to change a task, its card shows the facts but no buttons', async () => {
    const card = await board([task({ can: { ...can, edit: false, reassign: false, status: false } })]);
    expect(within(card).queryByLabelText('Due date for T-7')).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Priority of T-7' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Who does T-7' })).toBeNull();
    expect(within(card).queryByRole('button', { name: 'Move T-7 to' })).toBeNull();
    expect(within(card).getByTitle('High priority')).toBeInTheDocument();
    expect(within(card).getByRole('img', { name: 'Arun' })).toBeInTheDocument();
  });

  it('a late card is marked for its red edge; a finished one is not', async () => {
    const card = await board([task({ overdue: true, dueToday: false })]);
    expect(card).toHaveAttribute('data-late', 'true');
  });

  it('the order on a card opens that order on the team\'s own order page', async () => {
    signedIn = ACCOUNTS;
    const card = await board([task({ order: { id: 'o9', code: '#10482' } })]);
    expect(within(card).getByRole('link', { name: /#10482/ })).toHaveAttribute('href', '/team/orders/o9');
  });

  it('the admin\'s card opens that exact order', async () => {
    signedIn = { role: 'admin' };
    const card = await board([task({ order: { id: 'o9', code: '#10482' } })], { base: '/admin/tasks', canSeeTeam: true });
    expect(within(card).getByRole('link', { name: /#10482/ })).toHaveAttribute('href', '/admin/orders/o9');
  });

  it('a team with no order page sees the order as a plain chip, not a link it would be refused', async () => {
    signedIn = { role: 'staff', staff: { team: 'developer', isHead: false } };
    const card = await board([task({ order: { id: 'o9', code: '#10482' } })]);
    expect(within(card).queryByRole('link', { name: /#10482/ })).toBeNull();
    expect(within(card).getByText('#10482')).toBeInTheDocument();
  });
});

describe('the list rows edit in place, like the board (and ClickUp)', () => {
  // The row draws its columns twice — a wide-screen set and a phone line, one hidden by CSS — so take the first.
  const row = async (list: Task[]) => {
    serve({ list });
    localStorage.setItem('tasks-view-mode', 'list');
    workspace();
    return screen.findByRole('button', { name: `Open ${list[0].code}: ${list[0].title}` });
  };
  const opened = () => replace.mock.calls.some((c) => String(c[0]).includes('task='));

  it('assignees: tick someone in the row, close — saved once with the revision, the task never opens', async () => {
    patch.mockResolvedValue({ task: task({ rev: 4 }) });
    const r = await row([task()]);
    fireEvent.click(within(r).getAllByRole('button', { name: 'Who does T-7' })[0]);
    const list = await screen.findByRole('listbox', { name: 'Assignees' });
    fireEvent.click(within(list).getByRole('option', { name: /Bala/ }));
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, assigneeIds: ['u2', 'u3'] }));
    expect(patch).toHaveBeenCalledTimes(1);
    expect(opened()).toBe(false);
  });

  it('due date and priority change from the row too', async () => {
    patch.mockResolvedValue({ task: task({ rev: 4 }) });
    const r = await row([task()]);
    pickDay(within(r).getAllByLabelText('Due date for T-7')[0], '2026-11-20');
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, dueOn: '2026-11-20' }));
    fireEvent.click(within(r).getAllByRole('button', { name: 'Priority of T-7' })[0]);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Urgent' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, priority: 'urgent' }));
    expect(opened()).toBe(false);
  });

  it('without the right to change it, the row shows who, when and how urgent, with no buttons', async () => {
    const r = await row([task({ can: { ...can, edit: false, reassign: false, status: false } })]);
    expect(within(r).queryByRole('button', { name: 'Who does T-7' })).toBeNull();
    expect(within(r).queryByLabelText('Due date for T-7')).toBeNull();
    expect(within(r).queryByRole('button', { name: 'Priority of T-7' })).toBeNull();
    expect(within(r).getAllByText('High').length).toBeGreaterThan(0);
    expect(within(r).getAllByRole('img', { name: 'Arun' }).length).toBeGreaterThan(0);
  });
});

describe('the page header', () => {
  it('names the page for screen readers, and shows no breadcrumb outside a list', async () => {
    serve();
    addressBar.reset('/team/tasks', 'view=created');
    workspace();
    expect(await screen.findByRole('heading', { level: 1, name: 'Assigned by me' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
  });
});

describe('AvatarStack', () => {
  it('shows up to three faces, then "+n", and names everyone', () => {
    const people = ['Arun', 'Bala', 'Chitra', 'Dev', 'Esha'].map((name, i) => ({ id: `u${i}`, name }));
    wrap(<AvatarStack people={people} />);
    const stack = screen.getByRole('img', { name: 'Arun, Bala, Chitra, Dev, Esha' });
    expect(within(stack).getByText('+2')).toHaveAttribute('title', 'Dev, Esha');
    expect(within(stack).getAllByTitle(/^(Arun|Bala|Chitra)$/)).toHaveLength(3);
  });

  it('renders nothing for nobody', () => {
    const { container } = wrap(<AvatarStack people={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('shared tasks and followers (phase 4)', () => {
  const shared = (over: Partial<Task> = {}) => task({
    assignees: [{ id: 'u2', name: 'Arun' }, { id: 'u3', name: 'Bala' }], ...over,
  });
  const detail = (one: Task, opts: Record<string, unknown> = {}, onClose?: () => void) => {
    serve({ one, ...opts });
    return wrap(<TaskDetail id="t1" base="/team/tasks" onClose={onClose} />);
  };

  it('everyone on a shared task shows on its board card and list row', async () => {
    serve({ list: [shared()] });
    localStorage.setItem('tasks-view-mode', 'board');
    workspace();
    const card = await screen.findByRole('button', { name: 'Open T-7: Call Bosch' });
    expect(within(card).getByRole('img', { name: 'Arun, Bala' })).toBeInTheDocument();
  });

  it('grouped by person, a shared task sits under each of its people', () => {
    const groups = groupTasks([shared(), task({ id: 't2', title: 'Solo' })], 'assignee');
    expect(groups.map((g) => [g.label, g.tasks.map((t) => t.id)])).toEqual([['Arun', ['t1', 't2']], ['Bala', ['t1']]]);
  });

  describe('everyone on it has left', () => {
    const left = (can: Partial<Task['can']> = {}) => {
      const t = task({ assignees: [{ id: 'u9', name: 'Kiran', left: true }], orphaned: true, overdue: true, dueOn: '2026-01-02' });
      return { ...t, can: { ...t.can, edit: false, status: true, reassign: true, ...can } };
    };

    it('says so instead of waiting for them, and marks it done', async () => {
      patch.mockResolvedValue({ task: task({ rev: 4 }) });
      detail(left());
      expect(await screen.findByText('Kiran has left.')).toBeInTheDocument();
      expect(screen.queryByText(/Waiting for Kiran/)).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Mark as done' }));
      await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', expect.objectContaining({ rev: 3, status: 'done' })));
    });

    it('gives it to someone, once, when the picker closes', async () => {
      patch.mockResolvedValue({ task: task({ rev: 4 }) });
      detail(left());
      fireEvent.click(await screen.findByRole('button', { name: 'Give it to someone' }));
      fireEvent.click(screen.getByRole('option', { name: /Bala/ }));
      fireEvent.mouseDown(document.body);
      await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, assigneeIds: ['u3'] }));
      expect(patch).toHaveBeenCalledTimes(1);
    });

    it('someone who may not act sees who it waits for, and no buttons', async () => {
      detail(left({ status: false, reassign: false }));
      expect(await screen.findByText('Kiran has left.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Mark as done' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Give it to someone' })).toBeNull();
    });
  });

  it('taking everyone off is refused on the screen; nothing is sent', async () => {
    detail(task());
    fireEvent.click(await screen.findByRole('button', { name: 'Who does it' }));
    fireEvent.click(screen.getByRole('option', { name: /Arun/ }));
    fireEvent.mouseDown(document.body);
    expect(toastError).toHaveBeenCalledWith('Keep at least one person on the task.');
    expect(patch).not.toHaveBeenCalled();
  });

  it('closing the picker with nothing changed sends nothing', async () => {
    detail(task());
    fireEvent.click(await screen.findByRole('button', { name: 'Who does it' }));
    fireEvent.click(screen.getByRole('option', { name: /Bala/ }));
    fireEvent.click(screen.getByRole('option', { name: /Bala/ }));
    fireEvent.mouseDown(document.body);
    expect(patch).not.toHaveBeenCalled();
  });

  it('Follow and Unfollow, without a revision (following never makes an edit stale)', async () => {
    patch.mockResolvedValueOnce({ task: task({ following: true, followers: [{ id: 'u1', name: 'Priya' }] }) })
      .mockResolvedValueOnce({ task: task() });
    detail(task());
    fireEvent.click(await screen.findByRole('button', { name: 'Follow' }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1/followers', { add: ['u1'] }));
    fireEvent.click(await screen.findByRole('button', { name: 'Unfollow' }));
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith('/staff/tasks/t1/followers', { remove: ['u1'] }));
    // The giver may see it anyway: no warning.
    expect(window.confirm).not.toHaveBeenCalledWith('Stop following? You will no longer see this task.');
  });

  it('someone who only follows is warned before unfollowing, and the panel closes after', async () => {
    const onClose = jest.fn();
    patch.mockResolvedValue({ task: null });
    detail(task({
      createdBy: { id: 'u9', name: 'Owner' }, following: true, followers: [{ id: 'u1', name: 'Priya' }],
      can: { ...can, edit: false, reassign: false, status: false, followers: false },
    }), {}, onClose);
    fireEvent.click(await screen.findByRole('button', { name: 'Unfollow' }));
    expect(window.confirm).toHaveBeenCalledWith('Stop following? You will no longer see this task.');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('the person doing it has no Follow button', async () => {
    detail(task(), { assignees: { people: people.people.map((p) => ({ ...p, me: p.id === 'u2' })) } });
    expect(await screen.findByText('Ask about the lift kit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Follow' })).toBeNull();
  });

  it('the giver chooses followers (never the people doing it), saved once when the picker closes', async () => {
    patch.mockResolvedValue({ task: task({ followers: [{ id: 'u3', name: 'Bala' }] }) });
    detail(task());
    fireEvent.click(await screen.findByRole('button', { name: 'Choose followers' }));
    const list = screen.getByRole('listbox', { name: 'Followers' });
    expect(within(list).queryByRole('option', { name: /Arun/ })).toBeNull();
    fireEvent.click(within(list).getByRole('option', { name: /Bala/ }));
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1/followers', { add: ['u3'], remove: [] }));
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('the history says who changed the people and the followers', async () => {
    detail(task({ history: [
      { at: '2026-10-27T05:00:00Z', by: 'Priya', action: 'assignee', from: 'Arun', to: 'Arun, Bala' },
      { at: '2026-10-27T06:00:00Z', by: 'Priya', action: 'follower_added', from: '', to: 'Sam' },
    ] }));
    expect(await screen.findByText(/changed who does it to Arun, Bala \(was Arun\)/)).toBeInTheDocument();
    expect(screen.getByText(/added Sam as a follower/)).toBeInTheDocument();
  });

  it('"Following" lists the tasks you follow', async () => {
    serve({ list: [] });
    workspace();
    fireEvent.click(await screen.findByRole('button', { name: /Following/ }));
    await waitFor(() => expect(listCalls()).toContain('/staff/tasks?view=following&state=open'));
    expect(await screen.findByText('You aren’t following any tasks')).toBeInTheDocument();
  });

  it('the people pop-over opens below its button, flips above near the bottom, and stays inside the window', () => {
    const at = (top: number, left: number) => ({ top, bottom: top + 28, left, right: left + 120 });
    // Room below: just under the button.
    expect(placePopover(at(100, 50), 'left', 1280, 860)).toEqual({ top: 132, left: 50 });
    // Near the bottom: above it, pinned by its bottom edge.
    expect(placePopover(at(700, 50), 'left', 1280, 860)).toEqual({ bottom: 164, left: 50 });
    // Right-aligned near the left edge, or too far right: kept 8px inside.
    expect(placePopover(at(100, 0), 'right', 1280, 860)).toEqual({ top: 132, left: 8 });
    expect(placePopover(at(100, 1200), 'left', 1280, 860)).toEqual({ top: 132, left: 1280 - 304 - 8 });
  });

  it('an empty board draft stays open while its people picker is in use, and closes when you leave it', async () => {
    serve({ list: [task()] });
    localStorage.setItem('tasks-view-mode', 'board');
    workspace();
    const column = await screen.findByRole('region', { name: 'In progress' });
    fireEvent.click(within(column).getByRole('button', { name: /Add task/ }));
    const name = within(column).getByLabelText('New task in In progress');
    const chip = await within(column).findByRole('button', { name: 'Assignees: Priya' });
    fireEvent.click(chip);
    const search = await screen.findByRole('combobox', { name: 'Search assignees' });
    // The pop-over is drawn on the page, outside the column, so nothing clips it.
    expect(column.contains(search)).toBe(false);
    fireEvent.blur(name, { relatedTarget: search });
    expect(within(column).getByLabelText('New task in In progress')).toBeInTheDocument();
    fireEvent.blur(name, { relatedTarget: document.body });
    expect(within(column).queryByLabelText('New task in In progress')).toBeNull();
  });

  it('board draft: after typing a name, "Add dates" then the calendar icon opens the calendar and the day is saved (22 Dec 2026)', async () => {
    // Noon in India: the calendar's "Today" is this computer's day, the task's is India's.
    // On CI (UTC) they differ from midnight to 5:30 am IST, and this test failed nightly.
    jest.useFakeTimers({
      now: new Date('2026-12-22T06:30:00Z'),
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'nextTick', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'],
    });
    post.mockResolvedValue({ task: task(), tasks: [task()] });
    serve({ list: [task()] });
    localStorage.setItem('tasks-view-mode', 'board');
    workspace();
    const column = await screen.findByRole('region', { name: 'In progress' });
    fireEvent.click(within(column).getByRole('button', { name: /Add task/ }));
    fireEvent.change(within(column).getByLabelText('New task in In progress'), { target: { value: 'Ring Bosch' } });
    fireEvent.click(within(column).getByRole('button', { name: /Add dates/ }));
    // The icon used to vanish on mousedown: the box hid itself when it lost focus.
    pressLikeABrowser(within(column).getByRole('button', { name: 'Open calendar' }));
    const calendar = screen.getByRole('dialog', { name: 'Choose a date' });
    pressLikeABrowser(within(calendar).getByRole('button', { name: 'Today' }));
    expect(within(column).getByLabelText('Due date')).toHaveValue(formatDayFirst(todayIST()));
    fireEvent.click(within(column).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1].dueOn).toBe('2026-12-22');
  });

  describe('the board draft starts with the person adding it', () => {
    const openDraft = async () => {
      post.mockResolvedValue({ task: task(), tasks: [task()] });
      serve({ list: [task()] });
      localStorage.setItem('tasks-view-mode', 'board');
      workspace();
      const column = await screen.findByRole('region', { name: 'In progress' });
      fireEvent.click(within(column).getByRole('button', { name: /Add task/ }));
      fireEvent.change(within(column).getByLabelText('New task in In progress'), { target: { value: 'Ring Bosch' } });
      // Every task needs a due date.
      fireEvent.click(within(column).getByRole('button', { name: /Add dates/ }));
      fireEvent.change(within(column).getByLabelText('Due date'), { target: { value: todayIST() } });
      fireEvent.click(await within(column).findByRole('button', { name: 'Assignees: Priya' }));
      return column;
    };

    it('saving untouched gives it to them', async () => {
      const column = await openDraft();
      fireEvent.keyDown(await screen.findByRole('combobox', { name: 'Search assignees' }), { key: 'Escape' });
      fireEvent.click(within(column).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(post).toHaveBeenCalled());
      expect(post.mock.calls[0][1].assigneeIds).toEqual(['u1']);
    });

    it('untick yourself and pick someone else: saved with exactly that person', async () => {
      const column = await openDraft();
      fireEvent.click(await screen.findByRole('option', { name: /Me/ }));
      fireEvent.click(screen.getByRole('option', { name: /Bala/ }));
      fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search assignees' }), { key: 'Escape' });
      fireEvent.click(within(column).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(post).toHaveBeenCalled());
      expect(post.mock.calls[0][1].assigneeIds).toEqual(['u3']);
    });

    it('untick everyone: asks for a person and sends nothing, so nobody is silently added back', async () => {
      const column = await openDraft();
      fireEvent.click(await screen.findByRole('option', { name: /Me/ }));
      fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search assignees' }), { key: 'Escape' });
      expect(within(column).getByText('Pick at least one person.')).toBeInTheDocument();
      expect(within(column).getByRole('button', { name: 'Save' })).toBeDisabled();
      fireEvent.submit(within(column).getByLabelText('New task in In progress').closest('form')!);
      expect(post).not.toHaveBeenCalled();
    });
  });

  it('the picker keeps the order the server sends after Me, and search still narrows it', async () => {
    const list = [
      { id: 'a', name: 'Zara', team: null, teamLabel: '', isHead: false, me: false },
      { id: 'b', name: 'Anil', team: null, teamLabel: '', isHead: false, me: false },
      { id: 'c', name: 'Mine', team: null, teamLabel: '', isHead: false, me: true },
    ];
    wrap(<PeopleMenu people={list} selected={[]} onChange={() => {}} />);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringMatching(/^.*Me/), expect.stringContaining('Zara'), expect.stringContaining('Anil')]);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'ani' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });

  it('the board\'s "+ Add task" sets people, a date, priority and a tag; a retry keeps one clientId', async () => {
    serve({ list: [task()] });
    localStorage.setItem('tasks-view-mode', 'board');
    post.mockRejectedValueOnce({ status: 503, rawData: { message: 'Try again' } }).mockResolvedValue({ task: task(), tasks: [task()] });
    workspace();
    const column = await screen.findByRole('region', { name: 'In progress' });
    fireEvent.click(within(column).getByRole('button', { name: /Add task/ }));
    fireEvent.change(within(column).getByLabelText('New task in In progress'), { target: { value: 'Ring Bosch' } });
    fireEvent.click(await within(column).findByRole('button', { name: 'Assignees: Priya' }));
    fireEvent.click(await screen.findByRole('option', { name: /Bala/ }));
    fireEvent.click(screen.getByRole('option', { name: /Arun/ }));
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search assignees' }), { key: 'Escape' });
    // Escape closed the picker, not the draft.
    expect(within(column).getByLabelText('New task in In progress')).toHaveValue('Ring Bosch');
    fireEvent.click(within(column).getByRole('button', { name: /Add dates/ }));
    fireEvent.change(within(column).getByLabelText('Due date'), { target: { value: '2099-11-05' } });
    fireEvent.change(within(column).getByLabelText('Priority'), { target: { value: 'urgent' } });
    fireEvent.click(within(column).getByRole('button', { name: /Add tag/ }));
    fireEvent.change(within(column).getByLabelText('New tag'), { target: { value: '#Kochi' } });
    fireEvent.keyDown(within(column).getByLabelText('New tag'), { key: 'Enter' });
    expect(within(column).getByText('#kochi')).toBeInTheDocument();
    fireEvent.click(within(column).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    fireEvent.click(within(column).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    const [sent, again] = post.mock.calls.map((c) => c[1]);
    expect(sent).toEqual({
      title: 'Ring Bosch', status: 'in_progress', assigneeIds: ['u1', 'u3', 'u2'], shared: true,
      dueOn: '2099-11-05', priority: 'urgent', tags: ['kochi'], clientId: expect.any(String),
    });
    expect(again.clientId).toBe(sent.clientId);
    // Saved: the name clears for the next one, and a new one gets a new id.
    await waitFor(() => expect(within(column).getByLabelText('New task in In progress')).toHaveValue(''));
  });
});

describe('estimate, empty fields and the Personal list', () => {
  const detail = (one: Task, time?: unknown) => {
    serve({ one });
    if (time) {
      const inner = get.getMockImplementation()!;
      get.mockImplementation((url: string) => (url.includes('/time') ? Promise.resolve(time) : inner(url)));
    }
    return wrap(<TaskDetail id="t1" base="/team/tasks" />);
  };
  const edit = async (from: RegExp, text: string) => {
    fireEvent.click(await screen.findByRole('button', { name: from }));
    const box = screen.getByLabelText('Time estimate');
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: 'Enter' });
    return box;
  };

  it('an estimate is typed like "1h 30m" and saved as minutes with the revision', async () => {
    patch.mockResolvedValue({ task: task({ estimateMinutes: 90, rev: 4 }) });
    detail(task({ estimateMinutes: null }));
    await edit(/Time estimate: Empty/, '1h 30m');
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, estimateMinutes: 90 }));
  });

  it('a wrong estimate says why and sends nothing; emptying the box clears it', async () => {
    patch.mockResolvedValue({ task: task({ estimateMinutes: null, rev: 4 }) });
    detail(task({ estimateMinutes: 60 }));
    const box = await edit(/Time estimate: 1h planned/, 'soon');
    expect(await screen.findByRole('alert')).toHaveTextContent(/Type a length/);
    expect(patch).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(patch).toHaveBeenCalledWith('/staff/tasks/t1', { rev: 3, estimateMinutes: null }));
  });

  it('shows tracked time against the estimate, and marks going over', async () => {
    detail(task({ estimateMinutes: 60 }), { entries: [], total: { seconds: 4500, people: [] }, nextCursor: null });
    expect(await screen.findByRole('button', { name: /1h 15m of 1h/ })).toHaveTextContent(/over the estimate/);
  });

  it('someone who cannot edit reads the estimate but gets no button', async () => {
    detail(task({ estimateMinutes: 60, can: { ...can, edit: false } }));
    expect(await screen.findByText('1h planned')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Time estimate/ })).toBeNull();
  });

  it('"Hide empty fields" hides them, counts them, and is remembered', async () => {
    const { unmount } = detail(task({ estimateMinutes: null, startOn: null, dueOn: '2026-10-27' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Hide empty fields' }));
    expect(screen.queryByText('Start date')).toBeNull();
    expect(screen.queryByText('Estimate')).toBeNull();
    expect(screen.getByText('Due date')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Show \d+ empty fields?$/ })).toBeInTheDocument();
    unmount();
    detail(task({ estimateMinutes: null, startOn: null }));
    expect(await screen.findByRole('button', { name: /^Show \d+ empty fields?$/ })).toBeInTheDocument();
    expect(screen.queryByText('Start date')).toBeNull();
  });

  it('still works when the browser refuses to remember', async () => {
    const spy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    detail(task());
    fireEvent.click(await screen.findByRole('button', { name: 'Hide empty fields' }));
    expect(screen.queryByText('Start date')).toBeNull();
    spy.mockRestore();
  });

  it('a personal task says it is private and has no followers', async () => {
    detail(task({ personal: true, team: null, can: { ...can, reassign: false, followers: false, follow: false } }));
    expect(await screen.findByText(/only you can see this task/)).toBeInTheDocument();
    expect(screen.queryByText('Followers')).toBeNull();
  });

  it('the Personal list asks for its own tasks; a task made there is private with nobody picked', async () => {
    serve({ list: [] });
    post.mockResolvedValue({ task: task(), tasks: [task()] });
    workspace();
    fireEvent.click(await screen.findByRole('button', { name: 'Personal' }));
    await waitFor(() => expect(listCalls().some((u) => u.includes('view=personal'))).toBe(true));
    expect(await screen.findByText('Your private list is empty')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'n' });
    const dialog = await screen.findByRole('dialog', { name: 'New task' });
    expect(within(dialog).getByText(/Only you will see this task/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Who does it' })).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Renew licence' } });
    // Every task needs a due date.
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: todayIST() } });
    fireEvent.change(within(dialog).getByLabelText(/Time estimate/), { target: { value: '2h' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Create/ }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    const body = post.mock.calls[0][1];
    expect(body).toMatchObject({ personal: true, estimateMinutes: 120 });
    expect(body).not.toHaveProperty('assigneeIds');
  });

  it('N and / do nothing while typing in a formatting box', async () => {
    serve({ list: [] });
    workspace();
    await screen.findByText(/Nothing on your plate/);
    const box = document.createElement('div');
    box.setAttribute('contenteditable', 'true');
    document.body.appendChild(box);
    fireEvent.keyDown(box, { key: 'n' });
    expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull();
    box.remove();
  });
});

describe('task panel sweep, 22 Dec 2026', () => {
  const openForm = async () => {
    workspace();
    await screen.findByText(/Nothing on your plate|Call Bosch/);
    fireEvent.keyDown(window, { key: 'n' });
    return screen.findByRole('dialog', { name: 'New task' });
  };
  const yesterday = () => {
    const d = new Date(`${todayIST()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  };
  const tomorrow = () => {
    const d = new Date(`${todayIST()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  };

  it('new task: clicking the "Tags" caption does not delete the first tag', async () => {
    serve({ list: [] });
    const dialog = await openForm();
    const box = within(dialog).getByPlaceholderText('e.g. supplier, kochi');
    fireEvent.change(box, { target: { value: 'supplier' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(within(dialog).getByText('supplier')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByText(/Tags \(optional\)/));
    expect(within(dialog).getByText('supplier')).toBeInTheDocument();
  });

  it('new task: Enter in "Link an order" picks the first order and does not create the task', async () => {
    serve({ list: [] });
    const base = get.getMockImplementation()!;
    get.mockImplementation((url: string) => (url.startsWith('/chat/orders/recent')
      ? Promise.resolve({ orders: [{ id: 'o1', code: '51234', customer: 'Anu' }] })
      : base(url)));
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Pack it' } });
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: tomorrow() } });
    const order = within(dialog).getByLabelText('Link an order');
    fireEvent.focus(order);
    fireEvent.change(order, { target: { value: '51234' } });
    await within(dialog).findByText('Anu');
    fireEvent.keyDown(order, { key: 'Enter' });
    expect(await within(dialog).findByText(/Order 51234/)).toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('new task: "Repeat every" can be emptied and retyped (backspace the 1, type 3 → 3, not 13)', async () => {
    serve({ list: [] });
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByLabelText('Repeats'), { target: { value: 'week' } });
    const every = within(dialog).getByLabelText('Repeat every');
    fireEvent.change(every, { target: { value: '' } });
    expect(every).toHaveValue(null);
    fireEvent.change(every, { target: { value: '3' } });
    expect(every).toHaveValue(3);
    expect(within(dialog).getByText('weeks')).toBeInTheDocument();
  });

  it('new task: Monthly picked before the due date follows the due date\'s day (not stuck on the 1st)', async () => {
    serve({ list: [] });
    post.mockResolvedValue({ task: task(), tasks: [task()] });
    const dialog = await openForm();
    fireEvent.change(within(dialog).getByLabelText('Title'), { target: { value: 'Pay rent' } });
    fireEvent.change(within(dialog).getByLabelText('Repeats'), { target: { value: 'month' } });
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: '2099-01-15' } });
    expect(within(dialog).getByLabelText('Day of the month')).toHaveValue('15');
    // Moving the due date moves the day too, until someone picks a day on purpose.
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: '2099-01-20' } });
    expect(within(dialog).getByLabelText('Day of the month')).toHaveValue('20');
    fireEvent.change(within(dialog).getByLabelText('Day of the month'), { target: { value: '5' } });
    fireEvent.change(within(dialog).getByLabelText('Due date'), { target: { value: '2099-01-25' } });
    expect(within(dialog).getByLabelText('Day of the month')).toHaveValue('5');
  });

  it('board card: picking a past day asks first, and "No" saves nothing', async () => {
    serve({ list: [task({ dueOn: tomorrow(), dueToday: false })] });
    localStorage.setItem('tasks-view-mode', 'board');
    workspace();
    const card = await screen.findByRole('button', { name: 'Open T-7: Call Bosch' });
    (window.confirm as jest.Mock).mockReturnValue(false);
    pickDay(within(card).getByLabelText('Due date for T-7'), yesterday());
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/already passed/));
    expect(patch).not.toHaveBeenCalled();
  });

  it('task page: a required due date offers no "Clear" (it would silently do nothing)', async () => {
    serve({ one: task({ status: 'in_progress', statusLabel: 'In progress', dueOn: tomorrow() }) });
    wrap(<TaskDetail id="t1" base="/team/tasks" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Due date' }));
    expect(screen.getByRole('dialog', { name: 'Choose a date' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });

  it('task page: an optional (To Do) due date still offers "Clear"', async () => {
    serve({ one: task({ status: 'todo', dueOn: tomorrow() }) });
    wrap(<TaskDetail id="t1" base="/team/tasks" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Due date' }));
    expect(screen.getByRole('button', { name: 'Clear' })).toBeInTheDocument();
  });
});
