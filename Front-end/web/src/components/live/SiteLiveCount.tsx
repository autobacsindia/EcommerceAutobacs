'use client';

import { usePathname } from 'next/navigation';
import { useLiveSiteCount } from '@/lib/live/liveCounts';
import LivePill, { people } from './LivePill';
import { showsSitePill } from './liveRoutes';

/**
 * "12 people on the site now". Two places, one per screen size, both out of the flow so
 * the number coming and going never moves the page:
 *   - header (phones): on the empty top edge of the "Select your vehicle" box. At the
 *     bottom of a phone screen it covered buttons.
 *   - floating (tablet/desktop): bottom-left, opposite the contact buttons.
 * It takes no taps, so whatever is under it still works.
 */
export default function SiteLiveCount({ place }: { place: 'header' | 'floating' }) {
  const pathname = usePathname() || '/';
  const count = useLiveSiteCount();
  if (count === null || !showsSitePill(pathname)) return null;

  const text = <><strong className="font-bold">{people(count)}</strong> on the site now</>;
  return place === 'header' ? (
    <LivePill testId="live-site-header" className="absolute right-6 top-2 z-[1] h-6 -translate-y-1/2 text-[12px] md:hidden">{text}</LivePill>
  ) : (
    <div className="pointer-events-none fixed bottom-6 left-6 z-30 hidden md:block">
      <LivePill testId="live-site" className="h-9 text-[14px] shadow-lg shadow-black/10">{text}</LivePill>
    </div>
  );
}
