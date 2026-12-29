import { rateLimit } from './core.js';
import { getClientIp } from './clientIp.js';

export const publicBrowsingRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: process.env.NODE_ENV === 'development' ? 1000 : 300,
  burst: process.env.NODE_ENV === 'development' ? 200 : 100,
  message: 'Too many requests. Please slow down.',
  keyGenerator: (req) => `rate_limit:public:${getClientIp(req)}`
});

// GET /payment-config/razorpay — read once per storefront session (the client caches
// it) and edge-cacheable, so real traffic barely reaches the origin. Keyed on
// the real client IP (getClientIp): behind Cloudflare req.ip is the edge, which would put every
// shopper in one bucket.
export const paymentConfigRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: process.env.NODE_ENV === 'development' ? 1000 : 120,
  burst: 40,
  message: 'Too many requests. Please slow down.',
  keyGenerator: (req) =>
    `rate_limit:payment-config:${getClientIp(req)}`
});

export const authenticatedUserRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 600,
  burst: 200,
  message: 'Too many requests. Please slow down.',
  keyGenerator: (req) => `rate_limit:user:${req.user?.id || getClientIp(req)}`
});

export const checkoutRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 60,
  burst: 20,
  message: 'Too many checkout requests. Please slow down to prevent duplicate orders.',
  keyGenerator: (req) => `rate_limit:checkout:${req.user?.id || getClientIp(req)}`
});

export const returnsRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 15,
  message: 'Too many return requests. Please slow down.',
  keyGenerator: (req) => `rate_limit:returns:${req.user?.id || getClientIp(req)}`,
  handler: (req, res) => {
    console.warn(
      `[RateLimit] /returns blocked | IP: ${getClientIp(req)} | user: ${req.user?.id || 'unauthenticated'} | ` +
      `UA: ${req.get('user-agent') || 'unknown'}`
    );
    res.status(429).json({
      success: false,
      message: 'Too many return requests. Please slow down.',
      rateLimitInfo: { retryAfter: 60, type: 'returns' }
    });
  }
});

/**
 * A counter of its own per form. Without a keyGenerator the core falls back to the
 * bare visitor id/IP, so every such limiter shares ONE counter: ten contact-form
 * calls also used up the 5 consultation calls and the 20 support messages, and a
 * careers applicant who retried a failed video upload was refused.
 */
const ownBucket = (name) => (req) => `rate_limit:${name}:${req.user?.id || getClientIp(req)}`;

export const wishlistRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,
  message: 'Too many wishlist requests, please try again later',
  keyGenerator: ownBucket('wishlist')
});

export const contactFormRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: 'Too many contact form submissions. Please wait before trying again.',
  keyGenerator: ownBucket('contact')
});

/**
 * Careers applications. Each has its own counter, because one attempt makes up to
 * three calls (upload permission, submit, clean-up) and applicants send two videos
 * over mobile data, where uploads drop and are retried. Counting them together, and
 * together with the contact form, refused people after a few honest tries.
 */
export const careersUploadRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: 'Too many upload attempts. Please wait an hour and try again.',
  keyGenerator: ownBucket('careers-upload')
});

export const careersSubmitRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: 'Too many applications from this connection. Please wait an hour and try again.',
  keyGenerator: ownBucket('careers-submit')
});

export const careersCleanupRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: 'Too many requests. Please wait before trying again.',
  keyGenerator: ownBucket('careers-cleanup')
});

/**
 * Partnership applications (POST /partnership). A business applies once, maybe
 * twice to fix a typo, so 5 an hour per visitor is generous for people and tight
 * for a script. Keyed on the REAL client IP (getClientIp → cf-connecting-ip /
 * the storefront-forwarded visitor), never req.ip, which behind Cloudflare is the
 * edge and would put every applicant in one bucket.
 */
export const partnershipRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: 'Too many applications from this connection. Please wait an hour, or call us instead.',
  keyGenerator: (req) => `rate_limit:partnership:${getClientIp(req)}`
});

export const consultationRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: 'Too many consultation requests. Please wait before trying again.',
  keyGenerator: ownBucket('consultation')
});

/**
 * Support ticket creation and customer replies.
 *
 * Higher than the contact-form limit because this also covers replies on an
 * existing conversation — a customer working through a problem legitimately
 * sends several messages in a session, and rate-limiting someone mid-complaint
 * is its own support incident. Abuse of ticket CREATION specifically is bounded
 * further by the per-ticket outbound loop guard, which caps how much mail any
 * one thread can generate regardless of how many requests arrive.
 */
export const supportSubmitRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: 'Too many support messages. Please wait before sending another.',
  keyGenerator: ownBucket('support')
});

/**
 * Spin-to-Win: the wheel click.
 *
 * Deliberately keyed on the REAL client IP (getClientIp), not `req.ip`. Behind Cloudflare `req.ip` is
 * the edge, so every customer in the country shares one bucket and the limiter silently
 * does nothing — a house landmine this repo has already documented. The user id comes
 * first when present; the IP is the fallback that actually has to work.
 *
 * The limit is generous because the endpoint is idempotent (a repeat spin returns the
 * same prize, it does not consume more stock). This exists to stop scripted enumeration
 * of order ids, not to police an impatient customer double-clicking.
 */
export const spinRateLimit = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 20,
  message: 'Too many spin requests. Please slow down.',
  keyGenerator: (req) =>
    `rate_limit:spin:${req.user?.id || getClientIp(req)}`,
});

/**
 * Anonymous staff survey submit (routes/surveys.js). Higher than the contact form
 * on purpose: staff answer from the same office Wi-Fi, so many honest replies
 * share one public IP. One-reply-per-phone is enforced by the survey itself;
 * this only stops a script flooding the endpoint. The counter lives in Redis
 * and expires with the window — the IP is never stored with an answer.
 */
export const surveySubmitRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: process.env.NODE_ENV === 'development' ? 1000 : 60,
  message: 'Too many survey replies from this network. Please try again in a while.',
  keyGenerator: (req) => `rate_limit:survey:${getClientIp(req)}`
});

export const qrCouponCreateRateLimit = rateLimit({
  // POST /qr-offers/:slug/coupons. Not tighter: phones on one mobile network or one event
  // Wi-Fi share an address. One coupon per email is the real limit. A refusal says
  // the email was used, so this also caps how many addresses one network can check.
  windowMs: 10 * 60 * 1000,
  max: process.env.NODE_ENV === 'development' ? 1000 : 20,
  message: 'Too many tries from this network. Please wait a few minutes.',
  keyGenerator: (req) => `rate_limit:qr-coupon:${getClientIp(req)}`
});

// PUT /cart/coupon. QR codes are short, so slow down anyone trying many of them.
export const couponApplyRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: process.env.NODE_ENV === 'development' ? 1000 : 60,
  message: 'Too many coupon tries. Please wait a few minutes.',
  keyGenerator: (req) => `rate_limit:coupon-apply:${getClientIp(req)}`
});

// POST /staff/sales-coupons — a GTM salesperson making a one-time coupon. The service
// also caps 10 per person per 24 hours; this stops a burst from one device first.
// Keyed on the REAL client IP (cf-connecting-ip), never req.ip (Cloudflare's edge).
export const salesCouponCreateRateLimit = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  message: 'Too many coupons made from this device. Please wait a few minutes.',
  keyGenerator: (req) => `rate_limit:sales-coupon:${getClientIp(req)}`
});
