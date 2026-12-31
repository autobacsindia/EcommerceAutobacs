'use client';

import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import type { Answer, Availability, Change, Clashes, CompanyEvent, CompanyFeed, EventWrite, FeedItem, HistoryPage, PickList, SharedCalendar } from './types';

const BASE = '/staff/company-calendar';
/** Tells the server this page knows personal events and the person's own repeat rules. */
const V = 'v=2';

/** The days on screen. Re-read every minute and on return to the tab: RV Team and colleagues write here too. */
export const useCompanyFeed = (from: string, to: string) => useQuery({
  queryKey: staffKeys.companyCalendar(from, to),
  queryFn: () => apiClient.get<CompanyFeed>(`${BASE}?from=${from}&to=${to}&${V}`),
  placeholderData: keepPreviousData,
  staleTime: 0,
  refetchInterval: 60_000,
  refetchOnWindowFocus: true,
});
export const useCompanyEvent = (id: string) => useQuery({
  queryKey: staffKeys.companyEvent(id),
  queryFn: () => apiClient.get<{ event: CompanyEvent }>(`${BASE}/events/${id}?${V}`).then((r) => r.event),
  staleTime: 0,
});
export const useCompanyHistory = (id: string, enabled: boolean) => useQuery({
  queryKey: staffKeys.companyEventHistory(id),
  queryFn: () => apiClient.get<{ changes: Change[]; next: number | null }>(`${BASE}/events/${id}/history`),
  enabled,
  staleTime: 0,
});
/** The whole calendar's history, for the people who run it. */
export const useCalendarHistory = () => useInfiniteQuery({
  queryKey: staffKeys.companyHistory(),
  queryFn: ({ pageParam }) => apiClient.get<HistoryPage>(`${BASE}/history${pageParam ? `?cursor=${encodeURIComponent(pageParam)}` : ''}`),
  initialPageParam: '',
  getNextPageParam: (last) => last.next ?? undefined,
  staleTime: 0,
});
/** For the year view. Holidays change a few times a year. */
export const useYearHolidays = (year: string) => useQuery({
  queryKey: staffKeys.companyHolidays(year),
  queryFn: () => apiClient.get<{ holidays: { day: string; name: string; optional: boolean }[] }>(`${BASE}/holidays?year=${year}`).then((r) => r.holidays),
  staleTime: 5 * 60_000,
});
export const useCompanySearch = (q: string) => useQuery({
  queryKey: staffKeys.companySearch(q),
  queryFn: () => apiClient.get<{ today: string; items: FeedItem[]; more: boolean }>(`${BASE}/search?q=${encodeURIComponent(q)}&${V}`),
  enabled: !!q,
  placeholderData: keepPreviousData,
  staleTime: 30_000,
});
export const usePickList = () => useQuery({
  queryKey: staffKeys.companyPeople(),
  queryFn: () => apiClient.get<PickList>(`${BASE}/people`),
  staleTime: 5 * 60_000,
});

/** `ask` null = nothing to check yet. A failed check shows nothing: it is only a note. */
export const useClashes = (ask: object | null) => useQuery({
  queryKey: staffKeys.companyClashes(JSON.stringify(ask)),
  queryFn: () => apiClient.post<Clashes>(`${BASE}/clashes`, ask),
  enabled: !!ask,
  retry: false,
  staleTime: 60_000,
});
export const useAvailability = (ask: object) => useQuery({
  queryKey: staffKeys.companyAvailability(JSON.stringify(ask)),
  queryFn: () => apiClient.post<Availability>(`${BASE}/availability`, ask),
  placeholderData: keepPreviousData,
  retry: false,
  staleTime: 60_000,
});
const CALENDARS = `${BASE}/calendars`;
type Saved = { success: boolean; calendar: SharedCalendar };
export const createSharedCalendar = (body: object) => apiClient.post<Saved>(CALENDARS, body);
export const updateSharedCalendar = (id: string, body: object) => apiClient.patch<Saved>(`${CALENDARS}/${id}`, body);
export const closeSharedCalendar = (id: string, rev: number) => apiClient.post<Saved>(`${CALENDARS}/${id}/close`, { rev });
export const reopenSharedCalendar = (id: string, rev: number) => apiClient.post<Saved>(`${CALENDARS}/${id}/reopen`, { rev });
export const replyToCompanyEvent = (id: string, body: { answer: Answer | ''; onDay?: string; note?: string }) => apiClient.post<{ success: boolean; event: CompanyEvent }>(`${BASE}/events/${id}/reply?${V}`, body);
export const setSalaryDate = (month: string, body: { date: string | null; was: string }) => apiClient.put<{ success: boolean }>(`${BASE}/salary/${month}`, body);

export const createCompanyEvent = (body: object) => apiClient.post<EventWrite>(`${BASE}/events`, body);
export const updateCompanyEvent = (id: string, body: object) => apiClient.patch<EventWrite>(`${BASE}/events/${id}`, body);
export const cancelCompanyEvent = (id: string, body: object) => apiClient.post<EventWrite>(`${BASE}/events/${id}/cancel`, body);
/** Put back a cancelled event or, with `onDay`, one cancelled date. */
export const restoreCompanyEvent = (id: string, body: { rev: number; onDay?: string }) => apiClient.post<EventWrite>(`${BASE}/events/${id}/restore`, body);

/** The 409 body: someone saved first, and this is the event as it now is. */
export const conflictOf = (e: unknown): CompanyEvent | null => {
  const body = (e as { rawData?: EventWrite })?.rawData;
  return body?.outcome === 'changed' && body.event ? body.event : null;
};
