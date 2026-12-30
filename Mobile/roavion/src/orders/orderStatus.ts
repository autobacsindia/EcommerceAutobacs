/**
 * Order status wording + pill colours, shared by My orders and the order screen.
 * Wording mirrors the website so an email, the site and the app never describe the
 * same parcel three different ways. (Moved here unchanged from app/orders.tsx.)
 */
import { colors } from '../theme';
import { orderStatusLabel } from './statusLabels';

const TONE: Record<string, 'green' | 'amber' | 'grey' | 'red'> = {
  awaiting_payment: 'amber', processing: 'amber', shipped: 'green', delivered: 'green', returned: 'grey', cancelled: 'red',
};

const TONES = {
  green: { bg: colors.greenSoft, fg: colors.green },
  amber: { bg: colors.goldSoft, fg: colors.ink2 },
  grey: { bg: colors.page, fg: colors.muted },
  red: { bg: colors.redSoft, fg: colors.red },
};

export function orderStatus(code: string) {
  const tone = TONE[code] ?? 'grey';
  return { status: { label: orderStatusLabel(code), tone }, tone: TONES[tone] };
}

/** "Paid" only when the server says so. */
export function paymentLabel(paymentStatus: string): string {
  return paymentStatus === 'paid' ? 'Paid' : paymentStatus === 'refunded' ? 'Refunded' : 'Not paid';
}
