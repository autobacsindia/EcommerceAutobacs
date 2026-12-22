'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { useFeature } from '@/lib/features/useFeature';
import { loadOptionalChunk } from '@/lib/loadOptionalChunk';
import { whenIdleOrInteract } from '@/lib/whenIdleOrInteract';
import { isCountedPath } from './liveRoutes';

/** Its own chunk, and only decoration: the page carries on without it (loadOptionalChunk). */
const LiveVisitors = dynamic(loadOptionalChunk(() => import('./LiveVisitors')), { ssr: false });

/**
 * Decides whether this visitor takes part in the live count at all: the "Live visitor
 * count" switch is on (off when unknown), the page is part of the shop, and they are not
 * one of our own signed-in staff. Off = no code downloaded, no requests.
 */
export default function LiveVisitorsLoader() {
  const on = useFeature('storefront', 'live-visitors', false);
  const pathname = usePathname() || '/';
  const { user, isLoading } = useAuth();
  const [idle, setIdle] = useState(false);
  const wanted = on && isCountedPath(pathname) && !isLoading && (!user || user.role === 'customer');

  useEffect(() => (wanted && !idle ? whenIdleOrInteract(() => setIdle(true)) : undefined), [wanted, idle]);

  return wanted && idle ? <LiveVisitors /> : null;
}
