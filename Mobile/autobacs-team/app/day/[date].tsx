/** One of my days in full (GET /hr/me/attendance/:date). */
import { Stack, useLocalSearchParams } from 'expo-router';
import { formatDay, isRealDate } from '../../src/lib/dates';
import { DayView } from '../../src/ui/DayView';

export default function MyDay() {
  const date = String(useLocalSearchParams<{ date: string }>().date ?? '');
  return (
    <>
      <Stack.Screen options={{ title: isRealDate(date) ? formatDay(date) : 'Day' }} />
      <DayView date={date} />
    </>
  );
}
