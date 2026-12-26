import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import WorkflowGuide from '@/components/workflows/WorkflowGuide';
import { workflowFor } from '@/lib/workflows';
import { currentViewer } from '@/lib/workflows/viewer';

export const metadata: Metadata = { title: 'Workflow' };

/** One guide. Another role's guide answers "not found", like one that does not exist. */
export default async function TeamWorkflowPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, me] = await Promise.all([params, currentViewer()]);
  const workflow = me && workflowFor(me.viewer, id);
  if (!workflow) notFound();
  return <WorkflowGuide key={id} workflow={workflow} base="/team/workflows" />;
}
