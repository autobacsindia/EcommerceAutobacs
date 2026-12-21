import { Suspense } from 'react';
import SalesCalendar from '@/components/staff/calendar/SalesCalendar';

/** The sales calendar: follow-ups, dues, meetings and tasks by date (owner 2026-12-21). */
export default function Page() {
  // ?event= opens one item (a notification's link), so the reader needs a Suspense boundary.
  return <Suspense fallback={null}><SalesCalendar /></Suspense>;
}
