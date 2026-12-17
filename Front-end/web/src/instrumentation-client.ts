/**
 * Browser entry point for error reporting (Next.js 15.3+ runs this file in the
 * browser before the app hydrates).
 *
 * Without it, `sentry.client.config.ts` was never imported — the app does not
 * wrap its config with `withSentryConfig`, which is what used to inject that
 * file — so no browser error ever reached Sentry. The PII rules live in
 * `sentry.client.config.ts`; this file only loads it.
 *
 * `window.Sentry` is set because the route error boundaries
 * (`app/**\/error.tsx`, `ErrorBoundary`, `globalErrorHandlers`) report through
 * the global rather than an import.
 */
import * as Sentry from '@sentry/react';
import '../sentry.client.config';

if (typeof window !== 'undefined') {
  (window as unknown as { Sentry?: typeof Sentry }).Sentry = Sentry;
}
