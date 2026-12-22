'use client';

import { useEffect } from 'react';
import { startLivePresence } from '@/lib/live/livePresence';
import SiteLiveCount from './SiteLiveCount';

/** Runs the live count while mounted. The phone and product badges read the same store. */
export default function LiveVisitors() {
  useEffect(() => startLivePresence(), []);
  return <SiteLiveCount place="floating" />;
}
