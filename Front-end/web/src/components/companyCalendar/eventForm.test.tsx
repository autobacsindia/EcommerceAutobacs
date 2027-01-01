/** The event form and window: repeats, scopes, personal events, reminders, undo. */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import CompanyCalendar from './CompanyCalendar';
import CompanyEventForm from './CompanyEventForm';
import QuickAdd from './QuickAdd';
import { WithLinks, valueText } from './CompanyEventPopup';
import { presetsFor, repeatBody, repeatForDay, repeatForm, repeatProblem, repeatText } from './recurrence';
import { addMinutes } from './timeLayout';
import type { CompanyEvent, CompanyFeed, CompanyOccurrence, FeedItem, Rule } from './types';

jest.mock('next/navigation', () => ({ usePathname: () => '/team/company-calendar', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: jest.fn() }) }));
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() } }));
const api = apiClient as unknown as Record<'get' | 'post' | 'patch', jest.Mock>;

const TODAY = '2026-12-28'; // a Monday, and the fourth and last one of its month
const ID = 'a'.repeat(24);
const PATH = `/staff/company-calendar/events/${ID}`;
const audience = { mode: 'all' as const, teams: [], label: 'Everyone' };
const rule = (over: Partial<Rule> = {}): Rule => ({ freq: 'week', every: 1, weekdays: [1], by: 'date', count: null, ...over });
const occ = (over: Partial<CompanyOccurrence> = {}): CompanyOccurrence => ({
  key: 'k', kind: 'company', id: ID, title: 'Stand-up', category: 'meeting', repeat: 'weekly', rev: 3, mine: false, audience, can: { edit: true },
  onDay: TODAY, day: TODAY, endDay: TODAY, time: '11:00', endTime: '12:00', moved: false, ...over,
});
const full = (over: Partial<CompanyEvent> = {}): CompanyEvent => ({
  kind: 'company', id: ID, title: 'Stand-up', category: 'meeting', kindLabel: 'Meeting', description: '', repeat: 'weekly', repeatUntil: null, day: '2026-12-07', endDay: '2026-12-07', time: '11:00', endTime: '12:00',
  exceptions: [], audience: { ...audience, people: [] }, reminderMin: 30, reminders: [30], rev: 3, can: { edit: true }, cancelled: false, cancelNote: '', createdByName: 'Owner', updatedByName: '', updatedAt: '', ...over,
});
const ADMIN: CompanyFeed['you'] = { id: 'u1', name: 'Owner', team: '', role: 'admin', canAdd: ['meeting', 'event', 'personal'], sales: true };
const JOE: CompanyFeed['you'] = { id: 'u2', name: 'Joe', team: 'accounts', role: 'employee', canAdd: ['personal'], sales: false };

async function show(items: FeedItem[], you = ADMIN, one = full()) {
  api.get.mockImplementation(async (url: string) => (url.endsWith('/people') ? { teams: [], people: [] } : url.includes('/events/') ? { event: one } : { today: TODAY, items, missing: [], capped: [], you }));
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CompanyCalendar /></QueryClientProvider>);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
}
const openEvent = async () => { fireEvent.click(within(screen.getByTestId('month-grid')).getAllByRole('button', { name: /Stand-up/ })[0]); await screen.findByRole('button', { name: 'Edit' }); };
const create = async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Create' })[0]); await screen.findByLabelText('Title'); };
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const saved = (event = full()) => ({ success: true, outcome: 'saved', event });

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-28T06:30:00Z'), doNotFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask', 'nextTick', 'setImmediate', 'performance'] });
  localStorage.clear();
  Object.values(api).forEach((f) => f.mockReset());
  api.post.mockImplementation(async (url: string) => (url.endsWith('/clashes') ? { holidays: [], away: [] } : saved()));
  api.patch.mockResolvedValue(saved());
});
afterEach(() => jest.useRealTimers());

