import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MonthView } from './MonthView';
import { monthLabel, shiftMonth, type MonthPage, type MonthTask } from './types';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a) } }));

const wrap = (ui: React.ReactElement) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const row = (over: Partial<MonthTask> = {}): MonthTask => ({
  id: 't1', code: 'T-1', title: 'Call Ravi', status: 'done', statusLabel: 'Complete', priority: 'high', bucket: 'done',
  dueOn: '2026-11-10', dueTime: null, completedAt: '2026-11-11T06:00:00Z', assignees: [{ id: 'u1', name: 'Arun' }],
  month: { late: true, completed: true, overdue: true, pending: false }, ...over,
} as MonthTask);
const page = (over: Partial<MonthPage> = {}): MonthPage => ({
  month: '2026-11', tasks: [row()], nextCursor: null, sort: 'due',
  counts: { all: 3, completed: 2, overdue: 1, pending: 1, finishedLate: 1 },
  places: { lists: [{ id: 'l1', name: 'Bosch orders', folder: { id: 'f1', name: 'Suppliers' } }], projects: [{ id: 'p1', name: 'Diwali' }], hasNone: true },
  ...over,
});
/** The query string of the latest request. */
const lastQuery = () => new URLSearchParams(String(get.mock.calls.at(-1)?.[0]).split('?')[1]);

beforeEach(() => { get.mockReset(); });
afterEach(() => { jest.useRealTimers(); });

describe('My month', () => {
  it('starts on this month and steps back and forward', async () => {
    get.mockResolvedValue(page());
    wrap(<MonthView onOpen={() => {}} />);
    const now = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
    expect(await screen.findByText('Call Ravi')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: monthLabel(now) })).toBeInTheDocument();
    expect(lastQuery().get('month')).toBe(now);
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    await waitFor(() => expect(lastQuery().get('month')).toBe(shiftMonth(now, -1)));
    expect(screen.getByRole('heading', { name: monthLabel(shiftMonth(now, -1)) })).toBeInTheDocument();
    // Back to the current month in one press.
    fireEvent.click(screen.getByRole('button', { name: 'This month' }));
    await waitFor(() => expect(lastQuery().get('month')).toBe(now));
    expect(screen.queryByRole('button', { name: 'This month' })).not.toBeInTheDocument();
  });

  it('shows the counts, and a count chip filters by its group', async () => {
    get.mockResolvedValue(page());
    wrap(<MonthView onOpen={() => {}} />);
    const counts = await screen.findByRole('group', { name: "This month's numbers" });
    expect(await within(counts).findByRole('button', { name: /2\s*Completed/ })).toBeInTheDocument();
    fireEvent.click(within(counts).getByRole('button', { name: /1\s*Overdue/ }));
    await waitFor(() => expect(lastQuery().get('group')).toBe('overdue'));
    // "Finished late" = completed and late.
    fireEvent.click(within(counts).getByRole('button', { name: /Finished late/ }));
    await waitFor(() => expect(lastQuery().get('timing')).toBe('late'));
    expect(lastQuery().get('group')).toBe('completed');
  });

  it('sends the filters and the sort, and offers the month\'s lists and projects', async () => {
    get.mockResolvedValue(page());
    wrap(<MonthView onOpen={() => {}} />);
    await screen.findByText('Call Ravi');
    fireEvent.change(screen.getByRole('combobox', { name: 'Priority' }), { target: { value: 'urgent' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'done' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Late or on time' }), { target: { value: 'onTime' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'List or project' }), { target: { value: 'project:p1' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Sort' }), { target: { value: 'completed' } });
    await waitFor(() => expect(lastQuery().get('sort')).toBe('completed'));
    expect(Object.fromEntries(lastQuery())).toMatchObject({ priority: 'urgent', status: 'done', timing: 'onTime', place: 'project:p1', who: 'me' });
    expect(screen.getByRole('option', { name: 'Suppliers › Bosch orders' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Folder: Suppliers' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Assigned by me' }));
    await waitFor(() => expect(lastQuery().get('who')).toBe('byMe'));
    expect(lastQuery().get('place')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(lastQuery().get('priority')).toBeNull());
  });

  it('marks a task finished late, and opens it', async () => {
    get.mockResolvedValue(page({ tasks: [row(), row({ id: 't2', code: 'T-2', title: 'Open job', status: 'todo', statusLabel: 'To do', bucket: 'open', completedAt: null, month: { late: false, completed: false, overdue: false, pending: true } })] }));
    const onOpen = jest.fn();
    wrap(<MonthView onOpen={onOpen} />);
    expect(await screen.findByText(/Done late/)).toBeInTheDocument();
    expect(within(screen.getByRole('list')).getByText('Pending')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /T-2/ }));
    expect(onOpen).toHaveBeenCalledWith('t2');
  });

  it('loads the next page by cursor', async () => {
    get.mockResolvedValueOnce(page({ nextCursor: 'abc' }));
    wrap(<MonthView onOpen={() => {}} />);
    get.mockResolvedValueOnce(page({ tasks: [row({ id: 't9', code: 'T-9', title: 'Later one' })], counts: undefined, places: undefined }));
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Later one')).toBeInTheDocument();
    expect(lastQuery().get('cursor')).toBe('abc');
  });

  it('says so when the month is empty, and offers a retry on an error', async () => {
    get.mockResolvedValueOnce(page({ tasks: [], counts: { all: 0, completed: 0, overdue: 0, pending: 0, finishedLate: 0 } }));
    const { unmount } = wrap(<MonthView onOpen={() => {}} />);
    expect(await screen.findByText(/^No tasks in /)).toBeInTheDocument();
    unmount();
    get.mockRejectedValueOnce(new Error('down'));
    wrap(<MonthView onOpen={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this month.');
    get.mockResolvedValueOnce(page());
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    expect(await screen.findByText('Call Ravi')).toBeInTheDocument();
  });
});
