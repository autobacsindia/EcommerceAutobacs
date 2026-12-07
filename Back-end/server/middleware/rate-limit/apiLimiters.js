import { rateLimit } from './core.js';
import { getClientIp } from './clientIp.js';
import { verifyTokenWithRotation } from '../../utils/jwtSecretManager.js';

const logGlobalLimitExceeded = (req, res) => {
  console.warn(
    `[RateLimit] Global API limit exceeded | IP: ${getClientIp(req)} | Path: ${req.path} | ` +
    `UA: ${req.get('user-agent') || 'unknown'}`
  );
  res.status(429).json({
    success: false,
    message: 'Too many requests. Please slow down.'
  });
};

const GLOBAL_WINDOW_MS = 15 * 60 * 1000;
const isProduction = process.env.NODE_ENV === 'production';

/**
 * Site-wide requests per 15 minutes, per signed-in person or (when nobody is
 * signed in) per client address.
 *
 * This is a flood backstop, not the fairness limit: the per-route limiters
 * (300/min browsing, 60/min checkout, strict auth/coupon/search) do that work
 * and are untouched.
 *
 * Sized from production on 2026-12-07. The old 500 was refused all day because
 * (a) every browser arrived as one of three Vercel addresses (see clientIp.js)
 * and (b) the whole staff panel — about 1,050 non-polling requests per 15
 * minutes — sits behind one office connection. Signed-in people now each get
 * their own bucket, so the address bucket only has to hold signed-out visitors:
 * a page costs 10–20 requests, and Indian mobile networks put many phones
 * behind one address. 1,500 is ~1.7 requests a second.
 */
export const GLOBAL_SITE_MAX = 1500;

/**
 * Who a site-wide counter belongs to: `user:<id>` for a valid sign-in, else the
 * client address.
 *
 * This limiter runs before the auth middleware, so `req.user` is not set yet.
 * The id is taken from the access token only after its signature and expiry
 * verify — an unsigned, expired or made-up token earns nothing and falls back
 * to the address, so nobody can mint themselves fresh buckets. No database
 * lookup: a revoked session keeps its bucket until the token expires, which
 * only affects counting, never access (auth still rejects it).
 *
 * @param {import('express').Request} req
 * @returns {string}
 */
export const globalIdentity = (req) => {
  const userId = verifiedUserId(req);
  return userId ? `user:${userId}` : getClientIp(req);
};

const OBJECT_ID = /^[0-9a-f]{24}$/i;

function verifiedUserId(req) {
  const header = req.headers?.authorization;
  const token =
    req.cookies?.accessToken ||
    (typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null);
  // Cheap shape check first: garbage must not cost a signature check or a log line.
  if (typeof token !== 'string' || token.length > 4096 || token.split('.').length !== 3) return null;

  try {
    const id = String(verifyTokenWithRotation(token, { algorithms: ['HS256'] })?.id ?? '');
    return OBJECT_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * Read-only endpoints the staff panel calls by timer, not because a person did
 * anything. Paths are relative to the `/api/v1` mount.
 *
 * They have their own bucket because one office shares one IP: each open panel
 * tab spends about 75 of the 500 site-wide requests per 15 minutes on these two
 * calls alone, so a handful of tabs used to exhaust the bucket, and then every
 * page — products and checkout included — returned 429 for the whole office.
 */
const BACKGROUND_POLL_PATHS = new Set(['/notifications/summary', '/chat/channels']);

export const isBackgroundPoll = (req) =>
  req.method === 'GET' && BACKGROUND_POLL_PATHS.has(req.path);

export const createGlobalApiRateLimit = (siteLimiter, pollLimiter) =>
  Object.assign(
    (req, res, next) => (isBackgroundPoll(req) ? pollLimiter : siteLimiter)(req, res, next),
    { keyGenerator: siteLimiter.keyGenerator },
  );

export const globalApiRateLimit = createGlobalApiRateLimit(
  rateLimit({
    windowMs: GLOBAL_WINDOW_MS,
    max: isProduction ? GLOBAL_SITE_MAX : 10000,
    message: 'Too many requests. Please slow down.',
    keyGenerator: (req) => `rate_limit:global:${globalIdentity(req)}`,
    handler: logGlobalLimitExceeded,
  }),
  rateLimit({
    windowMs: GLOBAL_WINDOW_MS,
    // Background polls of one person's open panel tabs (or of one address when
    // signed out).
    max: isProduction ? 3000 : 10000,
    message: 'Too many requests. Please slow down.',
    keyGenerator: (req) => `rate_limit:global-poll:${globalIdentity(req)}`,
    handler: logGlobalLimitExceeded,
  }),
);

export const apiRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200
});

export const frequentAccessRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 500,
  message: 'Too many requests, please try again later'
});

export const healthCheckRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  message: {
    success: false,
    error: 'Too many health check requests',
    message: 'Please reduce health check frequency'
  }
});

export const metricsRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  message: {
    success: false,
    error: 'Too many metrics requests',
    message: 'Please reduce metrics polling frequency'
  }
});
