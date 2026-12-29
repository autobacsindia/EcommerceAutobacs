/**
 * Which guides the Workflows screen lists (RV web lib/workflows/viewer.ts and
 * WorkflowList.tsx). The words are lib/workflows, a copy of RV web's. Pure, tested.
 */
import type { Me } from '../api/types';
import { panelSection } from './panelLinks';
import type { Access } from './roles';
import { withoutSwitchedOff } from './sections';
import { workflowsFor } from './workflows';
import type { Viewer, Workflow } from './workflows/types';

type Who = Pick<Me, 'role' | 'staff'>;

export function viewerOf(me: Who): Viewer | null {
  if (me.role === 'admin') return { role: 'admin' };
  if (!me.staff) return null;
  return { role: 'staff', team: me.staff.team, isHead: me.staff.isHead === true, canSell: me.staff.canSell ?? me.staff.team === 'sales' };
}

/** This person's guides, without those whose page the Developer head has switched off. */
export function myWorkflows(me: Who, access: Access, flags: Record<string, boolean> | undefined): Workflow[] {
  const viewer = viewerOf(me);
  if (!viewer) return [];
  return workflowsFor(viewer).filter((w) => {
    const s = panelSection(w.page, access, me);
    return !s || withoutSwitchedOff([s], flags).length > 0;
  });
}

/** Guides whose title, search words or step names hold every word typed. */
export function findWorkflows(list: Workflow[], query: string): Workflow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((w) => {
    const hay = [w.title, w.group, w.keywords, ...w.steps.map((s) => s.title)].join(' ').toLowerCase();
    return words.every((x) => hay.includes(x));
  });
}

export function groupWorkflows(list: Workflow[]): [string, Workflow[]][] {
  const by = new Map<string, Workflow[]>();
  for (const w of list) by.set(w.group, [...(by.get(w.group) ?? []), w]);
  return [...by];
}

/** "Press **Take lead** now" → its plain and on-screen parts. */
export const wordParts = (text: string): { text: string; button: boolean }[] =>
  text.split(/\*\*(.+?)\*\*/).map((part, i) => ({ text: part, button: i % 2 === 1 })).filter((p) => p.text);
