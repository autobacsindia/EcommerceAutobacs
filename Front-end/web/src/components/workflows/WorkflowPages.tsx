import { notFound } from 'next/navigation';
import { HR_GUIDES_FOR_ADMIN, workflowsFor } from '@/lib/workflows';
import type { Viewer } from '@/lib/workflows/types';
import { currentViewer, toCard } from '@/lib/workflows/viewer';
import WorkflowGuide from './WorkflowGuide';
import WorkflowList from './WorkflowList';

/**
 * The two Workflows pages, shared by the staff, HR and admin panels. Server components:
 * the role comes from the session (each panel's layout has already checked it), so a
 * guide of another role never reaches the browser. The one exception is on purpose: an
 * admin on the HR address gets HR's guides, to do HR's work when HR is away.
 */
const guidesFor = (viewer: Viewer, base: string) => (viewer.role === 'admin' && base === '/hr/workflows' ? HR_GUIDES_FOR_ADMIN : workflowsFor(viewer));

export async function WorkflowListPage({ base }: { base: string }) {
  const me = await currentViewer();
  if (!me) return null;
  return <WorkflowList cards={guidesFor(me.viewer, base).map(toCard)} base={base} roleLabel={me.viewer.role === 'admin' && base === '/hr/workflows' ? 'HR' : me.roleLabel} />;
}

/** Another role's guide answers "not found", like one that does not exist. */
export async function WorkflowGuidePage({ base, params }: { base: string; params: Promise<{ id: string }> }) {
  const [{ id }, me] = await Promise.all([params, currentViewer()]);
  const workflow = me && guidesFor(me.viewer, base).find((w) => w.id === id);
  if (!workflow) notFound();
  return <WorkflowGuide key={id} workflow={workflow} base={base} />;
}
