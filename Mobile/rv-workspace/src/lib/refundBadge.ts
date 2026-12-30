/**
 * The refund mark on an order row: RV web lib/refundBadge.ts, same rules. The
 * statuses are the server's; nothing here works out money. A whole-order refund
 * is in `refundDetails`; an order cancelled item by item has it on each
 * cancellation. Tested in tests/marketingOrders.test.ts.
 */
export type RefundBadge = { label: string; tone: 'ok' | 'info' | 'bad' | 'warn' };
export type RefundBadgeOrder = {
  status: string;
  paymentStatus?: string;
  refundDetails?: { status?: string } | null;
  items?: { _id?: string; quantity?: number }[];
  cancellations?: { lines?: { itemId: string; quantity: number }[]; refund?: { status?: string } | null }[];
};

const BADGE = {
  refunded: { label: 'Refunded', tone: 'ok' },
  processing: { label: 'Refunding', tone: 'info' },
  failed: { label: 'Refund failed', tone: 'bad' },
  due: { label: 'Refund due', tone: 'warn' },
} as const;

/** Units nobody cancelled one by one: a cancelled, paid order with some still owes for them. */
function hasUnrecordedUnits(o: RefundBadgeOrder): boolean {
  const gone = new Map<string, number>();
  for (const c of o.cancellations ?? []) for (const l of c.lines ?? []) gone.set(String(l.itemId), (gone.get(String(l.itemId)) ?? 0) + (l.quantity || 0));
  return (o.items ?? []).some((i) => (i.quantity ?? 0) - (gone.get(String(i._id)) ?? 0) > 0);
}

export function refundBadge(o: RefundBadgeOrder): RefundBadge | null {
  const whole = o.refundDetails?.status;
  if (o.cancellations?.length && !whole) {
    const each = o.cancellations.map((c) => c.refund?.status).filter((s): s is string => !!s && s !== 'not_applicable');
    if (each.includes('failed')) return BADGE.failed;
    if (each.includes('pending') || (o.status === 'cancelled' && o.paymentStatus === 'paid' && hasUnrecordedUnits(o))) return BADGE.due;
    if (each.includes('processing')) return BADGE.processing;
    return each.length && each.every((s) => s === 'completed') ? BADGE.refunded : null;
  }
  if (o.paymentStatus === 'refunded' || whole === 'completed') return BADGE.refunded;
  if (whole === 'processing') return BADGE.processing;
  if (whole === 'failed') return BADGE.failed;
  return o.status === 'cancelled' && o.paymentStatus === 'paid' ? BADGE.due : null;
}
