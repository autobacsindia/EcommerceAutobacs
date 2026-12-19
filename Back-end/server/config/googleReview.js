/**
 * Our Google Business Profile "write a review" link: the ONE place it is set.
 *
 *   GOOGLE_REVIEW_URL (Railway) — e.g. https://g.page/r/<id>/review or
 *   https://search.google.com/local/writereview?placeid=<id>
 *
 * Read by the WhatsApp review request (services/reviewAskService.js) and handed to the
 * storefront in GET /reviews/testimonials (`googleReviewUrl`), which the home page's
 * "Review us on Google" button reads. Unset, or not a Google link → null, and every
 * caller simply leaves the Google part out. A guessed or mistyped link would send
 * customers to another business's page, so anything that is not https on a Google
 * host is refused (with one warning per process), never "fixed up".
 */

const GOOGLE_HOSTS = new Set([
  'g.page',
  'goo.gl',
  'maps.app.goo.gl',
  'g.co',
  'google.com',
  'www.google.com',
  'search.google.com',
  'maps.google.com',
  'business.google.com',
]);
const MAX_LENGTH = 500;

let warnedFor = null;

/** The configured Google review link, or null when unset or not a Google https link. */
export function getGoogleReviewUrl() {
  const raw = String(process.env.GOOGLE_REVIEW_URL || '').trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    url = null;
  }
  const ok = url && raw.length <= MAX_LENGTH && url.protocol === 'https:' && GOOGLE_HOSTS.has(url.hostname.toLowerCase());
  if (!ok) {
    if (warnedFor !== raw) {
      warnedFor = raw;
      console.warn('[GoogleReview] GOOGLE_REVIEW_URL is not an https Google link — the Google review part is left out');
    }
    return null;
  }
  return url.toString();
}

export default { getGoogleReviewUrl };
