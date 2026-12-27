/** The signed-in account as a workflow viewer. Server-only: it reads the session. */
import { fetchMe } from '@/app/team/staffSession';
import type { WorkflowCard } from '@/components/workflows/WorkflowList';
import type { Viewer, Workflow } from './types';

export async function currentViewer(): Promise<{ viewer: Viewer; roleLabel: string } | null> {
  const user = (await fetchMe())?.user;
  if (user?.role === 'admin') return { viewer: { role: 'admin' }, roleLabel: 'Admin' };
  if (user?.role !== 'staff' || !user.staff) return null;
  const { team, teamLabel, isHead, canSell, roleLabel } = user.staff;
  return {
    // The same fallback as the menu (app/team/layout.tsx): a session from before canSell was a seller's.
    viewer: { role: 'staff', team, isHead, canSell: canSell ?? team === 'sales' },
    // "Member" alone does not say of what.
    roleLabel: roleLabel && roleLabel !== 'Member' ? roleLabel : `${teamLabel} ${isHead ? 'head' : 'team'}`,
  };
}

/** What a card needs; the words of the steps go along only as search words. */
export const toCard = (w: Workflow): WorkflowCard => ({
  id: w.id, title: w.title, group: w.group, icon: w.icon, page: w.page, steps: w.steps.length,
  keywords: [w.keywords, ...w.steps.map((s) => s.title)].filter(Boolean).join(' '),
});
