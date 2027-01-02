'use client';

import React, { useState, useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { MessagesSquare } from 'lucide-react';
import PanelShell from '@/components/panel/PanelShell';
import { useAuth } from '@/context/AuthContext';
import { useChatUnreadTotal } from '@/hooks/queries/useTeamChat';
import NotificationBell from '@/components/notifications/NotificationBell';
import CompanyCalendarLink from '@/components/companyCalendar/CompanyCalendarLink';
import { offMenuTitle } from '@/components/panel/offMenuTitles';
import ViewWebsiteLink from '@/components/panel/ViewWebsiteLink';
import { ADMIN_NAV, activeAdminHref, allAdminNavItems, navOpenKey, readOpenGroups, writeOpenGroups } from './adminNav';
import CallProvider from '@/components/calls/CallProvider';
import { ChatStreamProvider } from '@/hooks/useChatStream';
import NewWorkPopup from '@/components/notifications/NewWorkPopup';
import LiveWorkSync from '@/components/notifications/LiveWorkSync';
import EmailOutageBanner from '@/components/notifications/EmailOutageBanner';
import { useHrWaiting } from '@/components/hr/useHrWaiting';

interface AdminLayoutClientProps {
  children: React.ReactNode;
  userName: string;
}

export default function AdminLayoutClient({ children, userName }: AdminLayoutClientProps) {
  const router = useRouter();
  const { user } = useAuth();
  const pathname = usePathname();
  const chatUnread = useChatUnreadTotal();
  const activeHref = activeAdminHref(pathname);
  const activeGroup = ADMIN_NAV.find((g) => g.items.some((item) => item.href === activeHref))?.id;

  // Which groups are open, remembered per viewer on this browser. Everything starts
  // folded (short on a phone); the group holding the current page opens by itself
  // without being saved, so leaving that page puts the menu back as the viewer left it.
  const storageKey = navOpenKey(user?._id);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  // Read after mount: the server cannot know this browser's choice.
  useEffect(() => {
    const saved = readOpenGroups(storageKey);
    setOpenGroups(activeGroup ? { ...saved, [activeGroup]: true } : saved);
  }, [storageKey, activeGroup]);

  const toggleGroup = (id: string) => {
    const open = !openGroups[id];
    // Save only what the viewer chose, not the auto-opened current group.
    writeOpenGroups(storageKey, { ...readOpenGroups(storageKey), [id]: open });
    setOpenGroups((prev) => ({ ...prev, [id]: open }));
  };

  // HR decides these; the admin sees the number only with the HR section open, when standing in.
  const hrWaiting = useHrWaiting(!!openGroups.hr);
  const counts: Record<string, number | undefined> = { '/admin/chat': chatUnread, '/hr/leave': hrWaiting };

  const isLinkActive = (href?: string) => !!href && href === activeHref;

  const handleLogout = async () => {
    try {
      const xsrfToken = document.cookie
        .split('; ')
        .find(row => row.startsWith('XSRF-TOKEN='))
        ?.split('=')[1];
      await fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: xsrfToken ? { 'X-XSRF-TOKEN': xsrfToken } : {},
      });
      router.push('/login');
    } catch (error) {
      console.error('[Admin] Logout failed:', error);
    }
  };

  const sections = ADMIN_NAV.map((group) => ({
    title: group.title,
    icon: group.icon,
    hint: group.hint,
    expanded: !group.title || !!openGroups[group.id],
    onToggle: group.title ? () => toggleGroup(group.id) : undefined,
    items: group.items.map((item) => ({
      href: item.href,
      label: item.label,
      icon: item.icon,
      keywords: item.keywords,
      active: isLinkActive(item.href),
      count: counts[item.href],
    })),
  }));

  const pageLabel = allAdminNavItems().find((link) => link.href === activeHref)?.label;

  return (
    // One chat live stream per tab, shared by calls and the Chat page.
    <ChatStreamProvider>
    <CallProvider>
      <PanelShell
        homeHref="/admin"
        subtitle="Admin panel"
        sections={sections}
        // Every page: the menu is a slim icon strip that opens over the page on
        // hover, keyboard focus, or the menu button (phones, touch tablets).
        hoverRail
        // "Find a page" box at the top of the menu.
        searchable
        // Tasks wants the room.
        tightPage={pathname === '/admin/tasks' || pathname.startsWith('/admin/tasks/')}
        // The live auth user once loaded, so a name or photo change shows without a reload.
        user={{ name: user?.name || userName, photoUrl: user?.avatarUrl, profileHref: '/admin/profile', role: 'Admin' }}
        onLogout={handleLogout}
        heading={<h2 className="pn-title truncate text-lg text-gray-900 md:text-xl">{offMenuTitle(pathname) || pageLabel || 'Admin'}</h2>}
        actions={
          <>
            {/* Company revenue and sales live in Analytics (CompanyFiguresCards), not here:
                the owner wants them off the header that every admin page shows. */}
            <CompanyCalendarLink href="/admin/company-calendar" isAdmin />
            <ViewWebsiteLink />
            {/* Chat has its own button so it is one click from anywhere in admin. */}
            <Link
              href="/admin/chat"
              aria-current={isLinkActive('/admin/chat') ? 'page' : undefined}
              className={`relative inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                isLinkActive('/admin/chat') ? 'bg-blue-600 text-white' : 'bg-blue-50 text-blue-800 hover:bg-blue-100'
              }`}
            >
              <MessagesSquare className="h-3.5 w-3.5" aria-hidden="true" />
              {/* Phones: the icon alone, so the page title keeps its room. */}
              <span className="sr-only sm:not-sr-only">Chat</span>
              {chatUnread > 0 && (
                <span className="rounded-full bg-blue-600 px-1.5 text-xs font-bold leading-5 text-white" aria-label={`${chatUnread} unread`}>
                  {chatUnread > 99 ? '99+' : chatUnread}
                </span>
              )}
            </Link>
            {/* One glance for everything else that is waiting — approvals,
                refunds — so nobody has to open each section to find out. */}
            <NotificationBell chatHref="/admin/chat" />
          </>
        }
      >
        {/* Red strip while ZeptoMail is out of credit (no email reaches anyone). */}
        <EmailOutageBanner />
        {children}
        {/* No "your projects" or "late tasks" pop-up here (owner, 2026-12-05):
            the admin hears approvals, not due dates. The team panel keeps both. */}
        <NewWorkPopup />
        {/* New tasks, approvals, hot soup and chat badges show without a reload. */}
        <LiveWorkSync />
      </PanelShell>
    </CallProvider>
    </ChatStreamProvider>
  );
}
