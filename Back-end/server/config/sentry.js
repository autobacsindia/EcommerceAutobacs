import * as Sentry from "@sentry/node";
import { nodeProfilingIntegration } from "@sentry/profiling-node";

// P1 conditions: payment failures, auth system errors, and all 5xx server errors.
// These get tagged alert_level=p1 in Sentry so alert rules can target them precisely.
const P1_ERROR_PATTERNS = [
  /payment.*fail/i,
  /razorpay/i,
  /database.*connect/i,
  /mongo.*connect/i,
  /ECONNREFUSED/,
  /auth.*fail/i,
];

function isP1Error(event) {
  if (event.tags?.statusCode >= 500) return true;
  const msg = event.exception?.values?.[0]?.value || '';
  return P1_ERROR_PATTERNS.some(re => re.test(msg));
}

function isValidDsn(value) {
  if (!value || typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.includes('sentry.io');
  } catch {
    return false;
  }
}

// Share of production requests whose timing is sent to Sentry. The plan allows
// 5M spans a month and one request is many spans; at 10% it ran out in 23 days.
export const DEFAULT_TRACES_SAMPLE_RATE = 0.01;

export function resolveTracesSampleRate(env = process.env) {
  // Number('') is 0, so a blank variable must not silently switch tracing off.
  const raw = env.SENTRY_TRACES_SAMPLE_RATE?.trim();
  const rate = raw ? Number(raw) : NaN;
  if (rate >= 0 && rate <= 1) return rate;
  return env.NODE_ENV === 'production' ? DEFAULT_TRACES_SAMPLE_RATE : 1.0;
}

/**
 * Initialize Sentry for error tracking and performance monitoring.
 * In production, a missing or placeholder DSN is a WARN-level issue —
 * errors will still be handled correctly but won't reach your observability layer.
 */
export const initSentry = () => {
  // app.js starts it before anything else loads; server.js calls it again once
  // dotenv has run. A second Sentry.init would register a second client.
  if (Sentry.isInitialized()) return;

  const dsn = process.env.SENTRY_DSN;

  if (!isValidDsn(dsn)) {
    if (process.env.NODE_ENV === 'production') {
      console.warn('[Sentry] WARNING: SENTRY_DSN is missing or invalid in production. Error tracking is disabled.');
    } else {
      console.log('[Sentry] DSN not configured — skipping init (expected in development).');
    }
    return;
  }

  const release = process.env.SENTRY_RELEASE || process.env.npm_package_version;

  const tracesSampleRate = resolveTracesSampleRate();

  Sentry.init({
    dsn,
    release,
    integrations: [
      nodeProfilingIntegration(),
    ],
    tracesSampleRate,
    profilesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    beforeSend(event) {
      // Tag P1 errors so Sentry alert rules can filter on alert_level=p1
      if (isP1Error(event)) {
        event.tags = { ...event.tags, alert_level: 'p1' };
      }
      return event;
    },
  });

  console.log(`[Sentry] ✓ Initialized (env: ${process.env.NODE_ENV}, release: ${release || 'unset'}, tracesSampleRate: ${tracesSampleRate})`);
};

export default Sentry;
