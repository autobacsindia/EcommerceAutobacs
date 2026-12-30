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
  confirmedAt: string | null;
  cancelUntil: string | null;
  canCancel: boolean;
  outerDate: string | null;
  payUrl: string | null;
  payAmount: number | null;
}

export default function PreOrderCard({ preOrder: p, className = '' }: { preOrder: CustomerPreOrder; className?: string }) {
  const { vehicle: v } = p;
  const rows: [string, string][] = [
    ['Booking ID', p.bookingId],
    ['Price, GST included', formatCurrency(p.price)],
    [p.confirmedAt ? 'Token paid' : 'Token to pay', formatCurrency(p.token)],
    ['Balance before dispatch', `${formatCurrency(p.balance)} plus freight`],
    ['Vehicle', `${v.make} ${v.model} ${v.variant}, ${v.year}`],
    ['Changes to the vehicle', v.modifications],
    ...(p.outerDate ? [['Dispatch by', formatLongDateIST(p.outerDate)] as [string, string]] : []),
    ['Terms accepted', `version ${p.termsVersion}`],
  ];
  return (
    <section className={className} aria-label="Pre-order">
      <h2 className="mb-1 font-display text-lg text-ink">{p.confirmedAt ? 'Your pre-order is confirmed' : 'Your pre-order is not confirmed yet'}</h2>
      <p className="mb-4 font-display text-sm text-ink/70">
        {!p.confirmedAt && (p.payUrl ? 'It is confirmed once we receive the token.' : 'The payment link has ended. To book, please start again from the product page.')}
        {p.canCancel && p.cancelUntil && `You can cancel for a full refund until ${formatDateTimeIST(p.cancelUntil)}.`}
        {p.confirmedAt && !p.canCancel && 'We will write to you when your product is ready to dispatch.'}
      </p>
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
    </section>
  );
}
