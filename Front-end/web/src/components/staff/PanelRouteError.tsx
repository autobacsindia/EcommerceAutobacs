'use client';

import { useEffect } from 'react';
import { reportClientError } from '@/lib/reportClientError';
import { useChunkErrorReload } from '@/hooks/useChunkErrorReload';
import ReloadingNotice from '@/components/layout/ReloadingNotice';

/**
 * Error screen for one staff-panel page (`/team`, `/hr`). Rendered INSIDE the
 * panel's layout, so the sidebar and navigation stay and staff can move on to
 * another screen. Without it, one bad API reply (a missing array the page maps
 * over) crashed the whole panel to the site-wide error page (audit 2026-12-21).
 */
export default function PanelRouteError({
  error,
  reset,
  panel,
  homeHref,
}: {
  error: Error & { digest?: string };
  reset: () => void;
  panel: 'team' | 'hr';
  homeHref: string;
}) {
  const reloading = useChunkErrorReload(error);
  useEffect(() => {
    if (typeof window !== 'undefined' && (window as any).Sentry) {
      (window as any).Sentry.captureException(error, {
        tags: { type: 'route-error', scope: panel },
        extra: { digest: error.digest, url: window.location.href },
      });
    }
    reportClientError({ feature: 'page-crash', step: `${panel}-panel`, error, context: { digest: error.digest } });
  }, [error, panel]);

  if (reloading) return <ReloadingNotice />;

  return (
    <div role="alert" className="flex items-center justify-center min-h-[50vh] px-4">
      <div className="max-w-lg w-full bg-white border border-gray-200 rounded-lg p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-gray-900 mb-1">This screen could not load</h2>
        <p className="text-sm text-gray-600 mb-4">
          Something went wrong on this page only. Your work elsewhere is safe — try again, or open another screen from the menu.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center px-4 py-2 text-sm font-medium rounded-md text-white bg-blue-600 hover:bg-blue-700"
          >
            Try again
          </button>
          <a
            href={homeHref}
            className="inline-flex items-center px-4 py-2 border border-gray-300 text-sm font-medium rounded-md text-gray-700 bg-white hover:bg-gray-50"
          >
            Go to the panel home
          </a>
        </div>
      </div>
    </div>
  );
}
