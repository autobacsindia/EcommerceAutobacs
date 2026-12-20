'use client';

import { useEffect, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useFeatureFlags } from '@/lib/features/useFeature';
import { STOREFRONT_ROUTES, isRouteOff, routeFeature } from '@/lib/features/routeFeatures';
import FeatureOff from './FeatureOff';

/** Panels read their own switches; the storefront ones are not theirs. */
const isPanel = (path: string) => /^\/(team|admin|hr)(\/|$)/.test(path);

/**
 * Website feature switches (Developer head, /team/features).
 *
 *   - A page whose switch is off (installers, consultation, blog, wishlist) shows
 *     "temporarily unavailable" instead of its content.
 *   - Links to it, anywhere on the site, are hidden by one CSS rule per switch
 *     (globals.css, `html[data-ff-off~="<key>"]`): the links live in a dozen headers,
 *     footers and hero cards, and one attribute here keeps them all in step.
 *
 * Unknown (first visit, server down) counts as on: an outage never hides a page.
 */
export default function StorefrontFeatureGate({ children }: { children: ReactNode }) {
  const pathname = usePathname() || '/';
  const panel = isPanel(pathname);
  const flags = useFeatureFlags('storefront', { enabled: !panel });

  const offKeys = panel || !flags ? '' : Object.keys(flags).filter((k) => flags[k] === false).sort().join(' ');
  useEffect(() => {
    const root = document.documentElement;
    if (offKeys) root.dataset.ffOff = offKeys;
    else delete root.dataset.ffOff;
  }, [offKeys]);

  if (!panel && isRouteOff(STOREFRONT_ROUTES, pathname, flags)) {
    return <FeatureOff name={routeFeature(STOREFRONT_ROUTES, pathname)?.name} />;
  }
  return <>{children}</>;
}
