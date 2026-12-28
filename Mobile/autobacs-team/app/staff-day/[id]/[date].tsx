/**
 * Someone else's day (GET /hr/employees/:id/attendance/:date). The server
 * decides who may open it: HR and admins anyone, a team head their own team.
 */
import { Stack, useLocalSearchParams } from 'expo-router';
import { formatDay, isRealDate } from '../../../src/lib/dates';
import { DayView } from '../../../src/ui/DayView';

export default function StaffDay() {
  const p = useLocalSearchParams<{ id: string; date: string; name?: string }>();
  const date = String(p.date ?? '');
  const day = isRealDate(date) ? formatDay(date) : 'Day';
  return (
    <>
      <Stack.Screen options={{ title: p.name ? `${p.name} · ${day}` : day }} />
      <DayView date={date} employeeId={String(p.id ?? '')} />
    </>
  );
}
