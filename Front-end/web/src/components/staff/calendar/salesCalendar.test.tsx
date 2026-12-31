/**
 * The sales calendar page: what is drawn, making an event once, a clash with someone
 * else's save, and what each kind of item lets you do.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SalesCalendar from './SalesCalendar';
import { firstTime } from './EventForm';
import apiClient from '@/lib/api-client';
import { addDays, monthGrid } from '@/lib/monthGrid';
import type { CalendarItem, CalendarMonth } from './types';

let path = '/team/calendar';
let params = new URLSearchParams();
const replace = jest.fn();
const mockRouter = { replace }; // one object, as the real router is
const mockTold = jest.fn();
jest.mock('@/components/ui/ActionMessage', () => ({ ...jest.requireActual('@/components/ui/ActionMessage'), showActionMessage: (m: unknown) => mockTold(m) }));
beforeEach(() => mockTold.mockReset());
jest.mock('next/navigation', () => ({
  usePathname: () => path, useSearchParams: () => params, useRouter: () => mockRouter,
}));
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), delete: jest.fn() } }));
const api = apiClient as unknown as Record<'get' | 'post' | 'patch' | 'delete', jest.Mock>;

const TODAY = '2026-12-21';
const item = (over: Partial<CalendarItem> = {}): CalendarItem => ({
  key: 'event:a1', kind: 'event', id: 'a1', title: 'Weekly review', category: 'meeting', colour: null, day: TODAY, time: '16:00', endTime: null,
  done: false, late: false, wholeTeam: false, people: [{ id: 'u1', name: 'Anjali' }], ...over,
});
const detail = (over = {}) => ({
  ...item(), rev: 3, can: { edit: true, work: true }, description: '', detailsHidden: false, customer: null, outcome: null, reminderMin: 10,
  doneAt: null, doneByName: '', createdByName: 'Anjali', history: [], ...over,
});
const month = (items: CalendarItem[], over: Partial<CalendarMonth> = {}): CalendarMonth => ({
  from: '2026-11-30', to: '2027-01-03', today: TODAY, items, missing: [], capped: [],
  you: { id: 'u1', name: 'Anjali', role: 'member', canAssign: false }, people: [], ...over,
});
/** Answers by address: the month, then whatever single items a test names. */
const serve = (m: CalendarMonth, one: Record<string, unknown> = {}) => api.get.mockImplementation(async (url: string) => {
  const hit = Object.keys(one).find((k) => url.includes(k));
  return hit ? { success: true, event: one[hit] } : { success: true, ...m };
});
const show = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SalesCalendar /></QueryClientProvider>);
  await waitFor(() => expect(screen.getAllByRole('button', { name: 'Create' })[0]).toBeEnabled());
  return within(screen.getByTestId('month-grid'));
};
const HEAD = { you: { id: 'h1', name: 'Boss', role: 'head' as const, canAssign: true }, people: [{ id: 'h1', name: 'Boss' }, { id: 'u1', name: 'Anjali' }, { id: 'u2', name: 'Rahul' }] };

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-21T06:30:00Z'), doNotFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask', 'nextTick', 'setImmediate', 'performance'] });
  path = '/team/calendar'; params = new URLSearchParams(); localStorage.clear();
  Object.values(api).forEach((f) => f.mockReset()); replace.mockReset();
});
afterEach(() => jest.useRealTimers());

it('month grids start on Monday and never pass six weeks', () => {
  expect([monthGrid('2026-12-01')[0], monthGrid('2026-12-01').at(-1)]).toEqual(['2026-11-30', '2027-01-03']);
  expect(monthGrid('2027-02-01')).toHaveLength(28);
  expect(monthGrid('2026-08-01')).toHaveLength(42);
  expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
});

it('shows three a day then "+N more", which lists them all', async () => {
  serve(month([1, 2, 3, 4, 5].map((n) => item({ key: `event:${n}`, id: `${n}`, title: `Visit ${n}` }))));
  const grid = await show();
  expect(grid.getAllByRole('button', { name: /^Meeting, Visit/ })).toHaveLength(3);
  fireEvent.click(grid.getByRole('button', { name: '+2 more' }));
  const day = await screen.findByRole('dialog', { name: 'Monday 21 December 2026' });
  expect(within(day).getAllByRole('button', { name: /^Meeting, Visit/ })).toHaveLength(5);
});

it('moves by month and by the month picker, asking for just those weeks', async () => {
  serve(month([]));
  await show();
  expect(api.get).toHaveBeenLastCalledWith('/staff/calendar?from=2026-11-30&to=2027-01-03');
  fireEvent.click(screen.getByRole('button', { name: 'Next month' }));
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/staff/calendar?from=2026-12-28&to=2027-01-31'));
  fireEvent.click(screen.getByRole('button', { name: 'January 2027' }));
  fireEvent.click(screen.getByRole('button', { name: 'Next year' }));
  fireEvent.click(screen.getByRole('button', { name: 'March 2028' }));
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/staff/calendar?from=2028-02-28&to=2028-04-02'));
});

