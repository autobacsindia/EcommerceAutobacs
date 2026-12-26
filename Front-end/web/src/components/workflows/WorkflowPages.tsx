import { notFound } from 'next/navigation';
import { workflowFor, workflowsFor } from '@/lib/workflows';
import { currentViewer, toCard } from '@/lib/workflows/viewer';
import WorkflowGuide from './WorkflowGuide';
import WorkflowList from './WorkflowList';

/**
 * The two Workflows pages, shared by the staff, HR and admin panels. Server components:
 * the role comes from the session (each panel's layout has already checked it), so a
 * guide of another role never reaches the browser.
 */
export async function WorkflowListPage({ base }: { base: string }) {
  const me = await currentViewer();
  if (!me) return null;
  return <WorkflowList cards={workflowsFor(me.viewer).map(toCard)} base={base} roleLabel={me.roleLabel} />;
}

/** Another role's guide answers "not found", like one that does not exist. */
export async function WorkflowGuidePage({ base, params }: { base: string; params: Promise<{ id: string }> }) {
  const [{ id }, me] = await Promise.all([params, currentViewer()]);
  const workflow = me && workflowFor(me.viewer, id);
  if (!workflow) notFound();
  return <WorkflowGuide key={id} workflow={workflow} base={base} />;
}
