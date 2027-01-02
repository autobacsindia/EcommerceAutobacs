import type { Metadata } from 'next';
import { WorkflowListPage } from '@/components/workflows/WorkflowPages';

export const metadata: Metadata = { title: 'Workflows' };

/** /hr/workflows — HR's jobs step by step, for HR and for an admin standing in. */
export default function WorkflowsPage() {
  return <WorkflowListPage base="/hr/workflows" />;
}
