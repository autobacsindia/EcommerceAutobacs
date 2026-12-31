'use client';

import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import type { OfficeHoursLine } from '@/lib/hr/types';
import { staffKeys } from './keys';


const EMPTY: OfficeHoursLine[] = [];

/** '09:00' → "9 am", '17:30' → "5:30 pm". */
export const clock = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
};
const indiaDay = (now = new Date()) => now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/** The line in force on an India day ('YYYY-MM-DD'); undefined until the server has answered. */
export const hoursOn = (lines: OfficeHoursLine[], day: string = indiaDay()) => lines.filter((l) => l.from <= day).pop();

/** "9 am – 5 pm" on that day, or '' until the server has answered. */
export const hoursText = (lines: OfficeHoursLine[], day?: string) => {
  const h = hoursOn(lines, day);
  return h ? `${clock(h.start)} – ${clock(h.end)}` : '';
};

/**
 * The company's office hours by date (GET /staff/office-hours). The server's list is the only
 * one: no screen keeps hours of its own, so past days still show the hours they had.
 */
export function useOfficeHours(): OfficeHoursLine[] {
  const { data } = useQuery({
    queryKey: staffKeys.officeHours(),
    queryFn: async () => (await apiClient.get<{ officeHours?: OfficeHoursLine[] }>('/staff/office-hours'))?.officeHours ?? EMPTY,
    staleTime: 60 * 60_000,
    retry: 1,
  });
  return data ?? EMPTY;
}
