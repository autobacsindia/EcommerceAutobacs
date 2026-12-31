/** What the calendar screens read, and who may open them. Every answer comes from the server. */
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { calendarApi } from '../api';
import { useCapabilities } from '../auth/capabilities';
import { useFeature } from '../featureFlags';

const ROOT = 'company-calendar';
export const eventKey = (id: string) => [ROOT, 'event', id] as const;

/** Off until switched on for staff; admins see it before that. The server decides again on every call. */
export function useCalendarOpen(): boolean {
  const on = useFeature('company-calendar', false);
  return useCapabilities().isAdmin === true || on;
}
/** Read again every minute while open and whenever the app comes back: the website writes here too. */
export const useFeed = (from: string, to: string, enabled = true) => useQuery({
  queryKey: [ROOT, 'feed', from, to], queryFn: () => calendarApi.feed(from, to), placeholderData: keepPreviousData, refetchInterval: 60_000, enabled,
});
export const useEvent = (id: string) => useQuery({ queryKey: eventKey(id), queryFn: () => calendarApi.event(id), staleTime: 0, enabled: !!id });
export const useHistory = (id: string, enabled: boolean) => useQuery({ queryKey: [ROOT, 'history', id], queryFn: () => calendarApi.history(id), staleTime: 0, enabled });
export const useAllHistory = () => useInfiniteQuery({
  queryKey: [ROOT, 'history-all'], queryFn: ({ pageParam }) => calendarApi.allHistory(pageParam), initialPageParam: '', getNextPageParam: (last) => last.next ?? undefined, staleTime: 0,
});
export const usePickList = () => useQuery({ queryKey: [ROOT, 'people'], queryFn: () => calendarApi.people(), staleTime: 5 * 60_000 });
export const useCalendarSearch = (q: string) => useQuery({ queryKey: [ROOT, 'search', q], queryFn: () => calendarApi.search(q), enabled: q.length >= 2, retry: false, staleTime: 30_000 });
/** Asked for by a button, not while typing. */
export const useFreeTimes = (ask: object, enabled: boolean) => useQuery({ queryKey: [ROOT, 'free', JSON.stringify(ask)], queryFn: () => calendarApi.freeTimes(ask), enabled, retry: false, staleTime: 60_000 });
/** A failed check shows nothing: it is only a note. */
export const useClashes = (ask: object | null) => useQuery({
  queryKey: [ROOT, 'clashes', JSON.stringify(ask)], queryFn: () => calendarApi.clashes(ask!), enabled: !!ask, retry: false, staleTime: 60_000,
});
/** After a saved change: every calendar view, and the screens fed by the same HR records. */
export function useCalendarChanged() {
  const qc = useQueryClient();
  return () => { for (const key of [ROOT, 'holidays', 'team-calendar', 'team-today']) void qc.invalidateQueries({ queryKey: [key] }); };
}
