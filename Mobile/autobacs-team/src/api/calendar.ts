/** The company calendar API (/staff/company-calendar), and the HR writes the calendar offers to HR. */
import type { Answer, Change, Clashes, CompanyEvent, EventWrite, Feed, Found, FreeTime, HistoryPage, PickList } from '../calendar/model';
import type { DoneBody, SalesEventDetail } from '../calendar/sales';
import { ApiError, type Http } from './http';
import type { HolidayKind } from './types';

const BASE = '/staff/company-calendar';
const SALES = '/staff/calendar';
const enc = encodeURIComponent;
/** Tells the server this app knows personal events and rules; without it, it hides them. */
const V = 'v=2';

/** kind work_from_home = a normal working day the whole company works from home. */
export type HolidayInput = { date: string; name: string; kind: HolidayKind; optional: boolean; sites: string[] };
export type HolidaySaved = { onLeave?: { name: string }[] };
export type HomeDaysInput = { batchId: string; employeeIds: string[]; from: string; to: string; reason: string };
export type HomeDaysResult = Record<'added' | 'waiting' | 'skipped', { id: string; name: string; why?: string }[]>;

export interface CalendarApi {
  feed(from: string, to: string): Promise<Feed>;
  event(id: string): Promise<CompanyEvent>;
  history(id: string): Promise<Change[]>;
  /** Every change this person may see, newest first. '' = the first page. */
  allHistory(cursor: string): Promise<HistoryPage>;
  people(): Promise<PickList>;
  clashes(ask: object): Promise<Clashes>;
  create(body: object): Promise<EventWrite>;
  update(id: string, body: object): Promise<EventWrite>;
  /** Am I coming? '' takes the answer back; without `onDay` it is for every date. */
  reply(id: string, body: { answer: Answer | ''; onDay?: string; note?: string }): Promise<CompanyEvent>;
  search(q: string): Promise<Found>;
  /** The first times that suit everyone the event is for. */
  freeTimes(ask: object): Promise<FreeTime[]>;
  cancel(id: string, body: { rev: number; onDay?: string; following?: boolean; note: string }): Promise<EventWrite>;
  /** `was` = the date on screen, so two people cannot overwrite each other. null = back to the usual date. */
  setSalaryDate(month: string, date: string | null, was: string): Promise<void>;
  addHoliday(input: HolidayInput): Promise<HolidaySaved>;
  changeHoliday(id: string, updatedAt: string, input: HolidayInput): Promise<HolidaySaved>;
  removeHoliday(id: string): Promise<void>;
  addHomeDays(input: HomeDaysInput): Promise<HomeDaysResult>;
  /** An event of the sales calendar (GTM, Marketing and admin). */
  salesEvent(id: string): Promise<SalesEventDetail>;
  /** `rev` = the version on screen; 409 with the event as it now is when someone saved first. */
  salesDone(id: string, body: DoneBody): Promise<SalesEventDetail | null>;
}

export function createCalendarApi(http: Http): CalendarApi {
  return {
    feed: (from, to) => http.get<Feed>(`${BASE}?from=${enc(from)}&to=${enc(to)}&${V}`),
    event: async (id) => (await http.get<{ event: CompanyEvent }>(`${BASE}/events/${enc(id)}?${V}`)).event,
    reply: async (id, body) => (await http.post<{ event: CompanyEvent }>(`${BASE}/events/${enc(id)}/reply?${V}`, body)).event,
    search: (q) => http.get<Found>(`${BASE}/search?q=${enc(q)}&${V}`),
    freeTimes: async (ask) => (await http.post<{ suggest: FreeTime[] }>(`${BASE}/availability`, ask)).suggest ?? [],
    history: async (id) => (await http.get<{ changes: Change[] }>(`${BASE}/events/${enc(id)}/history`)).changes ?? [],
    allHistory: (cursor) => http.get<HistoryPage>(`${BASE}/history${cursor ? `?cursor=${enc(cursor)}` : ''}`),
    people: () => http.get<PickList>(`${BASE}/people`),
    clashes: (ask) => http.post<Clashes>(`${BASE}/clashes`, ask),
    create: (body) => http.post<EventWrite>(`${BASE}/events`, body),
    update: (id, body) => http.patch<EventWrite>(`${BASE}/events/${enc(id)}`, body),
    cancel: (id, body) => http.post<EventWrite>(`${BASE}/events/${enc(id)}/cancel`, body),
    setSalaryDate: async (month, date, was) => { await http.put(`${BASE}/salary/${enc(month)}`, { date, was }); },
    addHoliday: (input) => http.post<HolidaySaved>('/hr/holidays', input),
    changeHoliday: (id, updatedAt, input) => http.patch<HolidaySaved>(`/hr/holidays/${enc(id)}`, { ...input, updatedAt }),
    removeHoliday: async (id) => { await http.del(`/hr/holidays/${enc(id)}`); },
    addHomeDays: (input) => http.post<HomeDaysResult>('/hr/on-duty/home-days', input),
    salesEvent: async (id) => (await http.get<{ event: SalesEventDetail }>(`${SALES}/events/${enc(id)}`)).event,
    salesDone: async (id, body) => (await http.post<{ event?: SalesEventDetail }>(`${SALES}/events/${enc(id)}/done`, body)).event ?? null,
  };
}

/** The 409 answer: someone saved first, and this is the event as it now is. */
const changedEvent = (err: unknown) => (err instanceof ApiError && err.extra.outcome === 'changed' ? err.extra.event ?? null : null);
export const conflictOf = (err: unknown) => changedEvent(err) as CompanyEvent | null;
export const salesConflictOf = (err: unknown) => changedEvent(err) as SalesEventDetail | null;
