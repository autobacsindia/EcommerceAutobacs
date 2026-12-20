/**
 * "How was your experience with our team?" on a delivered order — the website's
 * OrderServiceRatingCard. GET/POST /order-ratings/mine/:orderId. Pure parts only.
 * The server decides whether the order can be rated and until when it can be changed.
 */

export const RATING_COMMENT_MAX = 500;
export const STAR_LABELS = ['', 'Poor', 'Not great', 'Okay', 'Good', 'Excellent'] as const;

export interface ServiceRating {
  stars: number;
  comment: string;
  updatedAt: string;
  editableUntil: string;
  locked: boolean;
}

export interface ServiceRatingState {
  rateable: boolean;
  rating: ServiceRating | null;
}

export function toRatingState(res: unknown): ServiceRatingState {
  const r = (res && typeof res === 'object' ? res : {}) as { rateable?: unknown; rating?: unknown };
  const raw = r.rating && typeof r.rating === 'object' ? (r.rating as Record<string, unknown>) : null;
  const stars = typeof raw?.stars === 'number' ? Math.round(raw.stars) : 0;
  return {
    rateable: r.rateable === true,
    rating: raw && stars >= 1 && stars <= 5
      ? {
          stars,
          comment: typeof raw.comment === 'string' ? raw.comment : '',
          updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : typeof raw.createdAt === 'string' ? raw.createdAt : '',
          editableUntil: typeof raw.editableUntil === 'string' ? raw.editableUntil : '',
          locked: raw.locked === true,
        }
      : null,
  };
}

/** Only a delivered order is asked about (the server refuses the rest too). */
export const ratingWanted = (status: string) => (status ?? '').toLowerCase() === 'delivered';

/** "You can change it until 18 Nov." / "Your rating is saved. Thank you!" */
export function ratingEditNote(r: Pick<ServiceRating, 'locked' | 'editableUntil'>): string {
  if (r.locked) return 'Your rating is saved. Thank you!';
  const t = new Date(r.editableUntil);
  if (!r.editableUntil || Number.isNaN(t.getTime())) return 'You can still change it.';
  return `You can change it until ${t.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}.`;
}

/** What is sent. Stars must be 1–5; the comment is trimmed and capped. */
export function ratingBody(stars: number, comment: string): { stars: number; comment: string } | null {
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) return null;
  return { stars, comment: comment.trim().slice(0, RATING_COMMENT_MAX) };
}