describe('repeat choices', () => {
  it('fit the start day', () => {
    const labels = (d: string) => presetsFor(d).map((p) => p.label);
    expect(labels(TODAY)).toEqual(expect.arrayContaining(['Every week on Monday', 'Every month on the 28th', 'Every month on the fourth Monday', 'Every month on the last Monday', 'Every year on 28 Dec', 'Custom…']));
    expect(labels('2026-12-02').some((l) => l.includes('last'))).toBe(false);
    expect(labels('2026-12-31').some((l) => l.includes('fifth'))).toBe(false);
  });
  it('come back as the same choice, whatever way they were stored', () => {
    for (const p of presetsFor(TODAY).filter((x) => x.key && x.key !== 'custom')) {
      const sent = repeatBody({ ...repeatForm(TODAY), key: p.key }, TODAY);
      expect(repeatForm(TODAY, { day: TODAY, repeat: sent.repeat, rule: sent.rule ?? null, repeatUntil: null }).key).toBe(p.key);
    }
    const own = rule({ every: 3, weekdays: [1, 5], count: 6 });
    const f = repeatForm(TODAY, { day: TODAY, repeat: 'custom', rule: own, repeatUntil: '2027-03-01' });
    expect(f).toMatchObject({ key: 'custom', ends: 'after', count: 6 });
    expect(repeatBody(f, TODAY)).toEqual({ repeat: 'custom', rule: own, repeatUntil: '' });
    // From a later date on, "6 times" is no longer a count.
    expect(repeatForm('2027-01-18', { day: TODAY, repeat: 'custom', rule: own, repeatUntil: '2027-03-01' })).toMatchObject({ ends: 'on', until: '2027-03-01' });
  });
  it('a number of times turns a short name into a rule; working days have none', () => {
    const f = { ...repeatForm(TODAY), ends: 'after' as const, count: 4 };
    expect(repeatBody({ ...f, key: 'weekly' }, TODAY)).toEqual({ repeat: 'custom', rule: rule({ count: 4 }), repeatUntil: '' });
    expect(repeatBody({ ...f, key: 'workdays' }, TODAY)).toEqual({ repeat: 'workdays', repeatUntil: '' });
  });
  it('move with the day, and say what is wrong', () => {
    const f = { ...repeatForm(TODAY), key: 'custom' as const, rule: rule({ weekdays: [1, 4] }) };
    expect(repeatForDay(f, TODAY, '2026-12-29').rule.weekdays).toEqual([2, 4]);
    expect(repeatForDay({ ...f, key: 'last' }, TODAY, '2026-12-02').key).toBe('monthly');
    expect(repeatProblem(f, '2026-12-29')).toMatch(/first day is a Tuesday/);
    expect(repeatProblem({ ...f, rule: rule({ every: NaN }) }, TODAY)).toMatch(/1 to 99/);
    expect(repeatProblem({ ...f, ends: 'on', until: '' }, TODAY)).toMatch(/last date/);
  });
  it('in words', () => {
    expect(repeatText(full({ repeat: 'custom', rule: rule({ every: 2, weekdays: [2, 5], count: 6 }) }))).toBe('Every 2 weeks on Tuesday and Friday, 6 times');
    expect(repeatText(full({ repeatUntil: '2027-01-25' }))).toBe('Every week on Monday, until Mon 25 Jan 2027');
    expect(valueText('rule', JSON.stringify(['month', 1, [], 'last', null]))).toBe('Every month, last such weekday');
  });
});

it('an employee adds a personal event: no audience is asked or sent', async () => {
  await show([], JOE);
  expect(screen.queryByRole('button', { name: 'History' })).toBeNull();
  await create();
  expect(screen.getByText(/Only you see it/)).toBeInTheDocument();
  expect(screen.queryByText('Who is it for?')).toBeNull();
  type('Title', 'Dentist');
  press('Save');
  await waitFor(() => expect(api.post).toHaveBeenCalled());
  expect(api.post.mock.calls).toHaveLength(1);
  const body = api.post.mock.calls[0][1];
  expect(body).toMatchObject({ kind: 'personal', title: 'Dentist', startTime: '13:00', endTime: '14:00', reminders: [30], repeat: '' });
  expect(body).not.toHaveProperty('audience');
});

it('a custom repeat, two reminders, a place and a colour are sent', async () => {
  await show([]);
  await create();
  type('Title', 'Review');
  type('Repeat', 'custom');
  type('Repeat every', '3');
  press('Friday');
  fireEvent.change(screen.getByRole('combobox', { name: 'Ends' }), { target: { value: 'after' } });
  type('Number of times', '8');
  press('Add a reminder');
  type(/^Place/, 'Room 2');
  fireEvent.click(screen.getByRole('radio', { name: 'Blue' }));
  press('Save');
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/staff/company-calendar/events', expect.objectContaining({
    repeat: 'custom', rule: rule({ every: 3, weekdays: [1, 5], count: 8 }), reminders: [30, 10], location: 'Room 2', colour: 'blue',
  })));
});

it('this and later dates: the form starts on that date and says so', async () => {
  await show([occ()]);
  await openEvent();
  press('Edit');
  press('This and later dates');
  expect(screen.getByText(/every later date. Earlier dates stay/)).toBeInTheDocument();
  type('Title', 'New name');
  press('Save');
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith(PATH, expect.objectContaining({ rev: 3, onDay: TODAY, following: true, day: TODAY, title: 'New name', repeat: 'weekly' })));
});