it('a new event starts at a time still to come', () => {
  const at = (iso: string) => firstTime(TODAY, new Date(iso));
  expect([at('2026-12-21T02:00:00Z'), at('2026-12-21T09:40:00Z'), at('2026-12-21T18:00:00Z'), firstTime('2026-12-22')]).toEqual(['10:00', '16:00', '23:00', '10:00']);
  // From January the office opens at 9.
  expect([firstTime('2027-01-04', new Date('2027-01-02T02:00:00Z'), '09:00'), firstTime('2027-01-02', new Date('2027-01-02T02:00:00Z'), '09:00')]).toEqual(['09:00', '09:00']);
});

it('ticks hide a type, and the choice is remembered', async () => {
  serve(month([item(), item({ key: 'due:1', kind: 'due', id: '1', category: 'due', title: 'Balance due: City Garage', time: null })]));
  const grid = await show();
  fireEvent.click(screen.getAllByRole('checkbox', { name: 'Pending dues' })[0]);
  expect(grid.queryByRole('button', { name: /City Garage/ })).toBeNull();
  expect(grid.getByRole('button', { name: /Weekly review/ })).toBeInTheDocument();
  expect(localStorage.getItem('sales-calendar-hidden')).toBe('["due"]');
});

it('arrow keys walk the days', async () => {
  serve(month([]));
  const grid = await show();
  const today = grid.getByRole('button', { name: /^Today, Monday 21/ });
  today.focus();
  fireEvent.keyDown(today, { key: 'ArrowDown' });
  expect(grid.getByRole('button', { name: /^Monday 28 December/ })).toHaveFocus();
});

describe('creating', () => {
  const openForm = async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Create' })[0]); return within(await screen.findByRole('dialog')); };

  it('needs a title; sends India day and time; a retry sends the same id', async () => {
    serve(month([]));
    await show();
    const form = await openForm();
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    expect(form.getByRole('alert')).toHaveTextContent('Add a title.');
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.change(form.getByLabelText('Title'), { target: { value: 'Visit Kochi' } });
    fireEvent.click(form.getByRole('radio', { name: 'Meeting' }));
    api.post.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ success: true, outcome: 'saved', event: detail({ title: 'Visit Kochi' }) });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    expect(await form.findByText(/Could not save/)).toBeInTheDocument();
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockTold).toHaveBeenCalledTimes(1)); // not for the try that failed
    expect(mockTold.mock.calls[0][0].title).toBe('“Visit Kochi” is on the calendar');
    const [a, b] = api.post.mock.calls.map((c) => c[1]);
    expect(a).toMatchObject({ title: 'Visit Kochi', category: 'meeting', day: TODAY, startTime: '13:00', reminderMin: 10 }); // it is 12 noon: not a time already gone
    expect(a).not.toHaveProperty('assigneeIds'); // a seller has no choice to send
    expect(b.clientId).toBe(a.clientId);
  });

  it('two quick taps on Save send one request', async () => {
    serve(month([]));
    await show();
    const form = await openForm();
    fireEvent.change(form.getByLabelText('Title'), { target: { value: 'Once' } });
    api.post.mockResolvedValue({ success: true, outcome: 'saved', event: detail() });
    const button = form.getByRole('button', { name: 'Save' });
    fireEvent.click(button); fireEvent.click(button);
    await waitFor(() => expect(mockTold).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledTimes(1);
  });

  it('the head can give it to several people or the whole team', async () => {
    serve(month([], HEAD));
    await show();
    const form = await openForm();
    fireEvent.change(form.getByLabelText('Title'), { target: { value: 'Fitting' } });
    fireEvent.click(form.getByRole('checkbox', { name: 'Me' }));
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    expect(form.getByRole('alert')).toHaveTextContent('Pick who it is for.');
    fireEvent.click(form.getByRole('checkbox', { name: 'Anjali' }));
    fireEvent.click(form.getByRole('checkbox', { name: 'Rahul' }));
    api.post.mockResolvedValue({ success: true, outcome: 'saved', event: detail() });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post.mock.calls[0][1]).toMatchObject({ wholeTeam: false, assigneeIds: ['u1', 'u2'] }));
  });

  it('asks before throwing away what was typed', async () => {
    serve(month([]));
    await show();
    const form = await openForm();
    fireEvent.change(form.getByLabelText('Title'), { target: { value: 'Half typed' } });
    const ask = jest.spyOn(window, 'confirm').mockReturnValue(false);
    fireEvent.click(form.getByRole('button', { name: 'Close' }));
    expect(ask).toHaveBeenCalled();
    expect(form.getByLabelText('Title')).toHaveValue('Half typed');
    ask.mockRestore();
  });
});

