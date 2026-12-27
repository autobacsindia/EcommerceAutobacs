import type { Metadata } from 'next';
import { WorkflowGuidePage } from '@/components/workflows/WorkflowPages';

export const metadata: Metadata = { title: 'Workflow' };

export default function WorkflowPage({ params }: { params: Promise<{ id: string }> }) {
  return <WorkflowGuidePage base="/admin/workflows" params={params} />;
}
