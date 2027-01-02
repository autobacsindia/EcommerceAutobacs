/**
 * HR panel layout — server component.
 *
 * Re-reads the session from the backend (/auth/me: signature, sessionVersion,
 * role and staff team from the database) before any panel HTML is sent. The HR
 * API enforces the same rule on every route (middleware/hrAuth.js); this layer
 * just keeps people who would get 403s everywhere out of an empty shell.
 *
 * SEO: private. noindex here, '/hr' in robots.ts DISALLOW, never in sitemap.ts.
 */
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { fetchMe } from '@/app/team/staffSession';
import { hrAccessFor } from '@/lib/hr/access';
import HrLayoutClient from '@/components/hr/HrLayoutClient';
import AdminLayoutClient from '@/app/admin/AdminLayoutClient';
import PanelUnavailable from '@/components/staff/PanelUnavailable';
import HrNoAccess from '@/components/hr/HrNoAccess';

export const metadata: Metadata = {
  title: { default: 'HR Panel', template: '%s | Autobacs India' },
  robots: { index: false, follow: false, nocache: true },
};

export default async function HrLayout({ children }: { children: ReactNode }) {
  const me = await fetchMe();
  if (me?.unavailable) return <PanelUnavailable homeHref="/hr" />;
  const user = me?.success ? me.user ?? null : null;
  const access = hrAccessFor(user);
  // redirect() throws by design, so it stays outside any try.
  if (access === 'signin') redirect('/login?redirect=/hr');
  if (access === 'denied') return <HrNoAccess />;

  // An admin runs HR from the admin panel: the same screens, inside the menu they know.
  if (user?.role === 'admin') return <AdminLayoutClient userName={user.name || user.email || ''}>{children}</AdminLayoutClient>;
  return <HrLayoutClient userName={user?.name || user?.email || 'HR'}>{children}</HrLayoutClient>;
}
