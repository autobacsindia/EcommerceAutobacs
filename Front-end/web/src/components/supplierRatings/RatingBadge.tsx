import { Star } from 'lucide-react';
import { ratingsText, type RatingBand, type SupplierRating } from './api';

const TONE: Record<RatingBand, string> = {
  good: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  mixed: 'bg-amber-50 text-amber-900 border-amber-200',
  poor: 'bg-red-50 text-red-800 border-red-200',
  few: 'bg-gray-50 text-gray-700 border-gray-200',
  none: 'bg-gray-50 text-gray-500 border-gray-200',
};

/**
 * A supplier's rating beside their name, always with how many ratings are behind it, so
 * one good order never looks like a track record. Nothing at all for a viewer the server
 * sent no rating to.
 */
export default function RatingBadge({ rating, label = false }: { rating?: SupplierRating; label?: boolean }) {
  if (!rating) return null;
  const base = `inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium ${TONE[rating.band]}`;
  if (rating.overall == null) return <span className={base}>{rating.bandLabel}</span>;
  return (
    <span className={base}>
      <Star className="h-3 w-3 fill-current" aria-hidden />
      <span className="sr-only">Rated </span>{rating.overall.toFixed(1)}<span className="sr-only"> out of 5,</span>
      <span className="font-normal">· {ratingsText(rating.count)}{label ? ` · ${rating.bandLabel}` : ''}</span>
    </span>
  );
}
