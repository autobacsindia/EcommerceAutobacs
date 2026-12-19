/**
 * Product reviews: read the approved ones, and send the customer's own.
 * A new review is held for the team's approval, so it does not appear at once.
 */
import { api } from './client';
import { plainText, REVIEWS_PAGE_SIZE, reviewBody, toReview, toSummary, type Review, type ReviewForm, type ReviewSummary } from '../reviews/rules';

export async function fetchReviewSummary(productId: string, signal?: AbortSignal): Promise<ReviewSummary> {
  const res = await api.get<{ summary?: Record<string, unknown> }>(`/reviews/products/${encodeURIComponent(productId)}/summary`, signal);
  return toSummary(res.summary);
}

export interface ReviewPage {
  reviews: Review[];
  page: number;
  hasNext: boolean;
}

/** One bounded page of approved reviews, newest first. */
export async function fetchReviews(productId: string, page: number, signal?: AbortSignal): Promise<ReviewPage> {
  const res = await api.get<{ reviews?: Record<string, unknown>[]; pagination?: { hasNext?: boolean } }>(
    `/reviews/products/${encodeURIComponent(productId)}?page=${page}&limit=${REVIEWS_PAGE_SIZE}&sortBy=createdAt&order=desc`,
    signal,
  );
  return {
    reviews: (res.reviews ?? []).map(toReview).filter((r): r is Review => r !== null),
    page,
    hasNext: res.pagination?.hasNext === true,
  };
}

/** Send a review. The server refuses a second one for the same product, with its own message. */
export async function submitReview(productId: string, form: ReviewForm): Promise<void> {
  await api.post(`/reviews/products/${encodeURIComponent(productId)}`, reviewBody(form));
}

// ── the customer's own reviews (profile "My reviews") ────────────────────────

export interface MyReview {
  id: string;
  rating: number;
  title: string;
  comment: string;
  /** Shown on the product page only once our team has approved it. */
  approved: boolean;
  createdAt: string;
  product: { id: string; name: string; slug: string; image: string } | null;
}

const toMyReview = (r: Record<string, unknown>): MyReview | null => {
  const id = typeof r.id === 'string' ? r.id : typeof r._id === 'string' ? r._id : '';
  if (!id) return null;
  const p = r.product && typeof r.product === 'object' ? (r.product as Record<string, unknown>) : null;
  const img = p?.image && typeof p.image === 'object' ? (p.image as { url?: unknown }).url : p?.image;
  return {
    id,
    rating: typeof r.rating === 'number' ? r.rating : 0,
    title: plainText(r.title),
    comment: plainText(r.comment),
    approved: r.isApproved === true,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
    product: p && typeof p.id === 'string'
      ? { id: p.id, name: typeof p.name === 'string' ? p.name : 'Product', slug: typeof p.slug === 'string' ? p.slug : '', image: typeof img === 'string' ? img : '' }
      : null,
  };
};

export const MY_REVIEWS_PAGE = 10;

/** One page of the customer's own reviews, newest first (GET /reviews/user). */
export async function fetchMyReviews(page: number, signal?: AbortSignal): Promise<{ reviews: MyReview[]; hasNext: boolean }> {
  const res = await api.get<{ reviews?: Record<string, unknown>[]; pagination?: { hasNext?: boolean } }>(
    `/reviews/user?page=${page}&limit=${MY_REVIEWS_PAGE}&sortBy=createdAt&order=desc`,
    signal,
  );
  return {
    reviews: (res.reviews ?? []).map(toMyReview).filter((r): r is MyReview => r !== null),
    hasNext: res.pagination?.hasNext === true,
  };
}

/** Edit one of the customer's own reviews. The server sends it back for approval. */
export async function updateMyReview(id: string, form: ReviewForm): Promise<void> {
  // Title always sent (the server overwrites it), so clearing it really clears it.
  await api.put(`/reviews/${encodeURIComponent(id)}`, { ...reviewBody(form), title: form.title.trim() });
}
