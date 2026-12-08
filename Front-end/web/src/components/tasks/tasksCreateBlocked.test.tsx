/**
 * New task: Create is never greyed out without saying why (owner's report,
 * 2026-12-08: "I filled everything in and Create cannot be clicked").
 *
 * The form scrolls and its buttons do not, so the field at fault — a date too
 * far for the priority, a repeat with no date, a people list that did not load —
 * can be off screen. The reason is said beside the button:
 *   - title + the defaults → Create is on, nothing is said, and it sends
 *   - every rule that turns Create off names itself beside it
 *   - a people list that fails to load says so and can be tried again
 *   - someone missing from their own people list can still pick who does it
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TaskForm from './TaskForm';
import { addDays, DEFAULT_TASK_RULES } from './dueRules';
import { todayIST, type Assignee } from './types';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: jest.fn(), patch: jest.fn(), delete: jest.fn() },
}));
jest.mock('react-hot-toast', () => ({ __esModule: true, default: { success: jest.fn(), error: jest.fn(), dismiss: jest.fn() } }));

const TODAY = todayIST();
const person = (over: Partial<Assignee>): Assignee => ({ id: 'x', name: 'X', team: 'procurement', teamLabel: 'Procurement', isHead: false, me: false, ...over });
const ME = person({ id: 'u2', name: 'Arun', me: true });
const HEAD = person({ id: 'u1', name: 'Priya', isHead: true });
const ADMIN = person({ id: 'u0', name: 'Owner', team: null, teamLabel: 'Admin', me: true });

const serve = (people: Assignee[] | Error = [ME, HEAD]) => {
  get.mockImplementation((url: string) => {
    if (url === '/staff/tasks/rules') return Promise.resolve({ rules: DEFAULT_TASK_RULES });
    if (url === '/staff/tasks/assignees') return people instanceof Error ? Promise.reject(people) : Promise.resolve({ people });
    return Promise.resolve({});
  });
};
const open = (props: Partial<React.ComponentProps<typeof TaskForm>> = {}) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <TaskForm onDone={() => {}} onCancel={() => {}} {...props} />
  </QueryClientProvider>,
);
const createButton = () => screen.getByRole('button', { name: 'Create task' });
/** The line beside the Create button. */
const reason = () => within(createButton().parentElement as HTMLElement).queryByRole('status');
const typeTitle = () => fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Count the stock' } });

beforeEach(() => { get.mockReset(); post.mockReset(); });

describe('New task: Create says why it is off', () => {
  it.each([
    ['a member', [ME, HEAD]],
    ['a team head', [{ ...HEAD, me: true }, { ...ME, me: false }]],
    ['the admin', [ADMIN, HEAD]],
  ])('%s types a title → Create is on, nothing is said, and it sends', async (_who, people) => {
    serve(people as Assignee[]);
    post.mockResolvedValue({ task: { id: 't1' }, tasks: [{ id: 't1' }] });
    open();
    expect(reason()).toHaveTextContent('Add a title to continue.');
    typeTitle();
    await waitFor(() => expect(createButton()).toBeEnabled());
    expect(reason()).toBeNull();
    fireEvent.click(createButton());
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const me = (people as Assignee[]).find((p) => p.me)!;
    expect(post.mock.calls[0][1]).toMatchObject({ title: 'Count the stock', assigneeIds: [me.id] });
  });

  it('a date too far for the priority is named beside the button, and clears when fixed', async () => {
    serve();
    open();
    typeTitle();
    await waitFor(() => expect(createButton()).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'high' } });
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: addDays(TODAY, 5) } });
    expect(createButton()).toBeDisabled();
    expect(reason()).toHaveTextContent(/High tasks must be due today or tomorrow/);
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'normal' } });
    expect(createButton()).toBeEnabled();
    expect(reason()).toBeNull();
  });

  it('a repeating task with no due date says it needs one', async () => {
    serve();
    open();
    typeTitle();
    await waitFor(() => expect(createButton()).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Repeats'), { target: { value: 'month' } });
    expect(createButton()).toBeDisabled();
    expect(reason()).toHaveTextContent('A repeating task needs a due date.');
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: TODAY } });
    expect(createButton()).toBeEnabled();
  });

  it('a start date after the due date, and an unreadable time estimate, are named', async () => {
    serve();
    open();
    typeTitle();
    await waitFor(() => expect(createButton()).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Due date'), { target: { value: TODAY } });
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: addDays(TODAY, 2) } });
    expect(reason()).toHaveTextContent('The start date is after the due date.');
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '' } });
    fireEvent.change(screen.getByPlaceholderText(/45, 2h or 1h 30m/), { target: { value: '2 days' } });
    expect(createButton()).toBeDisabled();
    expect(reason()).toHaveTextContent(/Time estimate: Type a length like/);
  });

  it('a people list that does not load says so, and Try again recovers', async () => {
    serve(new Error('down'));
    open();
    typeTitle();
    await waitFor(() => expect(reason()).toHaveTextContent('Could not load the list of people.'));
    expect(createButton()).toBeDisabled();
    serve();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(createButton()).toBeEnabled());
  });

  it('someone missing from their own people list is told to pick, and can', async () => {
    serve([HEAD]);
    open();
    typeTitle();
    await waitFor(() => expect(reason()).toHaveTextContent('Pick who does it (Assignees) to continue.'));
    expect(screen.getByText('Add assignee')).toBeInTheDocument();
  });

  it('a personal task needs no people list', async () => {
    serve(new Error('down'));
    open({ personal: true });
    typeTitle();
    await waitFor(() => expect(createButton()).toBeEnabled());
    expect(reason()).toBeNull();
  });
});
