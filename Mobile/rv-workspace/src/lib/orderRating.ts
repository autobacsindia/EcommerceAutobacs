/** The customer's rating of our team on one order (RV web orderRating/PanelOrderRating). Pure, tested in tests/orderRating.test.ts. */
import type { OrderRating } from '../api/sales';
import { formatWhen } from './dates';

const SOURCE: Record<string, string> = { link: 'from the email link', account: 'from their account', 'salesperson-link': 'from the WhatsApp link' };

export type RatingView = 'hidden' | 'rating' | 'share' | 'rated' | 'none';
/** A salesman with nothing to do here (a website order, or not delivered yet) sees nothing; a head or the admin sees "Not rated yet". */
export function ratingView(d: OrderRating, manager: boolean): RatingView {
  if (d.rating) return 'rating';
  if (d.canShareLink) return 'share';
  if (d.rated) return 'rated';
  return manager ? 'none' : 'hidden';
}

export const ratingFrom = (r: NonNullable<OrderRating['rating']>): string => [
  formatWhen(r.createdAt),
  `${SOURCE[r.source] ?? ''}${r.sentBy ? ` sent by ${r.sentBy.name}` : ''}`.trim(),
  r.editCount > 0 ? `changed ${r.editCount} time${r.editCount === 1 ? '' : 's'}` : '',
].filter(Boolean).join(' · ');
