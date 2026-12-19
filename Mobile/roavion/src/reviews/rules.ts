/**
 * Product reviews, display and form side.
 *
 * The SERVER owns reviews: it stores them, marks a verified purchase from the
 * customer's own delivered orders, and holds every new review for the team's
 * approval before anyone else sees it (routes/reviews.js). These helpers shape
 * what comes back and stop a form the server would refuse.
 *
 * Pure functions, no React, so they are unit-tested.
 */

export const REVIEW_COMMENT_MIN = 10;
export const REVIEW_COMMENT_MAX = 1000;
export const REVIEW_TITLE_MAX = 100;
/** Reviews fetched per request (the server caps the page itself). */
export const REVIEWS_PAGE_SIZE = 10;
/** Reviews shown on the product page before "See all". */
export const REVIEWS_PREVIEW = 3;

export interface Review {
  id: string;
  author: string;
  rating: number;
  title: string;
  comment: string;
  images: string[];
  verified: boolean;
  createdAt: string;
  /** The author's account id, or null for imported/manual reviews (nobody can edit those). */
  userId: string | null;
  /** "Helpful" votes, as counted by the server. */
  helpful: number;
}

export interface ReviewSummary {
  average: number;
  total: number;
  /** Count per star, index 0 = 5 stars … index 4 = 1 star. */
  counts: [number, number, number, number, number];
}

type Raw = Record<string, any>;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const stars = (v: unknown) => Math.max(0, Math.min(5, Math.round(num(v))));

/** Strip tags and decode the few entities the server's sanitiser leaves behind. */
export function plainText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function toReview(raw: Raw | null | undefined): Review | null {
  const id = raw?.id ?? raw?._id;
  if (!id) return null;
  const images = Array.isArray(raw?.images) ? raw.images : [];
  return {
    id: String(id),
    author: plainText(raw?.user?.name) || 'Customer',
    rating: stars(raw?.rating),
    title: plainText(raw?.title),
    comment: plainText(raw?.comment),
    images: images
      .map((i: unknown) => (typeof i === 'string' ? i : (i as Raw | null)?.url))
      .filter((u: unknown): u is string => typeof u === 'string' && /^https:\/\//.test(u)),
    verified: raw?.isVerifiedPurchase === true,
    createdAt: typeof raw?.createdAt === 'string' ? raw.createdAt : '',
    userId: raw?.user?.id ? String(raw.user.id) : null,
    helpful: Math.max(0, Math.floor(num(raw?.helpfulCount))),
  };
}

/** Only the author may edit or delete, and only a review tied to an account. */
export function isOwnReview(review: Pick<Review, 'userId'>, customerId: string | null | undefined): boolean {
  return !!customerId && !!review.userId && review.userId === customerId;
}

/** The website's "Sort by" choices, done by the SERVER so every page is in order. */
export const REVIEW_SORTS = [
  { key: 'newest', label: 'Newest', sortBy: 'createdAt', order: 'desc' },
  { key: 'oldest', label: 'Oldest', sortBy: 'createdAt', order: 'asc' },
  { key: 'highest', label: 'Highest rated', sortBy: 'rating', order: 'desc' },
  { key: 'lowest', label: 'Lowest rated', sortBy: 'rating', order: 'asc' },
  { key: 'helpful', label: 'Most helpful', sortBy: 'helpfulCount', order: 'desc' },
] as const;

export type ReviewSort = (typeof REVIEW_SORTS)[number]['key'];

/** Query params for a sort; anything unknown is newest first. */
export function reviewSortParams(key: string | null | undefined): { sortBy: string; order: string } {
  const s = REVIEW_SORTS.find((x) => x.key === key) ?? REVIEW_SORTS[0];
  return { sortBy: s.sortBy, order: s.order };
}

/** The edit form, filled from the review being edited. */
export function formFromReview(review: Pick<Review, 'rating' | 'title' | 'comment'>): ReviewForm {
  return { rating: review.rating, title: review.title, comment: review.comment };
}

export function toSummary(raw: Raw | null | undefined): ReviewSummary {
  const d = (raw?.ratingDistribution ?? {}) as Raw;
  const counts = [5, 4, 3, 2, 1].map((n) => Math.max(0, Math.floor(num(d[String(n)])))) as ReviewSummary['counts'];
  return {
    average: Math.max(0, Math.min(5, num(raw?.averageRating))),
    total: Math.max(0, Math.floor(num(raw?.totalReviews))),
    counts,
  };
}

/** The bars beside the average: one per star, 5 first, with its share of all reviews. */
export function distributionBars(s: ReviewSummary): { stars: number; count: number; fraction: number }[] {
  return s.counts.map((count, i) => ({ stars: 5 - i, count, fraction: s.total > 0 ? Math.min(1, count / s.total) : 0 }));
}

/** "12 Mar 2026", or '' when the date is missing or unreadable. */
export function reviewDate(iso: string): string {
  const t = iso ? new Date(iso) : null;
  if (!t || Number.isNaN(t.getTime())) return '';
  return t.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

export interface ReviewForm {
  rating: number;
  title: string;
  comment: string;
}

export const EMPTY_REVIEW: ReviewForm = { rating: 0, title: '', comment: '' };

/** Why the review cannot be sent yet, or '' when it can. Same limits as the server. */
export function reviewFormProblem(form: ReviewForm): string {
  if (!Number.isInteger(form.rating) || form.rating < 1 || form.rating > 5) return 'Tap a star to rate this product.';
  if (form.title.trim().length > REVIEW_TITLE_MAX) return `The title can be up to ${REVIEW_TITLE_MAX} characters.`;
  const comment = form.comment.trim();
  if (comment.length < REVIEW_COMMENT_MIN) return `Tell us a little more (at least ${REVIEW_COMMENT_MIN} characters).`;
  if (comment.length > REVIEW_COMMENT_MAX) return `The review can be up to ${REVIEW_COMMENT_MAX} characters.`;
  return '';
}

/** Body for POST /reviews/products/:id. An empty title is left out, not sent as "". */
export function reviewBody(form: ReviewForm): Record<string, unknown> {
  const title = form.title.trim();
  return { rating: form.rating, comment: form.comment.trim(), ...(title ? { title } : {}) };
}

/** Join pages into one list without repeating a review that moved between pages. */
export function mergeReviewPages(pages: Review[][]): Review[] {
  const seen = new Set<string>();
  const out: Review[] = [];
  for (const page of pages) {
    for (const r of page) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      out.push(r);
    }
  }
  return out;
}

export const RATING_WORDS = ['', 'Poor', 'Not great', 'Okay', 'Good', 'Excellent'] as const;
