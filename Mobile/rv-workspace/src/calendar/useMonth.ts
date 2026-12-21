/** The month a day is in. The screens opened on top of the calendar read who you are and whom you may assign from it. */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { calendarApi } from '../api';
import { monthGrid } from '../lib/calendar';
import { monthKey } from './parts';

/** Polls each minute while `live`: colleagues and RV web write here too. */
export function useMonth(month: string, live = false) {
  const days = monthGrid(month);
  const from = days[0];
  const to = days[days.length - 1];
  const q = useQuery({
    queryKey: monthKey(from, to),
    queryFn: () => calendarApi.month(from, to),
    placeholderData: keepPreviousData,
    refetchInterval: live ? 60_000 : false,
  });
  return { q, days };
}
