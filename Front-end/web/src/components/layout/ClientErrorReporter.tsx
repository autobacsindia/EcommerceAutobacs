'use client';

import { useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { reportClientError, setReporterViewer } from '@/lib/reportClientError';

/**
 * Reports uncaught script errors and unhandled promise rejections to the "Website
 * errors" page (lib/reportClientError.ts), and tells the reporter who is signed in
 * so staff and admins are never reported. Renders nothing.
 *
 * Deliberately NOT lib/globalErrorHandlers.ts: that file patches
 * EventTarget.prototype.addEventListener for every listener on the page. Plain
 * window listeners see the same errors without touching anything else.
 */
/**
 * Path of the failing script (no origin or query string), line and column — or 'inline'.
 *
 * The key is `script`, NOT `file`: the backend drops every context key containing
 * "file" (utils/clientErrorScrub.js — upload file names can carry a person's name),
 * so a `file` key never reached the Website errors page and "Invalid or unexpected
 * token" stayed undiagnosable.
 */
export function scriptLocation(event: Pick<ErrorEvent, 'filename' | 'lineno' | 'colno'>): Record<string, string | number> {
  let script = 'inline';
  try {
    if (event.filename) {
      const u = new URL(event.filename, window.location.href);
      script = u.origin === window.location.origin ? u.pathname : `${u.origin}${u.pathname}`;
    }
  } catch {
    script = 'unknown';
  }
  return { script, line: event.lineno || 0, col: event.colno || 0 };
}

/** React's "the server HTML didn't match" errors (#418 text/markup, #423, #425). */
const HYDRATION_ERROR = /Minified React error #(418|423|425)\b|Hydration failed|hydrating/i;

export function isHydrationError(message: string | undefined | null): boolean {
  return !!message && HYDRATION_ERROR.test(message);
}

// Read once when this chunk loads, which is before React hydrates the page.
const SEARCH_AT_LOAD = typeof window !== 'undefined' ? window.location.search : '';

/**
 * What the BROWSER had changed on the page when a hydration error fired.
 *
 * #418 on /products is the most-reported error on the Website errors page, almost
 * all of it from iPhone Safari, Chrome on iPhone and the Instagram/Facebook in-app
 * browsers, and it does not reproduce in desktop Chrome. A production build gives
 * no detail (the message is just "#418"), so every earlier look ended in a guess.
 * These counts turn the guess into data:
 *
 *  - `annotations`    Chrome on iPhone wraps dates/addresses/units it detects in
 *                     <chrome_annotation> before React starts.
 *  - `detectorLinks`  Safari turns phone numbers/dates/addresses into links.
 *  - `translated`     a page-translate feature rewrote the text nodes.
 *  - `queryChanged`   the ?query changed between page load and the error, which
 *                     makes /products discard its server-rendered first page.
 *  - `msSinceLoad`    early (during first hydration) vs late (after a navigation).
 *
 * Counts and yes/no only, never page text or the query itself. Keys avoid every
 * word the backend scrubber drops (see BLOCKED_CONTEXT_KEY in clientErrorScrub.js).
 */
export function hydrationClues(doc: Document = document, win: Window = window): Record<string, string | number> {
  const count = (selector: string) => {
    try { return doc.querySelectorAll(selector).length; } catch { return 0; }
  };
  const html = doc.documentElement;
  const translated =
    /\btranslated-(ltr|rtl)\b/.test(html.className) || count('font[style*="vertical-align"]') > 0;
  return {
    annotations: count('chrome_annotation'),
    detectorLinks: count('a[x-apple-data-detectors]'),
    translated: translated ? 'yes' : 'no',
    queryChanged: win.location.search !== SEARCH_AT_LOAD ? 'yes' : 'no',
    msSinceLoad: Math.round(win.performance?.now?.() ?? 0),
  };
}

export default function ClientErrorReporter() {
  const { user } = useAuth();

  useEffect(() => {
    setReporterViewer(user?.role);
  }, [user?.role]);

  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      reportClientError({
        feature: 'script',
        step: 'uncaught',
        error: event.error ?? undefined,
        message: event.error ? undefined : event.message,
        // Which script broke. A SyntaxError ("Invalid or unexpected token") has no
        // useful stack, so without this we cannot tell our own chunk (bad/cut-off
        // download) from a script an in-app browser or extension injected.
        context: {
          ...scriptLocation(event),
          ...(isHydrationError(event.error?.message ?? event.message) ? hydrationClues() : {}),
        },
      });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      reportClientError({ feature: 'script', step: 'unhandled-rejection', error: event.reason });
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  return null;
}
