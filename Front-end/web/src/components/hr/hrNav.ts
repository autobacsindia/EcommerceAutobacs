import { AlarmClock, Briefcase, CalendarCheck, CalendarDays, CalendarRange, ClipboardCheck, ClipboardList, History, IndianRupee, KeyRound, MapPin, Megaphone, PartyPopper, Scale, Users, Workflow } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export type HrNavItem = { href: string; label: string; icon: LucideIcon };

/**
 * The HR screens, grouped by how often they are opened (owner-approved 2026-12-09):
 * what HR checks and decides every day, then people and pay, then set-up screens
 * that change rarely. Ordering and headings only — the HR API decides access.
 *
 * One list for both menus: the HR panel shows the groups, the admin panel's HR
 * section (app/admin/adminNav.ts) is built from it, so a screen added here
 * reaches both.
 */
export const HR_NAV_GROUPS: readonly { title: string; items: readonly HrNavItem[] }[] = [
  {
    title: 'Every day',
    items: [
      { href: '/hr', label: "Today's attendance", icon: CalendarCheck },
      { href: '/hr/leave', label: 'Leave requests', icon: CalendarDays },
      { href: '/hr/fixes', label: 'Attendance fixes', icon: ClipboardCheck },
      { href: '/hr/reasons', label: 'Alarm reasons', icon: AlarmClock },
      { href: '/hr/late-early', label: 'Late & early report', icon: ClipboardList },
      // Step-by-step guides to HR's own jobs (lib/workflows).
      { href: '/hr/workflows', label: 'Workflows', icon: Workflow },
    ],
  },
  {
    title: 'People & pay',
    items: [
      { href: '/hr/employees', label: 'Employees', icon: Users },
      // Who can sign in, as what, and their passwords.
      { href: '/hr/logins', label: 'Logins', icon: KeyRound },
      { href: '/hr/payroll', label: 'Payroll', icon: IndianRupee },
      { href: '/hr/announcements', label: 'Announcements', icon: Megaphone },
      { href: '/hr/careers', label: 'Careers', icon: Briefcase },
      // Who changed what in HR, and when.
      { href: '/hr/history', label: 'HR history', icon: History },
    ],
  },
  {
    title: 'Setup',
    items: [
      { href: '/hr/leave-types', label: 'Leave types', icon: CalendarRange },
      { href: '/hr/holidays', label: 'Holidays', icon: PartyPopper },
      { href: '/hr/rules', label: 'Attendance rules', icon: Scale },
      { href: '/hr/settings', label: 'Work sites & settings', icon: MapPin },
    ],
  },
];

/** Every HR screen, in menu order. */
export const HR_NAV: readonly HrNavItem[] = HR_NAV_GROUPS.flatMap((group) => group.items);

/** '/hr' is a page of its own, so it must not light up on every page under it. */
export const isHrPageActive = (pathname: string, href: string) =>
  href === '/hr' ? pathname === '/hr' : pathname === href || pathname.startsWith(`${href}/`);
