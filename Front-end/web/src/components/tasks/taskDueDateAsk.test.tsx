/**
 * The Due date field in the task window, for someone doing a task they may not
 * edit (someone else gave it). The owner's report (2026-12-16): "the calendar
 * icon does nothing" — the date was plain text with no way forward. Now it is a
 * button that opens the "ask for a new date" form (lateDates.tsx), the only way
 * a doer may move a date; anyone else is told who can change it.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TaskDetail from './TaskDetail';
import { todayIST, type Task } from './types';
import { addDays } from './dueRules';
import { addressBar } from '@/test-utils/addressBarMock';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { success: jest.fn(), error: jest.fn(), dismiss: jest.fn() } }));
jest.mock('next/navigation', () => jest.requireActual('@/test-utils/addressBarMock').nextNavigation);
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

const DUE = addDays(todayIST(), 3);
const can = { edit: false, status: true, reassign: false, archive: false, restore: false, comment: true, checklist: false, files: true, follow: true, followers: false };
const task = (over: Partial<Task> = {}): Task => ({
  id: 't1', number: 7, code: 'T-7', title: 'Order Hilux bumpers', summary: '', description: '',
  status: 'todo', statusLabel: 'To do', priority: 'normal', priorityLabel: 'Normal',
  dueOn: DUE, startOn: null, tags: [], overdue: false, dueToday: false,
  assignees: [{ id: 'u2', name: 'Sam' }], followers: [], following: false, assignee: { id: 'u2', name: 'Sam' }, team: 'sales', teamLabel: 'GTM',
  createdBy: { id: 'u1', name: 'Priya' }, order: null, group: null, list: null, checklist: { done: 0, total: 0 }, bucket: 'open',
  completedAt: null, archivedAt: null, commentCount: 0, lastCommentAt: null,
  createdAt: '2026-12-16T04:00:00Z', updatedAt: '2026-12-16T04:00:00Z', rev: 3, can: { ...can, askNewDate: true, lists: true },
  history: [], ...over,
} as Task);

function serve(one: Task) {
  get.mockImplementation((url: string) => {
    if (url.startsWith('/staff/tasks/space')) return Promise.resolve({ space: { team: 'sales', teamLabel: 'GTM', canManage: false, folders: [], lists: [], other: 0, colours: [] } });
    if (url === '/staff/tasks/assignees') return Promise.resolve({ people: [] });
    if (url.includes('/comments')) return Promise.resolve({ comments: [], nextBefore: null });
    if (url.includes('/links')) return Promise.resolve({ waitingOn: [], blocking: [], related: [], hidden: 0, hiddenWaiting: 0, canAdd: false });
    if (url.startsWith('/staff/tasks/')) return Promise.resolve({ task: one });
    return Promise.resolve({});
  });
}
const detail = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TaskDetail id="t1" base="/team/tasks" onClose={() => {}} />
  </QueryClientProvider>,
);

beforeEach(() => { get.mockReset(); addressBar.reset('/team/tasks'); });

describe('the Due date of a task someone else gave you', () => {
  it('is a button that opens "Ask for more time" — the date never just sits there doing nothing', async () => {
    serve(task());
    detail();
    const ask = await screen.findByRole('button', { name: /Ask for a new date/ });
    expect(ask).toHaveAttribute('title', 'Only Priya can change this date');
    expect(screen.queryByText('Why do you need more time?')).not.toBeInTheDocument();
    fireEvent.click(ask);
    expect(await screen.findByText('Why do you need more time?')).toBeInTheDocument();
  });

  it('not accepted yet: opens "Can’t make this date"', async () => {
    serve(task({ can: { ...can, askNewDate: true, accept: true, lists: true } }));
    detail();
    fireEvent.click(await screen.findByRole('button', { name: /Ask for a new date/ }));
    expect(await screen.findByText('Why can’t you make this date?')).toBeInTheDocument();
  });

  it('someone who may not ask (a follower, or a date already asked for) is told who can change it, with no dead button', async () => {
    serve(task({ can: { ...can, askNewDate: false, lists: true } }));
    detail();
    await screen.findByRole('heading', { name: 'Order Hilux bumpers' });
    expect(screen.queryByRole('button', { name: /Ask for a new date/ })).not.toBeInTheDocument();
    expect(document.querySelector('[title="Only Priya can change this date"]')).not.toBeNull();
  });

  it('whoever may edit it still gets the date box itself', async () => {
    serve(task({ can: { ...can, edit: true, askNewDate: false, lists: true } }));
    detail();
    await screen.findByRole('heading', { name: 'Order Hilux bumpers' });
    expect(screen.queryByRole('button', { name: /Ask for a new date/ })).not.toBeInTheDocument();
  });
});
