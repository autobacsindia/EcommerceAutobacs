import { rupees } from '@/components/staff/sales/types';

/**
 * The money to collect on one order, as the SERVER worked it out
 * (Back-end utils/extraCharge.js orderCollection). The screens never add money
 * themselves: they only lay these figures out.
 */
export interface OrderCollection {
  orderTotal: number;
  /** Product price changes the customer paid: part of the order's price now (not an "extra"). */
  priceChange?: number;
  /** The order total at today's price = orderTotal + priceChange. */
  orderTotalNow?: number;
  /** Extras other than price changes (delivery, packing, other, approved extras). */
  otherExtrasAdded?: number;
  gatewayOffer: number;
  extrasAdded: number;
  extrasPaid: number;
  extrasUnpaid: number;
  extrasAwaitingAccounts: number;
  totalToCollect: number;
  orderPaid: number;
  paidSoFar: number;
  balanceDue: number;
}

/** A list row's short form; `null` when the order has no extras. */
export interface RowExtras {
  added: number;
  paid: number;
  unpaid: number;
  awaitingAccounts: number;
  totalToCollect: number;
  balanceDue: number;
}

function Cell({ label, value, hint, tone = 'text-gray-900', strong }: { label: string; value: number; hint?: string; tone?: string; strong?: boolean }) {
  return (
    <div className={strong ? 'rounded-lg bg-gray-50 px-2 py-1 -mx-2 -my-1' : undefined}>
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`text-lg font-bold ${tone}`}>{rupees(value)}</p>
      {hint && <p className="text-xs text-gray-500">{hint}</p>}
    </div>
  );
}

/**
 * The order header: original order + extras = total to collect, paid so far,
 * balance due. An order with no extras shows just its own three figures.
 */
export function OrderCollectionBox({ c }: { c: OrderCollection }) {
  // A price change is shown inside the order total, not as an extra charge.
  const priceChange = c.priceChange ?? 0;
  const orderNow = c.orderTotalNow ?? c.orderTotal;
  const otherExtras = c.otherExtrasAdded ?? c.extrasAdded;
  const hasExtras = otherExtras > 0 || c.extrasAwaitingAccounts > 0;
  const pct = c.totalToCollect > 0 ? Math.min(100, Math.round((c.paidSoFar / c.totalToCollect) * 100)) : 0;
  const extraHint = [
    c.extrasUnpaid > 0 ? `${rupees(c.extrasUnpaid)} not paid yet` : '',
    c.extrasAwaitingAccounts > 0 ? `${rupees(c.extrasAwaitingAccounts)} waiting for Accounts` : '',
  ].filter(Boolean).join(' · ');
  return (
    <div>
      <div className={`grid gap-4 text-sm ${hasExtras ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-3'}`}>
        <Cell
          label={hasExtras ? 'Original order' : 'Order total'}
          value={orderNow}
          hint={[
            priceChange > 0 ? `incl. ${rupees(priceChange)} price change` : '',
            c.gatewayOffer > 0 ? `− ${rupees(c.gatewayOffer)} card offer` : '',
          ].filter(Boolean).join(' · ') || undefined}
        />
        {hasExtras && <Cell label="+ Extra charges" value={otherExtras} hint={extraHint || undefined} />}
        {hasExtras && <Cell label="= Total to collect" value={c.totalToCollect} strong />}
        <Cell label="Paid so far" value={c.paidSoFar} tone="text-green-700" />
        <Cell label="Balance due" value={c.balanceDue} tone={c.balanceDue > 0 ? 'text-red-700' : 'text-gray-900'} />
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Paid so far">
        <div className="h-full bg-green-600 transition-all" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** A list row's amount: the total to collect, with the extra named under it. */
export function RowAmount({ totalAmount, extras, className = '' }: { totalAmount: number; extras?: RowExtras | null; className?: string }) {
  const shown = extras && extras.added > 0 ? extras.totalToCollect : totalAmount;
  return (
    <span className={`text-right ${className}`}>
      <span className="block text-sm font-bold text-gray-900">{rupees(shown)}</span>
      {extras && extras.added > 0 && (
        <span className="block text-[11px] font-medium text-indigo-700">
          incl. {rupees(extras.added)} extra{extras.unpaid > 0 ? ` · ${rupees(extras.unpaid)} due` : ''}
        </span>
      )}
      {extras && !extras.added && extras.awaitingAccounts > 0 && (
        <span className="block text-[11px] font-medium text-amber-700">+{rupees(extras.awaitingAccounts)} extra asked</span>
      )}
    </span>
  );
}
