/** The company calendar page: the three views, filters, adding once, single dates, a clash, and the header button. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import CompanyCalendar from './CompanyCalendar';
import CompanyCalendarLink from './CompanyCalendarLink';
import { valueText } from './CompanyEventPopup';
import { placeDay, slotAt } from './timeLayout';
import { fitRow, layoutRow } from './weekLayout';
import { placeBeside } from '@/components/staff/calendar/Anchored';
import { groupByDay, whenText, type CompanyEvent, type CompanyFeed, type CompanyOccurrence, type FeedItem, type HrItem } from './types';

let params = new URLSearchParams();
const mockRouter = { replace: jest.fn() };
jest.mock('next/navigation', () => ({ usePathname: () => '/team/company-calendar', useSearchParams: () => params, useRouter: () => mockRouter }));
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), put: jest.fn(), delete: jest.fn() } }));
let mockOn = false;
jest.mock('@/lib/features/useFeature', () => ({ useFeature: () => mockOn }));
const api = apiClient as unknown as Record<'get' | 'post' | 'patch' | 'put' | 'delete', jest.Mock>;

const TODAY = '2026-12-28'; // a Monday
const ID = 'a'.repeat(24);
const occ = (over: Partial<CompanyOccurrence> = {}): CompanyOccurrence => ({
  key: `company:${ID}:${TODAY}`, kind: 'company', id: ID, title: 'Monthly review', category: 'meeting', repeat: '', rev: 0, mine: false,
  audience: { mode: 'all', teams: [], label: 'Everyone' }, can: { edit: true }, onDay: TODAY, day: TODAY, endDay: TODAY, time: '11:00', endTime: '12:00', moved: false, ...over,
});
const full = (over: Partial<CompanyEvent> = {}): CompanyEvent => ({
  kind: 'company', id: ID, title: 'Monthly review', category: 'meeting', kindLabel: 'Meeting', description: 'Bring numbers', repeat: '', repeatUntil: null, day: TODAY, endDay: TODAY, time: '11:00', endTime: '12:00',
  exceptions: [], audience: { mode: 'all', teams: [], label: 'Everyone', people: [] }, reminderMin: 30, rev: 0, can: { edit: true }, cancelled: false, cancelNote: '', createdByName: 'Owner', updatedByName: '', updatedAt: '', ...over,
});
const ADMIN: CompanyFeed['you'] = { id: 'u1', name: 'Owner', team: '', role: 'admin', canAdd: ['meeting', 'event', 'deadline', 'announcement', 'hr_event'], sales: true };
const JOE: CompanyFeed['you'] = { id: 'u2', name: 'Joe', team: 'accounts', role: 'employee', canAdd: [], sales: false };
const JOE_ADDS: CompanyFeed['you'] = { ...JOE, canAdd: ['personal'] };
const HEAD: CompanyFeed['you'] = { id: 'u3', name: 'Boss', team: 'accounts', role: 'head', canAdd: ['meeting', 'event', 'deadline'], sales: false };
const PEOPLE = { success: true, teams: [{ key: 'accounts', label: 'Accounts' }], people: [{ id: 'u3', name: 'Boss', team: 'accounts' }, { id: 'u2', name: 'Joe', team: 'accounts' }] };

const serve = (items: FeedItem[], you = ADMIN, one: CompanyEvent = full(), over: Partial<CompanyFeed> = {}) => api.get.mockImplementation(async (url: string) => {
  if (url.endsWith('/people')) return PEOPLE;
  if (url.endsWith('/history')) return { success: true, next: null, changes: [{ rev: 1, at: '2026-12-26T05:00:00Z', who: 'Owner', note: '', action: 'edited', changes: [{ field: 'startTime', from: '11:00', to: '14:00' }] }] };
  if (url.includes('/events/')) return { success: true, event: one };
  return { success: true, from: '', to: '', today: TODAY, items, missing: [], capped: [], you, ...over };
});
/** Writes answer `event`; the "this clashes with" check answers on its own. */
const answerPosts = (event: CompanyEvent, clash = { holidays: [] as { day: string; name: string }[], away: [] as string[] }) => api.post.mockImplementation(async (url: string) => (url.endsWith('/clashes') ? { success: true, ...clash } : { success: true, outcome: 'saved', event }));
const writes = () => api.post.mock.calls.filter(([url]) => !url.endsWith('/clashes'));
const show = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CompanyCalendar /></QueryClientProvider>);
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
};
const view = (name: string) => fireEvent.change(screen.getByRole('combobox', { name: 'View' }), { target: { value: name } });
const grid = () => within(screen.getByTestId('month-grid'));

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-28T06:30:00Z'), doNotFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask', 'nextTick', 'setImmediate', 'performance'] });
  params = new URLSearchParams(); localStorage.clear(); mockOn = false;
  Object.values(api).forEach((f) => f.mockReset()); mockRouter.replace.mockReset();
});
afterEach(() => jest.useRealTimers());

