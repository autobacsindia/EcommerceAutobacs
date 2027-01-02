'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import PanelShell from '@/components/panel/PanelShell';
import CompanyCalendarLink from '@/components/companyCalendar/CompanyCalendarLink';
import { offMenuTitle } from '@/components/panel/offMenuTitles';
import ViewWebsiteLink from '@/components/panel/ViewWebsiteLink';
import { ChatStreamProvider } from '@/hooks/useChatStream';
import LiveWorkSync from '@/components/notifications/LiveWorkSync';
import { HR_NAV_GROUPS, isHrPageActive } from './hrNav';
import { useHrWaiting } from './useHrWaiting';

/**
 * The HR team's panel frame: the same shell (sidebar, top bar) as the staff and
 * admin panels. An admin gets the same screens inside the admin panel instead
 * (app/hr/layout.tsx).
 */
export default function HrLayoutClient({ userName, children }: { userName: string; children: ReactNode }) {
  const pathname = usePathname() || '/hr';
  const router = useRouter();
  const { logout, user } = useAuth();
  const waiting = useHrWaiting();

  const sections = HR_NAV_GROUPS.map(({ title, items }) => ({
    title,
    items: items.map(({ href, label, icon }) => ({
      href, label, icon,
      active: isHrPageActive(pathname, href),
      count: href === '/hr/leave' && waiting ? waiting : undefined,
    })),
  }));
  const current = sections.flatMap((section) => section.items).find((i) => i.active);

  return (
    <ChatStreamProvider>
      <PanelShell
        homeHref="/hr"
        subtitle="HR panel"
        sections={sections}
        user={{ name: user?.name || userName, photoUrl: user?.avatarUrl, role: 'HR team' }}
        footer={(
          <Link href="/team" className="pn-side-link inline-flex items-center gap-1.5 text-xs">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> Back to team panel
          </Link>
        )}
        onLogout={async () => { await logout(); router.push('/login'); }}
        hoverRail
        // "Find a page" box at the top of the menu (/ or Ctrl/⌘+K).
        searchable
        heading={<h2 className="pn-title truncate text-lg text-gray-900 md:text-xl">{current?.label || offMenuTitle(pathname) || 'HR'}</h2>}
        actions={<><CompanyCalendarLink href="/hr/calendar" isAdmin={false} /><ViewWebsiteLink /></>}
      >
        {children}
        {/* A request an employee sends, or one an admin decides, shows without a reload. */}
        <LiveWorkSync />
      </PanelShell>
    </ChatStreamProvider>
  );
}
