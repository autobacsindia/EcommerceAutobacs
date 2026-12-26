'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CalendarDays } from 'lucide-react';
import { useFeature } from '@/lib/features/useFeature';

/** The calendar button next to "View website" in all three panels. Staff see it once it is switched on; admins always. */
export default function CompanyCalendarLink({ href, isAdmin = false }: { href: string; isAdmin?: boolean }) {
  const on = useFeature('team-panel', 'company-calendar', false);
  const here = usePathname() === href;
  if (!on && !isAdmin) return null;
  return (
    <Link href={href} aria-label="Company calendar" title="Company calendar" aria-current={here ? 'page' : undefined}
      className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition-colors ${here ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300 text-gray-800 hover:border-blue-600 hover:text-blue-700'}`}>
      <CalendarDays className="h-4 w-4" aria-hidden="true" />
    </Link>
  );
}
