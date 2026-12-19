/**
 * Product reviews: read the approved ones, and send the customer's own.
 * A new review is held for the team's approval, so it does not appear at once.
 */
import { api } from './client';
import {
  REVIEWS_PAGE_SIZE, reviewBody, reviewSortParams, toReview, toSummary, type Review, type ReviewForm, type ReviewSort, type ReviewSummary,
} from '../reviews/rules';

export async function fetchReviewSummary(productId: string, signal?: AbortSignal): Promise<ReviewSummary> {
  const res = await api.get<{ summary?: Record<string, unknown> }>(`/reviews/products/${encodeURIComponent(productId)}/summary`, signal);
  return toSummary(res.summary);
}

export interface ReviewPage {
  reviews: Review[];
  page: number;
  hasNext: boolean;
}

/** One bounded page of approved reviews, in the chosen order (newest first by default). */
export async function fetchReviews(productId: string, page: number, signal?: AbortSignal, sort: ReviewSort = 'newest'): Promise<ReviewPage> {
  const { sortBy, order } = reviewSortParams(sort);
  const res = await api.get<{ reviews?: Record<string, unknown>[]; pagination?: { hasNext?: boolean } }>(
    `/reviews/products/${encodeURIComponent(productId)}?page=${page}&limit=${REVIEWS_PAGE_SIZE}&sortBy=${sortBy}&order=${order}`,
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

/** "Helpful" vote. Returns the server's new count. Signed-in customers only. */
export async function markHelpful(reviewId: string): Promise<number | null> {
  const res = await api.post<{ helpfulCount?: number }>(`/reviews/${encodeURIComponent(reviewId)}/helpful`);
  return typeof res.helpfulCount === 'number' ? res.helpfulCount : null;
}

/**
 * Edit your own review. The server checks it is yours and sends it back for the
 * team's approval, so it leaves the public list until approved again. Photos are
 * left as they are (not sent).
 */
export async function updateReview(reviewId: string, form: ReviewForm): Promise<void> {
  await api.put(`/reviews/${encodeURIComponent(reviewId)}`, reviewBody(form));
}

/** Delete your own review (the server checks it is yours). */
export async function deleteReview(reviewId: string): Promise<void> {
  await api.del(`/reviews/${encodeURIComponent(reviewId)}`);
}
