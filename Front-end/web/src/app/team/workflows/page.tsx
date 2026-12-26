import type { Metadata } from 'next';
import WorkflowList from '@/components/workflows/WorkflowList';
import { workflowsFor } from '@/lib/workflows';
import { currentViewer, toCard } from '@/lib/workflows/viewer';

export const metadata: Metadata = { title: 'Workflows' };

/** /team/workflows — this person's jobs. The layout has already checked the session and marks the panel noindex. */
export default async function TeamWorkflowsPage() {
  const me = await currentViewer();
  if (!me) return null;
  return <WorkflowList cards={workflowsFor(me.viewer).map(toCard)} base="/team/workflows" roleLabel={me.roleLabel} />;
}