it('month, week and day ask for just those days, and the view is remembered', async () => {
  serve([occ()]);
  await show();
  expect(api.get).toHaveBeenCalledWith('/staff/company-calendar?from=2026-11-30&to=2027-01-03&v=2');
  view('week');
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/staff/company-calendar?from=2026-12-28&to=2027-01-03&v=2'));
  fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/staff/company-calendar?from=2027-01-04&to=2027-01-10&v=2'));
  view('day');
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/staff/company-calendar?from=2027-01-04&to=2027-01-04&v=2'));
  expect(localStorage.getItem('company-calendar-view')).toBe('day');
  view('days4');
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/staff/company-calendar?from=2027-01-04&to=2027-01-07&v=2'));
  view('schedule');
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/staff/company-calendar?from=2027-01-04&to=2027-01-31&v=2'));
});

it('an event over several days is one bar; ticks hide a type, Only shows one and then all again', async () => {
  serve([occ({ title: 'Stock count', category: 'event', time: null, endTime: null, endDay: '2026-12-30' }), occ({ key: 'k2', title: 'Talk' })]);
  await show();
  expect(grid().getAllByRole('button', { name: /^Event, Stock count/ })).toHaveLength(1);
  fireEvent.click(screen.getAllByRole('checkbox', { name: 'Company events' })[0]);
  expect(grid().queryByRole('button', { name: /Stock count/ })).toBeNull();
  expect(grid().getByRole('button', { name: /^Meeting, Talk/ })).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem('company-calendar-hidden')!)).toEqual(['event']);
  fireEvent.click(screen.getAllByRole('button', { name: 'Only company events' })[0]);
  expect(grid().getByRole('button', { name: /Stock count/ })).toBeInTheDocument();
  expect(grid().queryByRole('button', { name: /Talk/ })).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: 'Only company events' })[0]);
  expect(grid().getByRole('button', { name: /Talk/ })).toBeInTheDocument();
});

