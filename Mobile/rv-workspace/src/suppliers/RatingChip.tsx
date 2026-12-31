/** A supplier's rating beside their name, always with how many ratings are behind it. Nothing when the server sent none. */
import { ratingText, type RatingBand, type SupplierRating } from '../api/supplierFeedback';
import { Chip } from '../ui';

const TONE = { good: 'ok', mixed: 'warn', poor: 'bad', few: 'grey', none: 'grey' } as const satisfies Record<RatingBand, string>;

export function RatingChip({ rating }: { rating?: SupplierRating | null }) {
  return rating ? <Chip label={ratingText(rating)} tone={TONE[rating.band]} icon={rating.overall == null ? undefined : 'star'} /> : null;
}