it('one date gets its own title, and all dates warns about the past', async () => {
  await show([occ()]);
  await openEvent();
  press('Edit');
  press('Only Mon 28 Dec');
  type('Title', 'Year end');
  press('Save');
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith(PATH, { rev: 3, onDay: TODAY, day: TODAY, startTime: '11:00', endTime: '12:00', title: 'Year end' }));
  await openEvent();
  press('Edit');
  press('All dates');
  expect(screen.getByText(/also the ones that have passed/)).toBeInTheDocument();
});

it('a cancelled date can be put back at once', async () => {
  await show([occ()]);
  await openEvent();
  api.post.mockImplementation(async (url: string) => saved(full(url.endsWith('/restore') ? { rev: 5 } : { rev: 4, exceptions: [{ day: TODAY, cancelled: true, toDay: null, time: null, endTime: null }] })));
  press('Cancel event');
  press('Cancel only Mon 28 Dec');
  expect(await screen.findByText('That date is cancelled.')).toBeInTheDocument();
  press('Undo');
  expect(await screen.findByText('Undone.')).toBeInTheDocument();
  expect(api.post).toHaveBeenLastCalledWith(`${PATH}/restore`, { rev: 4, onDay: TODAY });
});

it('no undo is offered when later moved dates were lost with the end', async () => {
  const moved = { day: '2027-01-04', cancelled: false, toDay: '2027-01-05', time: '11:00', endTime: '12:00' };
  await show([occ()], ADMIN, full({ exceptions: [moved] }));
  await openEvent();
  api.post.mockResolvedValue(saved(full({ rev: 4, repeatUntil: '2026-12-27', exceptions: [] })));
  press('Cancel event');
  press('Cancel this and later dates');
  expect(await screen.findByText('Cancelled.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
});

it('cancelling later dates: undo puts the old end back', async () => {
  await show([occ()]);
  await openEvent();
  api.post.mockResolvedValue(saved(full({ rev: 4, repeatUntil: '2026-12-27' })));
  press('Cancel event');
  press('Cancel this and later dates');
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(`${PATH}/cancel`, { rev: 3, note: '', onDay: TODAY, following: true }));
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith(PATH, { rev: 4, repeatUntil: '' }));
});

it('a duplicate is a new event with the same details', async () => {
  await show([occ({ repeat: '' })], ADMIN, full({ repeat: '', location: 'Room 1' }));
  await openEvent();
  press('Duplicate');
  expect(await screen.findByLabelText('Title')).toHaveValue('Stand-up');
  press('Save');
  await waitFor(() => expect(api.post).toHaveBeenCalledWith('/staff/company-calendar/events', expect.objectContaining({ title: 'Stand-up', location: 'Room 1', day: TODAY, clientId: expect.any(String) })));
});

it('only web links become links', () => {
  render(<p><WithLinks text={'Join https://meet.example.com/abc. Not javascript:alert(1)'} /></p>);
  expect(screen.getAllByRole('link')).toHaveLength(1);
  expect(screen.getByRole('link')).toHaveAttribute('href', 'https://meet.example.com/abc');
});

it('an end time stops at midnight', () => {
  expect(addMinutes('23:30', 60)).toBe('23:59');
  expect(addMinutes('09:15', 45)).toBe('10:00');
});

