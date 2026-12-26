import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { WorkflowListPage } from '@/components/workflows/WorkflowPages';
import { currentViewer } from '@/lib/workflows/viewer';

export const metadata: Metadata = { title: 'Workflows' };

/** /hr/workflows — HR's jobs, inside the HR panel. An admin visiting the HR panel has their own list. */
export default async function WorkflowsPage() {
  if ((await currentViewer())?.viewer.role === 'admin') redirect('/admin/workflows');
  return <WorkflowListPage base="/hr/workflows" />;
}
