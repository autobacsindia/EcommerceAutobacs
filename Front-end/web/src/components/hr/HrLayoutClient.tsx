'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { AlarmClock, ArrowLeft, ClipboardCheck, Briefcase, CalendarCheck, CalendarDays, CalendarRange, ClipboardList, Hourglass, IndianRupee, MapPin, Scale, Users, PartyPopper, Megaphone, Workflow } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import PanelShell from '@/components/panel/PanelShell';
import CompanyCalendarLink from '@/components/companyCalendar/CompanyCalendarLink';
import { offMenuTitle } from '@/components/panel/offMenuTitles';
import ViewWebsiteLink from '@/components/panel/ViewWebsiteLink';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';

type NavItem = { href: string; label: string; icon: LucideIcon };

/**
 * The HR screens, grouped by how often they are opened (owner-approved 2026-12-09):
 * what HR checks and decides every day, then people and pay, then set-up screens
 * that change rarely. Ordering and headings only — the HR API decides access.
 */
export const HR_NAV_GROUPS: readonly { title: string; items: readonly NavItem[] }[] = [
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
      { href: '/hr/payroll', label: 'Payroll', icon: IndianRupee },
      { href: '/hr/announcements', label: 'Announcements', icon: Megaphone },
      { href: '/hr/careers', label: 'Careers', icon: Briefcase },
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
export const HR_NAV: readonly NavItem[] = HR_NAV_GROUPS.flatMap((group) => group.items);

const isActive = (pathname: string, href: string) =>
  href === '/hr' ? pathname === '/hr' : pathname === href || pathname.startsWith(`${href}/`);

/** The HR panel frame: the same shell (sidebar, top bar) as the staff and admin panels. */
export default function HrLayoutClient({
  userName, isAdmin, children,
}: { userName: string; isAdmin: boolean; children: ReactNode }) {
  const pathname = usePathname() || '/hr';
  const router = useRouter();
  const { logout, user } = useAuth();

  // The "waiting" badge on Leave requests. A first page is enough to say "25+";
  // an undeployed endpoint just shows no badge.
  const inbox = useQuery({ queryKey: hrKeys.leaveBadge(), queryFn: () => hrApi.leaveInbox(), retry: false });
  // Work-from-home and on-duty requests sit on the same page, so they count too:
  // someone at home cannot clock in until HR sees theirs.
  const away = useQuery({ queryKey: hrKeys.onDutyBadge(), queryFn: () => hrApi.onDutyInbox(), retry: false });
  // Leave early requests are usually for today, so they count as well.
  const early = useQuery({ queryKey: hrKeys.earlyLeaveBadge(), queryFn: () => hrApi.earlyLeaveInbox(), retry: false });
  const lists = [inbox.data, away.data, early.data].filter((d) => !!d);
  const waiting = lists.length ? lists.reduce((n, d) => n + d.items.length, 0) : undefined;

  const sections = HR_NAV_GROUPS.map(({ title, items }) => ({
    title,
    items: items.map(({ href, label, icon }) => ({
      href, label, icon,
      active: isActive(pathname, href),
      count: href === '/hr/leave' && waiting ? waiting : undefined,
    })),
  }));
  const current = sections.flatMap((section) => section.items).find((i) => i.active);
  const backHref = isAdmin ? '/admin' : '/team';

  return (
    <PanelShell
      homeHref="/hr"
      subtitle="HR panel"
      sections={sections}
      user={{ name: user?.name || userName, photoUrl: user?.avatarUrl, role: isAdmin ? 'Admin' : 'HR team' }}
      footer={(
        <Link href={backHref} className="pn-side-link inline-flex items-center gap-1.5 text-xs">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> {isAdmin ? 'Back to admin' : 'Back to team panel'}
        </Link>
      )}
      onLogout={async () => { await logout(); router.push('/login'); }}
      hoverRail
      // "Find a page" box at the top of the menu (/ or Ctrl/⌘+K).
      searchable
      heading={<h2 className="pn-title truncate text-lg text-gray-900 md:text-xl">{current?.label || offMenuTitle(pathname) || 'HR'}</h2>}
      actions={<><CompanyCalendarLink href="/hr/calendar" isAdmin={isAdmin} /><ViewWebsiteLink /></>}
    >
      {children}
    </PanelShell>
  );
}
