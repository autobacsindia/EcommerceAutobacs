/** Dragging events, what the server is asked, undo, search and the keyboard. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import CompanyCalendar from './CompanyCalendar';
import { byDays, canMove, moveBody, scopesFor, stretch, toEnd, toStart, undoBody } from './move';
import type { CompanyEvent, CompanyFeed, CompanyOccurrence, FeedItem, Rule } from './types';

const mockRouter = { replace: jest.fn() };
jest.mock('next/navigation', () => ({ usePathname: () => '/team/company-calendar', useSearchParams: () => new URLSearchParams(), useRouter: () => mockRouter }));
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn(), patch: jest.fn(), put: jest.fn(), delete: jest.fn() } }));
const api = apiClient as unknown as Record<'get' | 'post' | 'patch', jest.Mock>;

const TODAY = '2026-12-28'; // a Monday
const ID = 'a'.repeat(24);
const URL = `/staff/company-calendar/events/${ID}`;
const occ = (over: Partial<CompanyOccurrence> = {}): CompanyOccurrence => ({
  key: `company:${ID}:${TODAY}`, kind: 'company', id: ID, title: 'Review', category: 'meeting', repeat: '', rev: 4, mine: false,
  audience: { mode: 'all', teams: [], label: 'Everyone' }, can: { edit: true }, onDay: TODAY, day: TODAY, endDay: TODAY, time: '11:00', endTime: '12:00', moved: false, ...over,
});
const full = (over: Partial<CompanyEvent> = {}): CompanyEvent => ({
  kind: 'company', id: ID, title: 'Review', category: 'meeting', kindLabel: 'Meeting', description: '', repeat: '', rule: null, repeatUntil: null, day: TODAY, endDay: TODAY, time: '11:00', endTime: '12:00',
  exceptions: [], audience: { mode: 'all', teams: [], label: 'Everyone', people: [] }, reminderMin: 30, rev: 4, can: { edit: true }, cancelled: false, cancelNote: '', createdByName: 'Owner', updatedByName: '', updatedAt: '', ...over,
});
const YOU: CompanyFeed['you'] = { id: 'u1', name: 'Owner', team: '', role: 'admin', canAdd: ['meeting', 'personal'], sales: false };
const serve = (items: FeedItem[], one = full(), found: FeedItem[] = []) => api.get.mockImplementation(async (url: string) => (
  url.includes('/search?') ? { success: true, today: TODAY, items: found, more: false } : url.includes('/events/') ? { success: true, event: one }
    : { success: true, from: '', to: '', today: TODAY, items, missing: [], capped: [], you: YOU }));
const show = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><CompanyCalendar /></QueryClientProvider>);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
};
const chip = (name = /Review/) => within(screen.getByTestId('month-grid')).getByRole('button', { name });

/** Every day is 100 px wide; in the month a week is 100 px high, by the hour a day is as tall as it is drawn. */
const realRect = Element.prototype.getBoundingClientRect;
const mouse = (type: string, target: EventTarget, x: number, y: number, over: object = {}) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 });
  fireEvent(target as Element, Object.assign(e, { pointerType: 'mouse', ...over }));
};
const drag = (el: Element, from: [number, number], to: [number, number], over: object = {}) => { mouse('pointerdown', el, ...from, over); mouse('pointermove', window, ...to, over); mouse('pointerup', window, ...to, over); };

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-12-28T06:30:00Z'), doNotFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask', 'nextTick', 'setImmediate', 'performance'] });
  localStorage.clear();
  Object.values(api).forEach((f) => f.mockReset());
  Element.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
    const all = [...document.querySelectorAll<HTMLElement>('[data-day]')];
    const n = all.indexOf(this);
    if (n < 0) return new DOMRect(0, 0, 0, 0);
    return this.closest('[data-testid=time-grid]') ? new DOMRect(n * 100, 0, 100, 24 * 48) : new DOMRect((n % 7) * 100, Math.floor(n / 7) * 100, 100, 100);
  };
});
afterEach(() => { Element.prototype.getBoundingClientRect = realRect; jest.useRealTimers(); });

