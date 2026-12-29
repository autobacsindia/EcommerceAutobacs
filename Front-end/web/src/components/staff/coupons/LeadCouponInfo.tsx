import { Gift } from 'lucide-react';
import { formatDateTimeIST } from '@/lib/datetime';
import { rupees } from '@/components/staff/sales/types';
import { stageText, type LeadCoupon } from './couponLead';

/** On a lead: the coupon they hold, whether it still works, and why they did not buy. */
export default function LeadCouponInfo({ coupon: c }: { coupon: LeadCoupon }) {
  const over = c.status === 'expired' || c.status === 'stopped';
  const state = c.status === 'used' ? 'Bought with it'
    : c.status === 'returned' ? 'Bought with it, then cancelled or refunded'
      : c.status === 'waiting' ? 'Order placed, not paid' : stageText(c.stage);
  return (
    <div aria-label="Coupon" role="group" className="mt-3 rounded-lg border border-lime-200 bg-lime-50/60 p-3 text-sm text-gray-800">
      <p className="flex flex-wrap items-center gap-x-2">
        <Gift className="h-4 w-4 text-lime-800" aria-hidden />
        <span className="font-mono font-semibold tracking-wide text-gray-900">{c.code}</span>
        <span>{c.kind === 'gift' ? 'Gift coupon' : 'QR coupon'}</span>
      </p>
      <p className="mt-1">{state}{c.order ? ` · ${c.order.number} · ${rupees(c.order.total)}` : ''}</p>
      <p className={over ? 'font-medium text-red-700' : 'text-gray-600'}>
        {c.status === 'stopped' ? 'Switched off'
          : c.expiresAt ? `${c.status === 'expired' ? 'Expired' : 'Valid until'} ${formatDateTimeIST(c.expiresAt)}` : 'No expiry'}
        {c.minOrder > 0 && ` · for orders of ${rupees(c.minOrder)} or more`}
      </p>
      {c.noBuyReason && <p className="mt-1 font-medium">Why not bought: {c.noBuyReason.label}</p>}
    </div>
  );
}
