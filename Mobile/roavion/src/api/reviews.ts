/**
 * Product reviews: read the approved ones, and send the customer's own.
 * A new review is held for the team's approval, so it does not appear at once.
 */
import { api } from './client';
import { REVIEWS_PAGE_SIZE, reviewBody, toReview, toSummary, type Review, type ReviewForm, type ReviewSummary } from '../reviews/rules';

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
