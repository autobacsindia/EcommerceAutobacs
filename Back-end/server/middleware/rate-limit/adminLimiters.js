import { rateLimit } from './core.js';
import { getClientIp } from './clientIp.js';

export const adminRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 120,
  message: 'Too many admin requests. Please slow down.',
  keyGenerator: (req) => `rate_limit:admin:${req.user?.id}`
});

export const adminRouteRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: 'Too many admin requests. Please slow down.',
  keyGenerator: (req) => `rate_limit:admin:${req.user?.id || getClientIp(req)}`,
  handler: (req, res) => {
    console.warn(
      `[RateLimit] Admin route limit exceeded | User: ${req.user?.id || 'unknown'} | IP: ${getClientIp(req)} | ` +
      `Path: ${req.path} | UA: ${req.get('user-agent') || 'unknown'}`
    );
    res.status(429).json({
      success: false,
      message: 'Too many admin requests. Please slow down.'
    });
  }
});

// Order export (GET /staff/orders/export): each one walks up to a year of orders,
// so a person gets a handful per ten minutes — enough to retry and to try both
// formats, not enough to hammer the database. Keyed per person (runs after
// `protect`); the real client IP is the fallback, never req.ip.
export const orderExportRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  message: 'Too many exports in a short time. Please wait a few minutes and try again.',
  keyGenerator: (req) => `rate_limit:order-export:${req.user?.id || getClientIp(req)}`,
});
