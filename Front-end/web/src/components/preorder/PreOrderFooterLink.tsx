'use client';

import Link from 'next/link';
import { useFeature } from '@/lib/features/useFeature';
import { LEGAL_DOCUMENTS } from '@/lib/legal/legalVersions';
import { PREORDER_FLAG } from '@/lib/preorder/preOrderSwitch';

/** The footer's Pre-Order Terms link. Absent until pre-orders are switched on. */
export default function PreOrderFooterLink() {
  if (!useFeature('storefront', PREORDER_FLAG, false)) return null;
  const { path, label } = LEGAL_DOCUMENTS.preOrderTerms;
  return <li><Link href={path}>{label}</Link></li>;
}
