import { AlertTriangle } from 'lucide-react';
import type { CartPriceChange } from '@/lib/checkout/quoteLines';

/**
 * "Price changed from ₹X to ₹Y" for a cart line whose catalogue price moved after it
 * was added. Both figures and the decision to show it come from the server
 * (`cart.items[].priceChange`); this only prints them. Renders nothing otherwise.
 */
export default function PriceChangeNotice({
  change,
  formatMoney,
  className = '',
}: {
  change?: CartPriceChange | null;
  formatMoney: (n: number) => string;
  className?: string;
}) {
  if (!change) return null;
  return (
    <p
      role="status"
      data-testid="price-change-notice"
      className={`flex items-start gap-1.5 text-xs font-display text-orange-700 bg-orange-500/10 border border-orange-500/30 rounded-md px-2 py-1 ${className}`}
    >
      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
      <span>
        Price changed from {formatMoney(change.from)} to {formatMoney(change.to)} since you added this item.
      </span>
    </p>
  );
}
