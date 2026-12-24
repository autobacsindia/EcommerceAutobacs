'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Tag, Sparkles, Loader2 } from 'lucide-react';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { useCart } from '@/context/CartContext';
import { useCheckoutQuote, type CheckoutQuote, type QuoteItem } from '@/hooks/useCheckoutQuote';
import { formatRupees } from '@/lib/formatRupees';
import { useDeliveryFeeOffer } from '@/hooks/useDeliveryFeeOffer';
import DeliveryFeeBreakdown from '@/components/checkout/DeliveryFeeBreakdown';

interface KarmaInfo {
  balance: number;
  config: { enabled: boolean; pointValueInRupees: number; redeemMaxPercent: number; minRedeemPoints: number };
}

interface Props {
  items: QuoteItem[];
  isAuthenticated: boolean;
  /** Delivery PIN from the chosen address — prices the remote-area fee. */
  deliveryPin?: string;
  /** Reports the live pricing + selections up to the checkout page. */
  onChange: (state: { couponCode?: string; redeemKarmaPoints: number; quote: CheckoutQuote | null }) => void;
  /** "Buying for a business" on this order — the server removes offers for it. */
  buyerType?: 'individual' | 'enterprise';
}

const money = (n: number) => formatRupees((n ?? 0), { exact: true });

/**
 * Checkout order-summary with coupon application + karma redemption. The breakdown
 * is computed by the server (useCheckoutQuote); this component only collects the
 * coupon code and redeem amount and renders the result. The order is recomputed
 * authoritatively at creation, so these values are display + intent only.
 */
