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
 *   - edge (desktop): a slim upright tab in the empty left margin, facing "Need help?".
 *     Page content starts 20px in, so the tab is 20px wide: any wider covers text. In the
 *     bottom-left corner it covered the home page's main button. Below 1024px the margin
 *     is thinner still, so there it is not shown.
 * It takes no taps, so whatever is under it still works.
 */
export default function SiteLiveCount({ place }: { place: 'header' | 'edge' }) {
  const pathname = usePathname() || '/';
  const count = useLiveSiteCount();
  if (count === null || !showsSitePill(pathname)) return null;

  const text = <><strong className="font-bold">{people(count)}</strong> on the site now</>;
  return place === 'header' ? (
    <LivePill testId="live-site-header" className="absolute right-6 top-2 z-[1] h-6 -translate-y-1/2 text-[12px]">{text}</LivePill>
  ) : (
    <LivePill testId="live-site" upright className="fixed left-0 top-1/2 z-30 max-lg:hidden w-5 -translate-y-1/2 text-[12px] shadow-md shadow-black/10">{text}</LivePill>
  );
}