describe('opening', () => {
  it('someone else saved first: says so, keeps my text, and saves over only when asked', async () => {
    serve(month([item()]), { '/events/a1': detail() });
    const grid = await show();
    fireEvent.click(grid.getByRole('button', { name: /Weekly review/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'My title' } });
    api.patch.mockRejectedValueOnce(Object.assign(new Error('409'), { status: 409, rawData: { outcome: 'changed', message: 'x', event: detail({ title: 'Their title', rev: 4 }) } }))
      .mockResolvedValueOnce({ success: true, outcome: 'saved', event: detail({ title: 'My title', rev: 5 }) });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/It is now “Their title”/)).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveValue('My title');
    fireEvent.click(screen.getByRole('button', { name: 'Save mine' }));
    await waitFor(() => expect(api.patch.mock.calls.map((c) => c[1].rev)).toEqual([3, 4]));
  });

  it('given to me by someone else: I can finish or move it, not edit or delete', async () => {
    serve(month([item()]), { '/events/a1': detail({ can: { edit: false, work: true } }) });
    const grid = await show();
    fireEvent.click(grid.getByRole('button', { name: /Weekly review/ }));
    expect(await screen.findByRole('button', { name: 'Mark done' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Change date' }));
    expect(screen.queryByLabelText('Title')).toBeNull();
    expect(screen.getByLabelText('Remind')).toBeInTheDocument();
  });

  it('deleting asks first', async () => {
    serve(month([item()]), { '/events/a1': detail() });
    const grid = await show();
    fireEvent.click(grid.getByRole('button', { name: /Weekly review/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(api.delete).not.toHaveBeenCalled();
    api.delete.mockResolvedValue({ success: true, outcome: 'deleted' });
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/staff/calendar/events/a1?rev=3'));
    await waitFor(() => expect(mockTold).toHaveBeenCalledWith(expect.objectContaining({ title: '“Weekly review” deleted from the calendar' })));
  });

  it('a due is view only and links to the order', async () => {
    serve(month([item({ key: 'due:o1', kind: 'due', id: 'o1', category: 'due', title: 'Balance due: City Garage', time: null, order: { number: 'AB-1', amount: 18400 } })]));
    const grid = await show();
    fireEvent.click(grid.getByRole('button', { name: /City Garage/ }));
    const popup = within(await screen.findByRole('dialog'));
    expect(popup.getByText('₹18,400')).toBeInTheDocument();
    expect(popup.getByRole('link', { name: 'Open order' })).toHaveAttribute('href', '/team/sales/orders/o1');
    expect(popup.queryByRole('button', { name: /Edit|Delete|Mark/ })).toBeNull();
  });

  it('a lead follow-up is saved on the lead itself', async () => {
    const lead = { key: 'meta:m1', kind: 'meta', id: 'm1', title: 'Arun Das · Body kit', category: 'follow_up', day: TODAY, time: '10:30', late: true, customer: { name: 'Arun Das', phone: '9876543210' }, about: 'Body kit', from: 'Meta ad', holder: { id: 'u1', name: 'Anjali', mine: true }, lateReasonNeeded: false, history: [], can: { work: true } };
    serve(month([item({ key: 'meta:m1', kind: 'meta', id: 'm1', category: 'follow_up', title: 'Arun Das · Body kit', time: '10:30', late: true })]), { '/leads/meta/m1': lead });
    const grid = await show();
    fireEvent.click(grid.getByRole('button', { name: /Arun Das.*late/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'How did it go?' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Converted' }));
    api.post.mockResolvedValue({ success: true, outcome: 'saved', lead: {} });
    fireEvent.click(screen.getByRole('button', { name: 'Save follow-up' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/staff/meta-leads/m1/follow-ups', expect.objectContaining({ status: 'converted' })));
    await waitFor(() => expect(mockTold).toHaveBeenCalledWith(expect.objectContaining({ title: 'Follow-up saved for Arun Das' })));
  });

  it('a notification link opens its event and clears the address', async () => {
    params = new URLSearchParams({ event: 'a'.repeat(24) });
    serve(month([]), { [`/events/${'a'.repeat(24)}`]: detail({ customer: { name: 'Arun', phone: '' } }) });
    await show();
    expect(await screen.findByText('Arun')).toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith('/team/calendar', { scroll: false });
  });
});

it('says what could not load, and offers a retry when nothing did', async () => {
  serve(month([item()], { missing: ['meta'] }));
  await show();
  expect(screen.getByText(/Could not load Meta leads just now/)).toBeInTheDocument();
});
it('a failed load shows a message and Try again', async () => {
  api.get.mockRejectedValue(new Error('down'));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><SalesCalendar /></QueryClientProvider>);
  expect(await screen.findByText(/Could not load the calendar/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});
