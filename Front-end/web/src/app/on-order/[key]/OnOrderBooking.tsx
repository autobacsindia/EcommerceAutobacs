'use client';

/**
 * The customer's private page for an on-order item: what it is, the price, the 50/50 rule
 * and the terms, then Razorpay for the 50%. After paying, the same link shows the booking.
 * No sign-in: the key in the address is the permission. Every amount is the server's, and
 * only the verified payment webhook confirms a booking.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { formatCurrency } from '@/lib/utils';
import { formatDateTimeIST, formatLongDateIST } from '@/lib/datetime';
import { CURRENT_PREORDER_TERMS_VERSION } from '@/lib/legal/legalVersions';
import PreOrderCard, { type CustomerPreOrder } from '@/components/preorder/PreOrderCard';
import { card, ConsentSection, EMPTY_VEHICLE, PriceSection, title, VehicleSection, vehicleProblem } from '@/components/preorder/bookingUi';

export interface OnOrderOffer {
  item: string;
  model: string | null;
  price: number;
  token: number;
  balance: number;
  tokenPercent: number;
  expectedBy: string;
  refundByExpected: boolean;
  acceptBy: string;
  customer: { name: string; business: string | null };
  address: { houseNumber?: string; addressLine1: string; landmark?: string; city: string; state: string; postalCode: string };
  expired: boolean;
  preOrder: CustomerPreOrder | null;
}

const POLL_MS = 5000;
const POLL_TIMES = 24; // two minutes: the confirmation normally takes seconds

export default function OnOrderBooking({ bookingKey }: { bookingKey: string }) {
  const url = API_ENDPOINTS.ON_ORDER(bookingKey);
  const [vehicle, setVehicle] = useState(EMPTY_VEHICLE);
  const [accepted, setAccepted] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['on-order', bookingKey],
    queryFn: async () => (await apiClient.get<{ booking: OnOrderOffer }>(url)).booking,
    retry: false,
    // Back from the payment page: the webhook may still be on its way.
    refetchInterval: (query) => (query.state.data?.preOrder?.stage === 'unpaid' && query.state.dataUpdateCount < POLL_TIMES ? POLL_MS : false),
  });

  const pay = async () => {
    if (sending) return;
    const booked = !!q.data?.preOrder;
    const wrong = booked ? null : vehicleProblem(vehicle) || (accepted ? null : 'Please read and accept the Pre-Order Terms to book.');
    setError(wrong);
    if (wrong || !q.data) return;
    setSending(true);
    try {
      const { payUrl } = await apiClient.post<{ payUrl: string | null }>(url, booked ? {} : {
        vehicle: { ...vehicle, year: Number(vehicle.year) },
        acceptPreOrderTerms: accepted,
        termsVersion: CURRENT_PREORDER_TERMS_VERSION,
        shownPrice: q.data.price,
      });
      if (payUrl) { window.location.assign(payUrl); return; }
      await q.refetch();
    } catch (err) {
      setError((err as Error).message || 'We could not make the booking. Nothing was charged.');
      q.refetch();
    }
    setSending(false);
  };

  if (q.isPending) return <div className="min-h-[60vh] bg-obsidian-deep py-16 text-center font-display text-ink-muted">Loading…</div>;
  if (!q.data) {
    return <div role="alert" className="min-h-[60vh] bg-obsidian-deep px-4 py-16 text-center font-display text-ink">{(q.error as Error)?.message || 'We could not open this booking. Please try again.'}</div>;
  }
  const o = q.data;
  const unpaid = o.preOrder?.stage === 'unpaid';
  const a = o.address;
  const payButton = (text: string) => (
    <>
      {error && <p role="alert" className="font-display text-sm text-red-600">{error}</p>}
      <button type="submit" disabled={sending} className="w-full rounded-full bg-gold px-6 py-4 font-display font-bold text-white disabled:opacity-50">
        {sending ? 'Opening the payment page…' : text}
      </button>
    </>
  );

  return (
    <div className="min-h-screen bg-obsidian-deep py-8">
      <form onSubmit={(e) => { e.preventDefault(); pay(); }} noValidate className="mx-auto max-w-3xl space-y-6 px-4">
        <div>
          <h1 className="font-display text-2xl text-ink">{o.item}</h1>
          {o.model && <p className="font-display text-ink-muted">{o.model}</p>}
          <p className="font-display text-sm text-ink/70">This item is on order. We expect it by <strong>{formatLongDateIST(o.expectedBy)}</strong>. {o.refundByExpected ? 'If we have not dispatched it by then' : 'If we have not dispatched it within 120 days of your booking being confirmed'}, you may cancel for a full refund.</p>
        </div>

        {o.preOrder && !unpaid && (
          <PreOrderCard preOrder={o.preOrder} cancelUrl={API_ENDPOINTS.ON_ORDER_CANCEL(bookingKey)} onChanged={() => q.refetch()} className={card} />
        )}

        {(!o.preOrder || unpaid) && <PriceSection price={o.price} token={o.token} balance={o.balance} tokenPercent={o.tokenPercent} />}

        <section className={card}>
          <h2 className={title}>Delivery</h2>
          <p className="font-display text-sm text-ink/80">
            {o.customer.name}{o.customer.business && ` (${o.customer.business})`}<br />
            {[a.houseNumber, a.addressLine1, a.landmark, a.city, a.state, a.postalCode].filter(Boolean).join(', ')}
          </p>
          <p className="mt-2 font-display text-xs text-ink-muted">Something wrong here? Tell our sales team{unpaid ? ' before you pay' : ''}.</p>
        </section>

        {unpaid && !o.expired && (
          <>
            <p className="font-display text-sm text-ink/80">Your booking is not confirmed yet. It is confirmed once we receive the token. If you have just paid, wait a moment and do not pay again.</p>
            {payButton(`Pay the ${formatCurrency(o.token)} token`)}
          </>
        )}

        {(!o.preOrder || (unpaid && o.expired)) && (o.expired ? (
          <p role="alert" className="font-display text-sm text-ink">This offer ended on {formatDateTimeIST(o.acceptBy)}. Please ask our sales team to renew it.</p>
        ) : (
          <>
            <VehicleSection vehicle={vehicle} onChange={setVehicle} />
            <ConsentSection accepted={accepted} onChange={setAccepted} />
            <p className="font-display text-xs text-ink-muted">This offer is open until {formatDateTimeIST(o.acceptBy)}.</p>
            {payButton(`Pay the ${formatCurrency(o.token)} token`)}
          </>
        ))}
      </form>
    </div>
  );
}