export default function CheckoutSummary({ items, isAuthenticated, deliveryPin, buyerType, onChange }: Props) {
  const [redeemPoints, setRedeemPoints] = useState(0);
  const [karma, setKarma] = useState<KarmaInfo | null>(null);

  // Coupons are applied on the cart page and travel here on the cart document — a single
  // place to enter one, so the cart total the buyer agreed to is the total they are charged.
  const { cart } = useCart();
  const appliedCode = cart?.couponCode || '';

  // Black Friday waiver intent — auto-applied for the shipping address's PIN while the
  // offer is live, unless removed. The server decides if it applies.
  const [offerRequested, setOfferRequested] = useDeliveryFeeOffer(deliveryPin);
  const { quote, loading } = useCheckoutQuote(items, appliedCode || undefined, redeemPoints, {
    deliveryPin,
    applyDeliveryFeeOffer: offerRequested,
    buyerType,
  });
  // The SERVER's answer: a business (B2B) buyer gets no offers.
  const businessBuyer = quote?.offersAllowed === false;

  // Karma balance/config (coupon discovery now lives on the cart page).
  useEffect(() => {
    if (isAuthenticated) {
      apiClient.get<{ success: boolean } & KarmaInfo>(API_ENDPOINTS.LOYALTY_ME)
        .then(r => setKarma({ balance: r.balance, config: r.config }))
        .catch(() => setKarma(null));
    }
  }, [isAuthenticated]);

  // Report pricing + selections upward whenever they settle.
  useEffect(() => {
    onChange({ couponCode: quote?.appliedCoupon?.code || undefined, redeemKarmaPoints: quote?.karmaPointsUsed ?? 0, quote });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote]);

  // If the coupon changed the cart, karma cap may shrink — clamp the requested amount.
  useEffect(() => {
    if (quote && redeemPoints > quote.maxRedeemablePoints) setRedeemPoints(quote.maxRedeemablePoints);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote?.maxRedeemablePoints]);

  const karmaEnabled = !businessBuyer && isAuthenticated && karma?.config?.enabled && (karma?.balance ?? 0) > 0;
  const maxRedeem = quote?.maxRedeemablePoints ?? 0;

  return (
    <div className="space-y-5">
      {businessBuyer && !appliedCode && (
        <p className="text-ink-muted text-xs font-display bg-obsidian border border-hairline rounded-lg px-3 py-2">
          Business purchase: you pay the regular website price. Offers and coupons are for personal customers.
        </p>
      )}
      {/* ── Coupon (applied on the cart page; read-only here) ────────────────── */}
      {appliedCode && (
        <div>
          <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-2 flex items-center gap-2">
            <Tag className="h-3.5 w-3.5" /> Coupon
          </h3>

          {quote?.appliedCoupon ? (
            <div className="bg-green-500/10 border border-green-500/30 rounded-lg px-3 py-2">
              <span className="text-green-700 font-display font-bold text-sm uppercase tracking-wide">
                {quote.appliedCoupon.code} applied
              </span>
            </div>
          ) : quote?.couponErrorCode === 'affiliate_no_discount' ? (
            /*
              ⚠️ NOT an error, and it must not look like one here of all places.

              The buyer typed a real referral code and had already spent their one
              discount from it. Order creation ALLOWS this (see
              pricingService.assertCouponApplied) — the sale goes through at full price
              and the affiliate is still credited. Showing red at the final step, beside
              a "go back and edit" link, tells the customer their payment is about to
              fail when it is not. That is how you lose a completed checkout to a
              cosmetic warning.
            */
            <div className="bg-obsidian border border-hairline rounded-lg px-3 py-2">
              <p className="text-ink-muted text-xs font-display">
                <span className="font-bold uppercase tracking-wide">{appliedCode}</span>
                {' '}— no discount on this order, but it still credits whoever referred you.
              </p>
            </div>
          ) : quote?.couponError ? (
            // Valid when applied on the cart, no longer valid now. Order creation would
            // hard-fail, so say so here and send them back rather than fail at payment.
            <div className="bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
              <p className="text-red-600 text-xs font-display">{quote.couponError}</p>
              <Link href="/cart" className="text-gold text-xs font-display font-bold uppercase tracking-wide hover:underline">
                Edit coupon in cart →
              </Link>
            </div>
          ) : null}
        </div>
      )}

      {/* ── Karma points ────────────────────────────────────────────────────── */}
      {karmaEnabled && (
        <div className="border-t border-hairline pt-4">
          <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-2 flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5" /> Karma Points
          </h3>
          <p className="text-ink/70 font-display text-sm mb-2">
            Balance: <span className="text-ink font-display font-bold">{karma!.balance}</span> pts
            <span className="text-ink-muted"> · 1 pt = {money(karma!.config.pointValueInRupees)}</span>
          </p>
          {maxRedeem > 0 ? (
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={maxRedeem}
                value={redeemPoints}
                onChange={(e) => setRedeemPoints(Math.max(0, Math.min(maxRedeem, parseInt(e.target.value, 10) || 0)))}
                className="w-28 bg-obsidian-raised border border-hairline text-ink rounded-lg px-3 py-2 text-sm font-display focus:outline-none focus:border-gold transition-colors"
              />
              <button
                onClick={() => setRedeemPoints(maxRedeem)}
                className="px-3 py-2 text-[15px] font-display font-bold text-gold border border-gold/30 hover:border-gold rounded-full transition-colors"
              >
                Use max ({maxRedeem})
              </button>
            </div>
          ) : (
            <p className="text-ink-muted font-display text-xs">
              Minimum {karma!.config.minRedeemPoints} pts needed, up to {karma!.config.redeemMaxPercent}% of the order.
            </p>
          )}
        </div>
      )}

      {/* ── Breakdown ───────────────────────────────────────────────────────── */}
      <div className="border-t border-hairline pt-4">
        <h3 className="text-[12px] font-display font-bold text-ink-muted uppercase tracking-[0.12em] mb-3 flex items-center gap-2">
          Order Summary {loading && <Loader2 className="h-3 w-3 animate-spin text-gold" />}
        </h3>
        <div className="space-y-2">
          {/* Before GST, so the rows add up to the Total (see cart/page.tsx). */}
          <Row
            label="Subtotal (before GST)"
            value={quote?.subtotalBeforeTax != null ? money(quote.subtotalBeforeTax) : '—'}
          />
          {!!quote?.couponDiscount && (
            <Row label={`Coupon (${quote.appliedCoupon?.code})`} value={`- ${money(quote.couponDiscount)}`} positive />
          )}
          {!!quote?.karmaDiscount && (
            <Row label={`Karma (${quote.karmaPointsUsed} pts)`} value={`- ${money(quote.karmaDiscount)}`} positive />
          )}
          <Row label="GST (18%)" value={quote ? money(quote.tax) : '—'} muted />
          {/* Itemised fees + Black Friday button, after the goods and their GST. The
              total below already includes whatever the server charged for them. */}
          <DeliveryFeeBreakdown
            fees={quote ? (quote.deliveryFees ?? null) : undefined}
            loading={loading}
            requested={offerRequested}
            onRequestChange={setOfferRequested}
            savings={quote?.savings ?? null}
            shipsFrom={quote?.shipsFrom}
          />
        </div>
        <div className="flex justify-between border-t border-hairline pt-3 mt-3">
          <span className="font-display text-ink tracking-[-0.01em]">Total</span>
          <span className="text-xl font-display font-bold text-gold">
            {/* No figure before the server has given one: "₹0" here reads as a real total. */}
            {quote ? money(quote.totalAmount) : loading ? 'Working it out…' : '—'}
          </span>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, positive, muted }: { label: string; value: string; positive?: boolean; muted?: boolean }) {
  return (
    <div className="flex justify-between text-sm">
      <span className="text-ink-muted font-display">{label}</span>
      <span className={`font-display ${positive ? 'text-green-700' : muted ? 'text-ink-muted' : 'text-ink/70'}`}>{value}</span>
    </div>
  );
}