it('month: an event dragged two days on is saved for that day, and Undo puts it back', async () => {
  serve([occ()]);
  api.patch.mockImplementation(async (_u: string, body: { rev: number }) => ({ success: true, outcome: 'saved', event: full({ rev: body.rev + 1 }) }));
  await show();
  const el = chip();
  // December 2026 starts on 30 November: Monday the 28th is the fifth row.
  drag(el, [50, 450], [250, 450]);
  mouse('click', el, 250, 450);
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith(URL, { rev: 4, day: '2026-12-30', endDay: '2026-12-30', startTime: '11:00', endTime: '12:00' }));
  // The click that ends a drag does not open the event.
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(await screen.findByText('“Review” is now Wed 30 Dec, 11 AM.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith(URL, { rev: 5, day: TODAY, endDay: TODAY, startTime: '11:00', endTime: '12:00' }));
});

it('nothing is saved for a small shake, the same day, Escape, a finger, or something this person may not move', async () => {
  const leave: FeedItem = { key: 'l', kind: 'hr', category: 'leave', id: 'x', title: 'Joe: Away', day: TODAY, endDay: TODAY, time: null, endTime: null, half: false, mine: false, can: { edit: true } };
  serve([occ(), occ({ key: 'theirs', title: 'Theirs', can: { edit: false } }), leave]);
  await show();
  drag(chip(), [50, 450], [52, 451]);
  drag(chip(), [50, 450], [80, 470]);
  drag(chip(), [50, 450], [250, 450], { pointerType: 'touch' });
  drag(chip(/Theirs/), [50, 450], [250, 450]);
  drag(chip(/Joe/), [50, 450], [250, 450]);
  mouse('pointerdown', chip(), 50, 450);
  mouse('pointermove', window, 250, 450);
  fireEvent.keyDown(window, { key: 'Escape' });
  mouse('pointerup', window, 250, 450);
  expect(api.patch).not.toHaveBeenCalled();
  expect(canMove(leave)).toBe(false);
});

it('a repeating event asks which dates; someone else saving first is said, not hidden', async () => {
  serve([occ({ repeat: 'weekly' })], full({ repeat: 'weekly', rev: 6 }));
  api.patch.mockRejectedValue({ rawData: { outcome: 'changed', event: full({ rev: 7 }) } });
  await show();
  drag(chip(), [50, 450], [150, 450]);
  fireEvent.click(await screen.findByRole('button', { name: 'This and later dates' }));
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith(URL, { rev: 6, onDay: TODAY, following: true, day: '2026-12-29', startTime: '11:00', endTime: '12:00' }));
  expect(await screen.findByText(/Someone changed this event just now, so it was not moved/)).toBeInTheDocument();
});

it('by the hour: drag to another time, pull the end, draw a new one', async () => {
  localStorage.setItem('company-calendar-view', 'week');
  serve([occ()]);
  api.patch.mockResolvedValue({ success: true, outcome: 'saved', event: full({ rev: 5 }) });
  await show();
  const el = () => within(screen.getByTestId('time-grid')).getByRole('button', { name: /^Meeting, Review/ });
  // Held 10 minutes in, dropped on Tuesday two hours and a bit later: it snaps to the quarter hour.
  drag(el(), [50, 536], [150, 634]);
  await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith(URL, { rev: 4, day: '2026-12-29', endDay: '2026-12-29', startTime: '13:00', endTime: '14:00' }));
  await waitFor(() => expect(el().style.top).toBe('529px'));
  drag(el().querySelector('[data-resize]')!, [50, 576], [50, 624]);
  await waitFor(() => expect(api.patch).toHaveBeenLastCalledWith(URL, expect.objectContaining({ day: TODAY, startTime: '11:00', endTime: '13:00' })));
  drag(document.querySelector('[data-day="2026-12-30"]')!, [250, 720], [250, 830]);
  expect(await screen.findByText(/30 December 2026, 3 PM – 5:30 PM/)).toBeInTheDocument();
});