it('a click on an empty day: a personal event by default, or on to the full form with what was typed', async () => {
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  serve([], { ...ADMIN, canAdd: [...ADMIN.canAdd, 'personal'] });
  answerPosts(full({ category: 'personal' }));
  await show();
  const day = document.querySelector('[data-day="2026-12-30"]')!;
  fireEvent.click(day);
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Bank' } });
  expect(screen.getByText('Only you see it.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'Meeting' }));
  expect(screen.getByText(/Everyone in the company sees it/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'More options' }));
  expect(screen.getByLabelText('Title')).toHaveValue('Bank');
  expect(screen.getByRole('checkbox', { name: 'All day' })).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(confirm).toHaveBeenCalledTimes(1);
  confirm.mockRestore();
  // A past day adds nothing.
  fireEvent.click(document.querySelector('[data-day="2026-12-01"]')!);
  expect(screen.queryByRole('dialog', { name: 'New on the calendar' })).toBeNull();
});

it('quick add saves once, for that day', async () => {
  serve([], JOE_ADDS);
  answerPosts(full({ category: 'personal' }));
  await show();
  fireEvent.click(document.querySelector('[data-day="2026-12-30"]')!);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Add a title.');
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Bank' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(writes()).toHaveLength(1));
  expect(writes()[0][1]).toEqual({ clientId: expect.any(String), kind: 'personal', title: 'Bank', day: '2026-12-30', endDay: '2026-12-30', startTime: '', endTime: '', repeat: '', repeatUntil: '', reminders: [30] });
});

it('the year marks holidays; a day opens that day', async () => {
  serve([]);
  const feedOf = api.get.getMockImplementation()!;
  api.get.mockImplementation(async (url: string) => (url.includes('/holidays?year=2026') ? { holidays: [{ day: '2026-08-15', name: 'Independence Day', optional: false }] } : feedOf(url)));
  await show();
  view('year');
  fireEvent.click(await within(screen.getByTestId('year')).findByRole('button', { name: 'Saturday 15 August 2026, Independence Day' }));
  await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/staff/company-calendar?from=2026-08-15&to=2026-08-15&v=2'));
});

it('the schedule lists only days with something, and today', async () => {
  serve([occ({ day: '2026-12-31', endDay: '2026-12-31', onDay: '2026-12-31' })]);
  await show();
  view('schedule');
  const list = within(await screen.findByTestId('schedule'));
  expect(list.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Monday 28 December 2026', 'Thursday 31 December 2026']);
  expect(list.getByText('Nothing today.')).toBeInTheDocument();
});

it('one row of days: bars keep one line across it, and what does not fit is counted', () => {
  const week = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'];
  const bar = occ({ key: 'bar', title: 'Bar', time: null, endTime: null, day: '2026-12-20', endDay: '2026-12-30' });
  const row = layoutRow([occ({ key: 'a', title: 'A' }), occ({ key: 'b', title: 'B', time: '09:00' }), bar, occ({ key: 'c', title: 'C', day: '2026-12-31', endDay: '2026-12-31' })], week);
  expect(row.segments.map((s) => [s.item.key, s.col, s.span, s.lane, s.before, s.after])).toEqual([['bar', 0, 3, 0, true, false], ['b', 0, 1, 1, false, false], ['a', 0, 1, 2, false, false], ['c', 3, 1, 0, false, false]]);
  expect(fitRow(row, 3, 4).more).toEqual([0, 0, 0, 0]);
  const tight = fitRow(row, 2, 4);
  expect(tight.shown.map((s) => s.item.key)).toEqual(['bar', 'c']);
  expect(tight.more).toEqual([2, 0, 0, 0]);
});

it('a window opens beside what was clicked and stays on the screen', () => {
  const screenSize = { width: 1000, height: 700 };
  const box = { width: 400, height: 300 };
  expect(placeBeside({ left: 100, right: 200, top: 50 }, box, screenSize)).toEqual({ left: 208, top: 50 });
  expect(placeBeside({ left: 800, right: 900, top: 600 }, box, screenSize)).toEqual({ left: 392, top: 392 });
  expect(placeBeside({ left: 10, right: 990, top: 50 }, box, screenSize).left).toBe(300);
});

it('an employee can look but not add or change, and sees no sales filter', async () => {
  serve([occ({ can: { edit: false } })], JOE, full({ can: { edit: false } }));
  await show();
  expect(screen.queryByRole('button', { name: 'Create' })).toBeNull();
  expect(screen.queryByRole('checkbox', { name: 'Sales calendar' })).toBeNull();
  fireEvent.click(grid().getByRole('button', { name: /^Meeting, Monthly review/ }));
  expect(await screen.findByText('Bring numbers')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  expect(screen.queryByText('History of changes')).toBeNull();
});

it('a double tap on Save sends one event', async () => {
  serve([]);
  answerPosts(full());
  await show();
  fireEvent.click(screen.getAllByRole('button', { name: 'Create' })[0]);
  const box = within(await screen.findByRole('dialog', { name: 'New on the calendar' }));
  fireEvent.click(box.getByRole('button', { name: 'Save' }));
  expect(box.getByRole('alert')).toHaveTextContent('Add a title.');
  fireEvent.change(box.getByLabelText('Title'), { target: { value: 'All hands' } });
  fireEvent.click(box.getByRole('button', { name: 'Save' }));
  fireEvent.click(box.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText(/^“.*” saved for /)).toBeInTheDocument();
  expect(writes()).toHaveLength(1);
  expect(api.post).toHaveBeenCalledWith('/staff/company-calendar/events', expect.objectContaining({ kind: 'meeting', title: 'All hands', day: TODAY, endDay: TODAY, audience: { mode: 'all', teams: [], people: [] }, clientId: expect.any(String) }));
});

it('a head is offered their own team only', async () => {
  serve([], HEAD);
  await show();
  fireEvent.click(screen.getAllByRole('button', { name: 'Create' })[0]);
  const box = within(await screen.findByRole('dialog', { name: 'New on the calendar' }));
  expect(box.queryByRole('radio', { name: 'Everyone' })).toBeNull();
  expect(box.getByRole('radio', { name: 'My team' })).toHaveAttribute('aria-checked', 'true');
  expect(box.queryByRole('radio', { name: 'HR event' })).toBeNull();
  fireEvent.click(box.getByRole('radio', { name: 'Chosen people' }));
  expect(await box.findByRole('checkbox', { name: 'Joe' })).toBeInTheDocument();
});

it('one date of a repeating event: only what changed is sent, and the end follows the start', async () => {
  serve([occ({ repeat: 'weekly' })], ADMIN, full({ repeat: 'weekly', rev: 4 }));
  api.patch.mockResolvedValue({ success: true, outcome: 'saved', event: full({ repeat: 'weekly', rev: 5 }) });
  await show();
  fireEvent.click(grid().getByRole('button', { name: /^Meeting, Monthly review/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  fireEvent.click(screen.getByRole('button', { name: 'Only Mon 28 Dec' }));
  fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '09:30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith(`/staff/company-calendar/events/${ID}`, { rev: 4, onDay: TODAY, day: TODAY, startTime: '09:30', endTime: '10:30' }));
});

it('someone else saved first: nothing is lost, and saving again uses the new version', async () => {
  serve([occ()]);
  api.patch.mockRejectedValueOnce({ rawData: { outcome: 'changed', event: full({ title: 'Their title', rev: 7 }) } });
  api.patch.mockResolvedValueOnce({ success: true, outcome: 'saved', event: full({ rev: 8 }) });
  await show();
  fireEvent.click(grid().getByRole('button', { name: /^Meeting, Monthly review/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'My title' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText(/It is now “Their title”/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Save mine' }));
  await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ rev: 7, title: 'My title' })));
});

it('cancelling asks first and sends the reason', async () => {
  serve([occ()]);
  answerPosts(full({ cancelled: true, rev: 1 }));
  await show();
  fireEvent.click(grid().getByRole('button', { name: /^Meeting, Monthly review/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Cancel event' }));
  expect(writes()).toHaveLength(0);
  fireEvent.change(screen.getByLabelText(/^Reason/), { target: { value: 'Rain' } });
  fireEvent.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/staff/company-calendar/events/${ID}/cancel`, { rev: 0, note: 'Rain' }));
});

it('a notice opens a cancelled event and says so', async () => {
  params = new URLSearchParams(`event=${ID}`);
  serve([], JOE, full({ cancelled: true, cancelNote: 'Rain', updatedByName: 'Owner', can: { edit: false } }));
  await show();
  expect(await screen.findByText('This event was cancelled by Owner. Reason: Rain')).toBeInTheDocument();
  expect(mockRouter.replace).toHaveBeenCalledWith('/team/company-calendar', { scroll: false });
});

it('says what could not be loaded', async () => {
  serve([], ADMIN, full(), { missing: ['sales'] });
  await show();
  expect(screen.getByRole('alert')).toHaveTextContent('Could not load the sales calendar just now');
});

it('the header button: hidden from staff until switched on, always there for an admin', () => {
  const { rerender } = render(<CompanyCalendarLink href="/team/company-calendar" />);
  expect(screen.queryByRole('link')).toBeNull();
  rerender(<CompanyCalendarLink href="/admin/company-calendar" isAdmin />);
  expect(screen.getByRole('link', { name: 'Company calendar' })).toHaveAttribute('href', '/admin/company-calendar');
  mockOn = true;
  rerender(<CompanyCalendarLink href="/hr/calendar" />);
  expect(screen.getByRole('link', { name: 'Company calendar' })).toHaveAttribute('href', '/hr/calendar');
});

it('overlapping meetings sit side by side, the next one gets the full width; a click finds its half hour', () => {
  const t = (time: string, endTime: string | null = null) => ({ time, endTime });
  const placed = placeDay([t('10:00', '11:00'), t('10:30', '11:30'), t('12:00')]);
  expect(placed.map((p) => [p.lane, p.lanes])).toEqual([[0, 2], [1, 2], [0, 1]]);
  expect(placed[0]).toMatchObject({ top: 480, height: 48 });
  expect([slotAt(0), slotAt(487), slotAt(510), slotAt(5000)]).toEqual(['00:00', '10:00', '10:30', '23:30']);
});

it('dates and history values read in plain words', () => {
  expect(whenText({ day: TODAY, endDay: '2026-12-30', time: null, endTime: null })).toBe('Mon 28 Dec to Wed 30 Dec');
  expect(valueText('startTime', '')).toBe('all day');
  expect(valueText('reminderMin', 60)).toBe('1 hour before');
  expect(valueText('repeat', '')).toBe('Does not repeat');
  expect(groupByDay([occ()], ['2026-12-27', TODAY]).get('2026-12-27')).toEqual([]);
});

describe('HR records', () => {
  const hrItem = (over: Partial<HrItem> = {}): HrItem => ({ key: 'holiday:1', kind: 'hr', category: 'holiday', id: ID, title: 'Holi', day: TODAY, endDay: TODAY, time: null, endTime: null, half: false, mine: false, can: { edit: false }, ...over });
  const HR: CompanyFeed['you'] = { id: 'u9', name: 'Hema', team: 'hr', role: 'hr', canAdd: ['hr_event'], hr: true, sales: false };

  it('an employee reads a holiday and a teammate away, with nothing to change', async () => {
    serve([hrItem(), hrItem({ key: 'leave:2', category: 'leave', id: '', title: 'Joe: Away', person: 'Joe' })], JOE);
    await show();
    fireEvent.click(grid().getByRole('button', { name: 'Holiday, Holi' }));
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    fireEvent.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: 'Close' })[0]);
    fireEvent.click(grid().getByRole('button', { name: 'Away, Joe: Away' }));
    expect(within(screen.getByRole('dialog')).queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create' })).toBeNull();
  });

  it('HR adds a holiday from the calendar and is told who was already on leave', async () => {
    serve([], HR);
    api.get.mockImplementation(async (url: string) => (url.startsWith('/hr/sites') ? { items: [], nextCursor: null } : url.endsWith('/people') ? PEOPLE : { success: true, from: '', to: '', today: TODAY, items: [], missing: [], capped: [], you: HR }));
    api.post.mockImplementation(async (url: string) => (url === '/hr/holidays' ? { holiday: { id: 'h1', date: TODAY, year: 2026, name: 'Holi', sites: [], optional: false }, onLeave: [{ name: 'Joe', number: 'LV-1' }] } : { holidays: [], away: [] }));
    await show();
    fireEvent.click(screen.getAllByRole('button', { name: 'Create' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Holiday' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Holi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add holiday' }));
    expect(await screen.findByText(/Joe already had approved leave on this day/)).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/hr/holidays', { date: TODAY, name: 'Holi', kind: 'holiday', optional: false, sites: [] }, expect.anything());
  });

  it('HR adds a home day for the whole company, or picks people instead', async () => {
    serve([], HR);
    api.get.mockImplementation(async (url: string) => (/^\/hr\/(sites|employees)/.test(url) ? { items: [], nextCursor: null } : url.endsWith('/people') ? PEOPLE : { success: true, from: '', to: '', today: TODAY, items: [], missing: [], capped: [], you: HR }));
    api.post.mockImplementation(async (url: string) => (url === '/hr/holidays' ? { holiday: { id: 'h1', date: TODAY, year: 2026, name: 'First Onam', kind: 'work_from_home', sites: [], optional: false }, onLeave: [] } : { holidays: [], away: [] }));
    await show();
    fireEvent.click(screen.getAllByRole('button', { name: 'Create' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Work from home' }));
    fireEvent.click(screen.getByLabelText('Only some people'));
    expect(screen.getByLabelText('Reason')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Whole company'));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'First Onam' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add home day' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/hr/holidays', { date: TODAY, name: 'First Onam', kind: 'work_from_home', optional: false, sites: [] }, expect.anything()));
  });

  it('everyone reads the home day; only HR gets Change, which keeps it a home day', async () => {
    const item = hrItem({ category: 'home', title: 'First Onam', everyone: true });
    serve([item], JOE);
    await show();
    fireEvent.click(grid().getByRole('button', { name: /First Onam/ }));
    expect(screen.getByText(/A normal working day for everyone, from home/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
    cleanup();
    serve([{ ...item, can: { edit: true }, sites: [] }], HR);
    api.get.mockImplementation(async (url: string) => (url.startsWith('/hr/sites') ? { items: [], nextCursor: null } : { success: true, from: '', to: '', today: TODAY, items: [{ ...item, can: { edit: true }, sites: [] }], missing: [], capped: [], you: HR }));
    await show();
    fireEvent.click(grid().getByRole('button', { name: /First Onam/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    expect(await screen.findByLabelText('Everyone works from home')).toBeChecked();
  });

  it('HR changes one month\'s salary date, sending the date they saw', async () => {
    serve([hrItem({ key: 'salary:2026-12', category: 'salary', id: '2026-12', title: 'Salary date', can: { edit: true }, chosen: true, usual: '2026-12-07' })], HR);
    api.put.mockResolvedValue({ success: true });
    await show();
    fireEvent.click(grid().getByRole('button', { name: 'Salary date, Salary date' }));
    fireEvent.click(screen.getByRole('button', { name: 'Use the usual date' }));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/staff/company-calendar/salary/2026-12', { date: null, was: TODAY }));
  });

  it('the form warns about a holiday and people away, and still saves', async () => {
    serve([], ADMIN);
    answerPosts(full(), { holidays: [{ day: TODAY, name: 'Holi' }], away: ['Joe'] });
    await show();
    fireEvent.click(screen.getAllByRole('button', { name: 'Create' })[0]);
    expect(await screen.findByText('Away then: Joe.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Talk' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
  });

  it('the whole history: before and after in words, older pages on request, an event opens', async () => {
    serve([], ADMIN);
    const feedOf = api.get.getMockImplementation()!;
    const row = { key: 'x:1', kind: 'event', eventId: 'a'.repeat(24), title: 'Review', at: '2026-12-26T09:00:00Z', who: 'Owner', action: 'edited', note: '', changes: [{ field: 'startTime', from: '11:00', to: '14:00' }] };
    const salary = { key: 's', kind: 'salary', title: 'Salary date', month: '2027-01', at: '2026-12-25T09:00:00Z', who: 'Hema', action: 'edited', note: '', changes: [{ field: 'salaryDate', from: 'The usual date', to: '2027-01-06' }] };
    api.get.mockImplementation(async (url: string) => (url.endsWith('/history') ? { changes: [row], next: 'more+/' } : url.includes('/history?cursor=more%2B%2F') ? { changes: [salary], next: null } : feedOf(url)));
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(await screen.findByText('Start: 11 AM → 2 PM')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    expect(await screen.findByText(/Salary date: The usual date → Wednesday 6 January 2027/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Review' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(`/staff/company-calendar/events/${'a'.repeat(24)}?v=2`));
  });
  it('someone who only looks has no History button', async () => {
    serve([], { ...ADMIN, role: 'employee', canAdd: [] });
    await show();
    expect(screen.queryByRole('button', { name: 'History' })).toBeNull();
  });
});
