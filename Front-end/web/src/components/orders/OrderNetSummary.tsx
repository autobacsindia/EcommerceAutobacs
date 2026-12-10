/**
 * What an order came to after money was sent back: the server's `net` figure
 * (Back-end/server/utils/orderNet.js), rendered as rows under the order total.
 *
 * Every amount here comes from the server. Nothing is added up in the browser: the
 * order total stays the snapshot the customer was charged, and "Final amount paid" is
 * `net.finalAmount` as the server computed it. `net` is null on an ordinary order and
 * this renders nothing.
 *
 * Customer-safe by construction: `net` carries amounts, the reason label and paid /
 * on-its-way only. The staff-only "how" (payout method, reference) is passed in
 * separately by the admin page from the order's raw corrections, never read from `net`.
 */
import { formatLongDateIST } from '@/lib/datetime';
import { formatRupees } from '@/lib/formatRupees';

export interface OrderNetCorrection {
  id: string;
  amount: number;
  reason: string;
  reasonLabel: string;
  status: string;
  paid: boolean;
  paidAt: string | null;
}

export interface OrderNetLine {
  lineId: string;
  name: string;
  original: number | null;
  reduced: number;
  total: number | null;
  corrections: OrderNetCorrection[];
}

export interface OrderNet {
  orderTotal: number;
  priceChange: number;
  corrections: number;
  correctionsPaid: number;
  correctionsOwed: number;
  refunded: number;
  sentBack: number;
  finalAmount: number;
  fullyRefunded: boolean;
  lines: OrderNetLine[];
  /** Money sent back from the order's delivery fees (no product line). */
  feeCorrections?: OrderNetCorrection[];
}

/** Staff-only detail for one correction: how the money went back. Admin page only. */
export interface CorrectionPayout {
  method?: string | null;
  reference?: string | null;
}

type Tone = 'admin' | 'staff' | 'customer';

const money = (n: number) => formatRupees(n, { exact: true });

export default function OrderNetSummary({
  net,
  tone,
  payouts,
}: {
  net: OrderNet | null | undefined;
  tone: Tone;
  /** Admin only: correction id → how it was paid. Never pass this on a customer page. */
  payouts?: Record<string, CorrectionPayout>;
}) {
  if (!net || !(net.sentBack > 0)) return null;
  const customer = tone === 'customer';
  const rows = [
    ...net.lines.flatMap((l) => l.corrections.map((c) => ({ ...c, lineName: l.name }))),
    // Delivery fees: the reason ("Delivery fee refunded") says what it was for.
    ...(net.feeCorrections || []).map((c) => ({ ...c, lineName: '' })),
  ];
  const muted = customer ? 'text-ink-muted' : 'text-gray-600';

  return (
    <div className="space-y-2" data-testid="order-net-summary">
      {rows.length > 0 && (
        <div className="space-y-1">
          <div className="flex justify-between text-green-700">
            <span>{customer ? 'Money sent back to you' : 'Price corrections sent back'}</span>
            <span>-{money(net.corrections)}</span>
          </div>
          <ul className={`text-xs ${muted} space-y-0.5`}>
            {rows.map((c) => {
              const how = !customer && payouts ? payouts[c.id] : undefined;
              return (
                <li key={c.id} data-testid="order-net-correction">
                  {money(c.amount)} · {c.reasonLabel}
                  {c.lineName ? ` · ${c.lineName}` : ''}
                  {' · '}
                  {c.paid
                    ? `sent back${c.paidAt ? ` on ${formatLongDateIST(c.paidAt)}` : ''}`
                    : 'on its way'}
                  {how?.method ? ` · ${how.method}` : ''}
                  {how?.reference ? ` (ref ${how.reference})` : ''}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {net.refunded > 0 && (
        <div className="flex justify-between text-green-700">
          <span>{customer ? 'Refunded to you' : 'Refunded'}</span>
          <span>-{money(net.refunded)}</span>
        </div>
      )}
      <div className="flex justify-between font-semibold border-t pt-2">
        <span>{net.fullyRefunded ? 'Final amount paid (fully refunded)' : 'Final amount paid'}</span>
        <span data-testid="order-net-final">{money(net.finalAmount)}</span>
      </div>
      {net.correctionsOwed > 0 && (
        <p className={`text-xs ${muted}`}>
          {money(net.correctionsOwed)} of this is approved and on its way back{customer ? ' to you' : ''}.
        </p>
      )}
    </div>
  );
}