it('where it lands: quarter hours, never past midnight, never shorter than a quarter hour', () => {
  expect(toStart(occ(), TODAY, 1430)).toMatchObject({ time: '23:00', endTime: '23:59' });
  expect(toStart(occ({ endTime: null }), TODAY, -50)).toMatchObject({ time: '00:00', endTime: null });
  expect(toEnd(occ(), 0).endTime).toBe('11:15');
  expect(toEnd(occ({ time: '23:50', endTime: '23:59' }), 1500).endTime).toBe('23:59');
  expect(stretch(TODAY, 700, 610)).toMatchObject({ time: '10:00', endTime: '12:00' });
  expect(byDays(occ({ time: null, endDay: '2026-12-31' }), 2)).toMatchObject({ day: '2026-12-30', endDay: '2027-01-02' });
});

it('all dates: only the dragged weekday moves; a daily event cannot change its day; undo only when one step does it', () => {
  const rule: Rule = { freq: 'week', every: 1, weekdays: [1, 3, 5], by: 'date', count: null };
  const e = full({ repeat: 'custom', rule });
  const wed = occ({ repeat: 'custom', onDay: '2027-01-06', day: '2027-01-06', endDay: '2027-01-06' });
  expect(moveBody(e, wed, byDays(wed, 1), 'all')).toEqual({ repeat: 'custom', rule: { ...rule, weekdays: [1, 4, 5] }, startTime: '11:00', endTime: '12:00' });
  const mon = occ({ repeat: 'custom', onDay: '2027-01-04', day: '2027-01-04', endDay: '2027-01-04' });
  expect(moveBody(e, mon, byDays(mon, 1), 'all')).toEqual({ day: '2026-12-29', startTime: '11:00', endTime: '12:00' });
  expect(moveBody(e, mon, toStart(mon, mon.day, 900), 'all')).toEqual({ startTime: '15:00', endTime: '16:00' });
  expect(scopesFor(full({ repeat: 'workdays' }), mon, byDays(mon, 1))).toEqual(['one']);
  expect(scopesFor(full({ repeat: 'workdays' }), mon, toStart(mon, mon.day, 900))).toEqual(['one', 'following', 'all']);
  expect(undoBody(e, wed, 'one')).toEqual({ onDay: '2027-01-06', day: '2027-01-06', startTime: '11:00', endTime: '12:00' });
  expect(undoBody(e, wed, 'all')).toEqual({ day: TODAY, startTime: '11:00', endTime: '12:00', repeat: 'custom', rule });
  expect(undoBody(e, wed, 'following')).toBeNull();
});

it('S searches, a result opens; letters change the view but not while typing', async () => {
  serve([], full({ title: 'Stock count' }), [occ({ title: 'Stock count', day: '2027-01-06', endDay: '2027-01-06', onDay: '2027-01-06' }), occ({ key: 'old', title: 'Stock old', day: '2026-06-01', endDay: '2026-06-01' })]);
  await show();
  fireEvent.keyDown(document.body, { key: 's' });
  const box = await screen.findByRole('searchbox', { name: 'Search events' });
  fireEvent.keyDown(box, { key: 'w' });
  expect(screen.getByTestId('month-grid')).toBeInTheDocument();
  fireEvent.change(box, { target: { value: 'stock' } });
  const coming = within(await screen.findByRole('region', { name: 'Coming' }));
  expect(api.get).toHaveBeenCalledWith('/staff/company-calendar/search?q=stock&v=2');
  expect(within(screen.getByRole('region', { name: 'Past' })).getByText('Stock old')).toBeInTheDocument();
  fireEvent.click(coming.getByRole('button', { name: /^Wed 6 Jan 2027, Meeting, Stock count/ }));
  expect(await screen.findByRole('heading', { name: 'Stock count' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.keyDown(document.body, { key: 'w' });
  expect(screen.getByTestId('time-grid')).toBeInTheDocument();
  fireEvent.keyDown(document.body, { key: '?' });
  expect(screen.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument();
});
