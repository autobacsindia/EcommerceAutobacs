/** Website errors in plain words: RV web components/clientErrors/WebsiteErrorsPage.tsx. Pure, tested in tests/siteErrors.test.ts. */
import type { SiteError, SiteErrorDetail, SiteErrorSample } from '../api/queues';

const FEATURES: Record<string, string> = { 'page-crash': 'Page crash', script: 'Script error', checkout: 'Checkout', payment: 'Payment', careers: 'Careers', app: 'Phone app' };
const STEPS: Record<string, string> = {
  'route-error': 'Error page shown', 'root-crash': 'Whole page crashed', 'root-chunk-load': 'Page files failed to download', 'optional-chunk': 'Optional page part failed to download',
  uncaught: 'Uncaught error', 'unhandled-rejection': 'Unhandled promise', 'page-crash': 'Checkout page crashed', 'component-crash': 'Part of the page crashed',
  'place-order': 'Placing the order failed', 'gateway-load': 'Razorpay did not load', open: 'Could not open payment', 'payment-failed': 'Payment failed',
  dismissed: 'Customer closed payment window', verify: 'Payment check failed', prepare: 'Preparing the form', 'upload-signature': 'Could not start the upload',
  'file-upload': 'A file failed to upload', submit: 'Saving the application failed',
};
const NOISE: Record<string, string> = {
  'crypto-wallet': 'Crypto-wallet app or extension', 'ios-in-app-browser': 'iPhone app’s built-in browser (Instagram, Facebook, Firefox…)',
  'android-in-app-browser': 'Android app’s built-in browser (Instagram, Facebook…)', 'safari-extension': 'Safari extension on the shopper’s phone',
  'link-scanner': 'Email link scanner (Outlook / Bing)',
};
export const featureLabel = (f: string) => FEATURES[f] ?? f;
/** An unknown step shows as it was sent. */
export const stepLabel = (s?: string) => (s ? STEPS[s] ?? s : 'Error');
export const noiseLabel = (r?: string) => (r && NOISE[r]) || 'Customer’s browser or app';

/** "Came back after fix ×2", or null. */
export const cameBack = (e: Pick<SiteError, 'status' | 'reopenedAt' | 'reopenCount'>): string | null =>
  (e.status === 'open' && e.reopenedAt ? `Came back after fix${(e.reopenCount ?? 0) > 1 ? ` ×${e.reopenCount}` : ''}` : null);

export function statusLine(e: SiteErrorDetail, when: (iso: string) => string): string {
  if (e.status === 'noise') return `Filtered automatically. Thrown by: ${noiseLabel(e.noiseRule)}. Not our code; counted, not shown under Open.`;
  if (e.status === 'resolved') return `Resolved${e.resolvedAt ? ` ${when(e.resolvedAt)}` : ''}${e.resolvedBy?.name ? ` by ${e.resolvedBy.name}` : ''}${e.resolvedNote ? `: ${e.resolvedNote}` : ''}`;
  if (!e.reopenedAt) return 'Open';
  return `Open. It came back ${when(e.reopenedAt)} after being resolved${(e.reopenCount ?? 0) > 1 ? ` (${e.reopenCount} times)` : ''}.${e.resolvedNote ? ` The fix that did not hold: ${e.resolvedNote}` : ''}`;
}

/** Newest first; the server keeps them oldest first. */
export const latestSamples = (e: Pick<SiteErrorDetail, 'samples'>): SiteErrorSample[] => [...(e.samples ?? [])].reverse();
export const sampleDevice = (s: SiteErrorSample) => [[s.browser, s.os, s.device].filter(Boolean).join(' · ') || 'Unknown browser', s.release ? `deploy ${s.release}` : ''].filter(Boolean).join(' · ');
export const sampleCustomer = (s: SiteErrorSample) => (s.user ? `${s.user.name || 'Signed-in customer'}${s.user.email ? ` (${s.user.email})` : ''}` : 'Not signed in');
export const contextLine = (s: SiteErrorSample) => Object.entries(s.context ?? {}).map(([k, v]) => `${k}: ${String(v)}`).join(' · ');
