/**
 * The company's office hours by date, from the server (GET /staff/office-hours). The server's
 * list is the only one: no screen keeps hours of its own, so a past day shows the hours it had.
 */
import { useQuery } from '@tanstack/react-query';
import { officeHoursApi } from '../api';
import { hoursOn, type OfficeHoursLine } from '../lib/officeHours';

const NONE: OfficeHoursLine[] = [];

export function useOfficeHours(): OfficeHoursLine[] {
  return useQuery({ queryKey: ['office-hours'], queryFn: () => officeHoursApi.list(), staleTime: 60 * 60_000 }).data ?? NONE;
}

/** The hours of one India day; undefined until the server has answered. */
export const useHoursOn = (day: string) => hoursOn(useOfficeHours(), day);
