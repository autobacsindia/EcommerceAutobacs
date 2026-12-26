import { Suspense } from 'react';
import CompanyCalendar from '@/components/companyCalendar/CompanyCalendar';

/** The company calendar for every team (owner 2026-12-26). */
export default function Page() {
  // ?event= opens one item (a notification's link), so the reader needs a Suspense boundary.
  return <Suspense fallback={null}><CompanyCalendar /></Suspense>;
}
