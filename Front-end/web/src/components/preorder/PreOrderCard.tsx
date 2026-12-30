import CancelPreOrder from './CancelPreOrder';
import { API_ENDPOINTS } from '@/lib/constants';
import { PREORDER_PLAIN_RULE } from '@/lib/legal/preOrderTerms';
import { formatCurrency } from '@/lib/utils';
import { formatDateTimeIST, formatLongDateIST } from '@/lib/datetime';

/** The booking as the server shows it to its customer (Back-end utils/preOrder.js customerPreOrder). */
export interface CustomerPreOrder {
  bookingId: string;
  termsVersion: string;
  vehicle: { make: string; model: string; variant: string; year: number; modifications: string };
  price: number;
  token: number;
  balance: number;
  /** Where the booking stands: Back-end utils/preOrder.js preOrderStage. */
  stage: 'unpaid' | 'can_cancel' | 'waiting_stock' | 'balance_due' | 'overdue' | 'paid' | 'closed';
  freight: number | null;
  balanceDueAt: string | null;
  confirmedAt: string | null;
  cancelUntil: string | null;
  canCancel: boolean;
  /** Set while the customer may cancel because we did not dispatch in time. */
  lateCancelUntil: string | null;
  refund: { amount: number; done: boolean } | null;
  /** When we expect the item now; null on a product-page booking. */
  expectedBy?: string | null;
  outerDate: string | null;
  payUrl: string | null;
  payAmount: number | null;
}

const TITLE: Record<CustomerPreOrder['stage'], string> = {
  unpaid: 'Your pre-order is not confirmed yet',
  can_cancel: 'Your pre-order is confirmed',
  waiting_stock: 'Your pre-order is confirmed',
  balance_due: 'Your product is ready to dispatch',
  overdue: 'Your balance is overdue',
  paid: 'Your pre-order is paid in full',
  closed: 'This pre-order is closed',
};

function message(p: CustomerPreOrder): string {
  if (p.refund) return p.refund.done ? `We have refunded ${formatCurrency(p.refund.amount)}.` : `We are refunding ${formatCurrency(p.refund.amount)} to the way you paid, within 5 to 9 business days.`;
  if (p.lateCancelUntil) return `We have not dispatched your product in time, and we are sorry. You can cancel for a full refund until ${formatDateTimeIST(p.lateCancelUntil)}, or keep your booking.`;
  const by = p.balanceDueAt ? formatDateTimeIST(p.balanceDueAt) : '';
  switch (p.stage) {
    case 'unpaid': return p.payUrl ? 'It is confirmed once we receive the token.' : 'The payment link has ended. To book, please open your booking link or the product page again.';
    case 'can_cancel': return p.cancelUntil ? `You can cancel for a full refund until ${formatDateTimeIST(p.cancelUntil)}.` : '';
    case 'waiting_stock': return 'We will write to you when your product is ready to dispatch.';
    case 'balance_due': return `Please pay the balance by ${by}. If it is not paid by then, the 50% advance is not refunded. We dispatch as soon as it is received in full.`;
    case 'overdue': return `The balance was due by ${by}. Please ${p.payUrl ? 'pay now or ' : ''}contact us today to keep your booking.`;
    case 'paid': return 'Thank you. We are preparing your product for dispatch.';
    case 'closed': return 'Please contact us if you have a question about it.';
  }
}

export default function PreOrderCard({ preOrder: p, orderId = '', cancelUrl = API_ENDPOINTS.PRE_ORDER_CANCEL(orderId), onChanged, className = '' }: {
  /** `cancelUrl` instead of `orderId` on a customer's private on-order link. */
  preOrder: CustomerPreOrder; orderId?: string; cancelUrl?: string; onChanged?: () => void; className?: string;
}) {
  const { vehicle: v } = p;
  const rows: [string, string][] = [
    ['Booking ID', p.bookingId],
    ['Price, GST included', formatCurrency(p.price)],
    [p.confirmedAt ? 'Token paid' : 'Token to pay', formatCurrency(p.token)],
    ...(p.freight !== null ? [['Freight and handling', formatCurrency(p.freight)] as [string, string]] : []),
    ...(p.stage === 'paid' || p.stage === 'closed' ? [] : [[
      'Balance before dispatch', p.freight === null ? `${formatCurrency(p.balance)} plus freight` : formatCurrency(p.balance),
    ] as [string, string]]),
    ['Vehicle', `${v.make} ${v.model} ${v.variant}, ${v.year}`],
    ['Changes to the vehicle', v.modifications],
    ...(p.expectedBy ? [['Expected by', formatLongDateIST(p.expectedBy)] as [string, string]] : []),
    ...(p.outerDate ? [['Full refund if not dispatched by', formatLongDateIST(p.outerDate)] as [string, string]] : []),
    ['Pre-Order Terms', `version ${p.termsVersion}`],
  ];
  return (
    <section className={className} aria-label="Pre-order">
      <h2 className="mb-1 font-display text-lg text-ink">{TITLE[p.stage]}</h2>
      <p className="mb-4 font-display text-sm text-ink/70">{message(p)}</p>
      {!['paid', 'closed', 'balance_due'].includes(p.stage) && <p className="mb-4 font-display text-sm font-bold text-ink">{PREORDER_PLAIN_RULE}</p>}
      <dl className="grid gap-x-6 gap-y-2 font-display text-sm sm:grid-cols-2">
        {rows.map(([k, value]) => (
          <div key={k} className="flex justify-between gap-4"><dt className="text-ink-muted">{k}</dt><dd className="text-right text-ink">{value}</dd></div>
        ))}
      </dl>
      {p.payUrl && p.payAmount && (
        <a href={p.payUrl} className="mt-4 inline-block rounded-full bg-gold px-6 py-3 font-display font-bold text-white">
          Pay {formatCurrency(p.payAmount)}
        </a>
      )}
      {p.canCancel && <CancelPreOrder url={cancelUrl} onDone={onChanged} />}
    </section>
  );
}
