'use client';

import { useCallback } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import type { CalendarMonth, EventDetail, EventWrite, LeadDetail, LeadPick } from './types';

const BASE = '/staff/calendar';

/** The days on screen. Re-read every minute and on return to the tab: colleagues and the phone app write here too. */
export const useCalendarMonth = (from: string, to: string) => useQuery({
  queryKey: staffKeys.calendarMonth(from, to),
  queryFn: () => apiClient.get<CalendarMonth>(`${BASE}?from=${from}&to=${to}`),
  placeholderData: keepPreviousData,
  staleTime: 0,
  refetchInterval: 60_000,
  refetchOnWindowFocus: true,
});

export const useEventDetail = (id: string) => useQuery({
  queryKey: staffKeys.calendarItem(`event:${id}`),
  queryFn: () => apiClient.get<{ event: EventDetail }>(`${BASE}/events/${id}`).then((r) => r.event),
  staleTime: 0,
});
export const useLeadDetail = (kind: string, id: string) => useQuery({
  queryKey: staffKeys.calendarItem(`${kind}:${id}`),
  queryFn: () => apiClient.get<{ event: LeadDetail }>(`${BASE}/leads/${kind}/${id}`).then((r) => r.event),
  staleTime: 0,
});
export const useLeadSearch = (q: string) => useQuery({
  queryKey: staffKeys.calendarLeadSearch(q),
  queryFn: () => apiClient.get<{ customers: LeadPick[] }>(`${BASE}/customers?q=${encodeURIComponent(q)}`).then((r) => r.customers),
  enabled: q.length >= 2,
  staleTime: 30_000,
});

export const createEvent = (body: object) => apiClient.post<EventWrite>(`${BASE}/events`, body);
export const updateEvent = (id: string, body: object) => apiClient.patch<EventWrite>(`${BASE}/events/${id}`, body);
export const setEventDone = (id: string, body: object) => apiClient.post<EventWrite>(`${BASE}/events/${id}/done`, body);
export const deleteEvent = (id: string, rev: number) => apiClient.delete<EventWrite>(`${BASE}/events/${id}?rev=${rev}`);

/** The 409 body: someone saved first, and this is the event as it now is. */
export const conflictOf = (e: unknown): EventDetail | null => {
  const body = (e as { rawData?: EventWrite })?.rawData;
  return body?.outcome === 'changed' && body.event?.kind === 'event' ? body.event : null;
};

/** After a change here: the calendar, and the lead screens that show the same dates. */
export function useRefreshCalendar() {
  const qc = useQueryClient();
  return useCallback((leads = false) => {
    void qc.invalidateQueries({ queryKey: staffKeys.calendar() });
    if (!leads) return;
    for (const queryKey of [staffKeys.leads(), staffKeys.metaLeads(), staffKeys.salesInbox()]) void qc.invalidateQueries({ queryKey });
  }, [qc]);
}
