import type { Metadata } from 'next';
import { WorkflowListPage } from '@/components/workflows/WorkflowPages';

export const metadata: Metadata = { title: 'Workflows' };

/** /admin/workflows — the admin's own jobs. The layout checks the session and marks the panel noindex. */
export default function WorkflowsPage() {
  return <WorkflowListPage base="/admin/workflows" />;
}
