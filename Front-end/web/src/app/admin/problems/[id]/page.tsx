'use client';

import { use } from 'react';
import ProblemDetail from '@/components/problems/ProblemDetail';

export default function ProblemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ProblemDetail id={id} base="/admin/problems" />;
}