describe('office hours by date', () => {
  const HOURS = [{ from: '2000-01-01', start: '10:00', end: '18:00' }, { from: '2027-01-01', start: '09:00', end: '17:00' }];
  const formOn = async (day: string) => {
    api.get.mockImplementation(async (url: string) => (url.endsWith('/people') ? { teams: [], people: [] } : { officeHours: HOURS }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(staffKeys.officeHours(), HOURS);
    const { unmount } = render(<QueryClientProvider client={client}><CompanyEventForm you={ADMIN} calendars={[]} day={day} onSaved={jest.fn()} onDirty={jest.fn()} onCancel={jest.fn()} /></QueryClientProvider>);
    const start = (screen.getByLabelText('Start time') as HTMLInputElement).value;
    fireEvent.click(screen.getByLabelText('All day'));
    const said = screen.getByText(/An all-day event counts from/).textContent;
    unmount();
    return [start, said];
  };
  it('hours that arrive after the form move a time nobody has touched, and no other', async () => {
    for (const touched of [false, true]) {
      let answer: (v: unknown) => void = () => undefined;
      api.get.mockImplementation((url: string) => (url.endsWith('/people') ? Promise.resolve({ teams: [], people: [] }) : new Promise((done) => { answer = done; })));
      const { unmount } = render(<QueryClientProvider client={new QueryClient()}><CompanyEventForm you={ADMIN} calendars={[]} day="2027-01-04" onSaved={jest.fn()} onDirty={jest.fn()} onCancel={jest.fn()} /></QueryClientProvider>);
      expect(screen.getByLabelText('Start time')).toHaveValue('10:00');
      if (touched) type('Start time', '15:00');
      await act(async () => answer({ officeHours: HOURS }));
      await waitFor(() => expect([screen.getByLabelText('Start time'), screen.getByLabelText('End time (optional)')].map((x) => (x as HTMLInputElement).value)).toEqual(touched ? ['15:00', '16:00'] : ['09:00', '10:00']));
      unmount();
    }
  });
  it('a new event starts at 10 up to 31 December and at 9 from 1 January', async () => {
    expect(await formOn('2026-12-31')).toEqual(['10:00', 'An all-day event counts from 10 am.']);
    expect(await formOn('2027-01-01')).toEqual(['09:00', 'An all-day event counts from 9 am.']);
  });
});


describe('an employee invites colleagues', () => {
  const JOE_INVITES: CompanyFeed['you'] = { ...JOE, invite: ['meeting', 'event'] };
  const HEAD: CompanyFeed['you'] = { id: 'u3', name: 'Boss', team: 'accounts', role: 'head', canAdd: ['meeting', 'event', 'deadline', 'personal'], invite: ['meeting', 'event'], sales: false };
  const staff = [{ id: 'u2', name: 'Joe', team: 'accounts' }, { id: 'u3', name: 'Boss', team: 'accounts' }, { id: 'u5', name: 'Pia', team: 'procurement' }];
  const form = (you: CompanyFeed['you'], over = {}) => {
    api.get.mockImplementation(async (url: string) => (url.endsWith('/people') ? { teams: you.role === 'head' ? [{ key: 'accounts', label: 'Accounts' }] : [], people: staff } : {}));
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CompanyEventForm day="2026-12-30" you={you} onSaved={jest.fn()} onDirty={jest.fn()} onCancel={jest.fn()} {...over} /></QueryClientProvider>);
  };
  const sent = () => api.post.mock.calls.find(([url]) => url.endsWith('/events'))?.[1];
  const pick = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));

  it('starts private; a meeting is for people picked by name, themselves among them', async () => {
    form(JOE_INVITES);
    expect(screen.getByRole('radio', { name: 'Personal', checked: true })).toBeInTheDocument();
    expect(screen.getAllByRole('radio', { name: /Personal|Meeting|Event|Deadline|Announcement/ }).map((r) => r.textContent)).toEqual(['Personal', 'Meeting', 'Event']);
    pick('Meeting');
    expect(screen.queryByRole('radio', { name: /My team|Everyone/ })).toBeNull();
    expect(await screen.findByLabelText('Joe (me)')).toBeChecked();
    fireEvent.click(screen.getByLabelText('Pia'));
    type('Title', 'Invoice talk');
    press('Save');
    await waitFor(() => expect(sent()).toMatchObject({ kind: 'meeting', audience: { mode: 'people', teams: [], people: ['u2', 'u5'] } }));
  });
  it('a head picks anyone for a meeting, and only their own people for a deadline', async () => {
    form(HEAD);
    expect(screen.getByRole('radio', { name: 'My team', checked: true })).toBeInTheDocument();
    pick('Chosen people');
    fireEvent.click(await screen.findByLabelText('Pia'));
    fireEvent.click(screen.getByLabelText('Joe'));
    pick('Deadline');
    expect(screen.queryByLabelText('Pia')).toBeNull();
    type('Title', 'Papers');
    press('Save');
    await waitFor(() => expect(sent()).toMatchObject({ kind: 'deadline', audience: { mode: 'people', people: ['u2'] } }));
  });
  it('a copy of an event for everyone is for themselves until they pick people', async () => {
    form(JOE_INVITES, { copyOf: full({ repeat: '' }) });
    expect(await screen.findByLabelText('Joe (me)')).toBeChecked();
    press('Save');
    await waitFor(() => expect(sent()).toMatchObject({ kind: 'meeting', audience: { mode: 'people', people: ['u2'] } }));
  });
  it('the quick box goes on to the form to pick them, and keeps what was typed', async () => {
    const onMore = jest.fn();
    render(<QueryClientProvider client={new QueryClient()}><QuickAdd day="2026-12-30" time="15:00" you={JOE_INVITES} onSaved={jest.fn()} onMore={onMore} onDirty={jest.fn()} /></QueryClientProvider>);
    type('Title', 'Invoice talk');
    pick('Meeting');
    press('Pick people');
    expect(onMore).toHaveBeenCalledWith({ title: 'Invoice talk', kind: 'meeting', day: '2026-12-30', time: '15:00', endTime: '16:00' });
    expect(api.post).not.toHaveBeenCalled();
  });
});
