'use client';

import * as Sentry from '@sentry/react';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import Link from 'next/link';
import { Trash2, Plus, Minus, ShoppingBag, ArrowRight, AlertTriangle } from 'lucide-react';
import { useCart } from '@/context/CartContext';
import { useCurrency } from '@/context/CurrencyContext';
import SavingsCelebration from '@/components/checkout/SavingsCelebration';
import { isValidPinCode } from '@/lib/utils';
import { quoteIsForPin } from '@/lib/checkout/quoteForPin';
import { couponRefusal } from '@/lib/checkout/couponRefusal';
import DeliveryFeeBreakdown, { PIN_REQUIRED_MESSAGE } from '@/components/checkout/DeliveryFeeBreakdown';
import { useDeliveryFeeOffer, useDeliveryPin } from '@/hooks/useDeliveryFeeOffer';
import EnhancedImage from '@/components/layout/EnhancedImage';
import { firstImageUrl } from '@/lib/firstImageUrl';
import { productUrl } from '@/lib/types';
import { toast } from 'react-hot-toast';
import SkeletonLoader from '@/components/layout/SkeletonLoader';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { useAuth } from '@/context/AuthContext';
import CheckoutErrorBoundary from '@/components/checkout/CheckoutErrorBoundary';
import Eyebrow from '@/components/ui/Eyebrow';
import Reveal from '@/components/ui/Reveal';
import { useCheckoutQuote } from '@/hooks/useCheckoutQuote';
import CouponGiftCelebration from '@/components/festival/CouponGiftCelebration';
import { usePendingCouponAutoApply } from '@/hooks/usePendingCouponAutoApply';
import { findFestivalOfferLine } from '@/lib/festival/festivalOfferQuote';
import { resolveLinePrice } from '@/lib/checkout/quoteLines';
import PriceChangeNotice from '@/components/checkout/PriceChangeNotice';
import FestivalOfferTag from '@/components/festival/FestivalOfferTag';
import { useFestivalOfferLabel } from '@/components/festival/FestivalThemeContext';
import { useCampaign } from '@/hooks/queries/useCampaign';
import CampaignMeter from '@/components/campaign/CampaignMeter';
import CampaignCartNotice from '@/components/campaign/CampaignCartNotice';
import CartLineDiscount from '@/components/campaign/CartLineDiscount';
import ChristmasPageBand from '@/components/festival/ChristmasPageBand';
import FaqSection from '@/components/faq/FaqSection';

export default function CartPage() {
  return (
    <CheckoutErrorBoundary feature="cart">
      <CartPageContent />
    </CheckoutErrorBoundary>
  );
}

function CartPageContent() {
  const { cart, removeFromCart, updateQuantity, clearCart, isLoading, refreshCart, applyCoupon, removeCoupon } = useCart();
  // Business (B2B) account: no offers (owner 2026-11-30). The server enforces it;
  // this only stops the page offering coupons it would refuse.
  const { user: cartUser } = useAuth();
  const businessAccount = cartUser?.accountType === 'enterprise';

  const [couponInput, setCouponInput] = useState('');
  const [couponError, setCouponError] = useState<string | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  // Christmas: the code to celebrate once the server's quote confirms its saving.
  const [celebrateCode, setCelebrateCode] = useState<string | null>(null);
  const disarmCelebration = useCallback(() => setCelebrateCode(null), []);
  // Public (visibility: 'public') coupons only. Hidden ones still work when typed.
  const [availableCoupons, setAvailableCoupons] = useState<{ code: string; description?: string }[]>([]);

  useEffect(() => {
    if (businessAccount) { setAvailableCoupons([]); return; }
    apiClient.get<{ success: boolean; coupons: { code: string; description?: string }[] }>(API_ENDPOINTS.COUPONS_AVAILABLE)
      .then((r) => setAvailableCoupons(r.coupons || []))
      .catch(() => setAvailableCoupons([]));
  }, [businessAccount]);

  // The server prices the cart; this mirrors it for display only. Order creation
  // re-computes from scratch, so nothing here can influence what the buyer is charged.
  const quoteItems = useMemo(
    () => (cart?.items || []).map((i) => ({
      product: i.product._id,
      quantity: i.quantity,
      /*
        `variantId` is REQUIRED for a variable product — the server prices the selected
        variant, never the parent, so a variable line without one is rejected outright.

        It was being dropped here. One variable item in the basket therefore 400'd the
        whole quote, and because the failure is swallowed below, the summary silently
        fell back to the client's own totals: TAX SHOWED AS ₹0, no discount line appeared,
        and the campaign looked as though it had never applied. The cart holds the id
        already — this only stopped throwing it away.
      */
      variantId: i.variantId ?? null,
    })),
    [cart?.items]
  );
  // Delivery fees depend on the PIN (distance + remote area): none are shown before it.
  const [deliveryPin, setDeliveryPin] = useDeliveryPin();
  // Black Friday waiver: asked for automatically once a PIN is known while the offer is
  // live (unless the shopper tapped "Remove"). Carried into checkout; the server decides.
  const [offerRequested, setOfferRequested] = useDeliveryFeeOffer(deliveryPin);
  const { quote, quotedCouponCode, loading: quoteLoading, error: quoteError } = useCheckoutQuote(
    quoteItems, cart?.couponCode || undefined, 0, { applyDeliveryFeeOffer: offerRequested, deliveryPin },
  );

  // The coupon on the cart gives nothing right now (e.g. items were removed and it fell
  // below its minimum). Clears by itself when a re-quote accepts it again.
  const couponRefused = couponRefusal(quote, quotedCouponCode, cart?.couponCode);

  // A refusal from "Apply" was about the cart as it was then; once the items change it
  // may no longer be true, so it goes and the customer can press Apply again.
  const itemsKey = JSON.stringify(quoteItems);
  useEffect(() => { setCouponError(null); }, [itemsKey]);

  // ── Campaign reward ────────────────────────────────────────────────────────
  // An invited customer never types the code — the card tells them the reward is
  // theirs, so making them hunt for a coupon field would be a needless drop-off.
  // Applied once, only when no other coupon is set (never overwrite a code the
  // customer chose themselves), and the server re-validates it at checkout anyway.
  const cartSubtotal = quote?.subtotal ?? cart?.total ?? 0;

  /*
    True while the first real price is still coming, INCLUDING the moment after the
    campaign coupon has been auto-applied but before the re-quote lands. Both windows
    show a total that is about to change, and both are better spent saying so.
  */
  // PIN code is mandatory before checkout. The PIN box is always in the summary (fees
  // on, off, or the quote still loading), so the button simply follows the PIN.
  const pinNeeded = !isValidPinCode(deliveryPin);
  // PIN code first, offer popups after: a "you saved" popup may speak only once a valid
  // PIN is in and the quote in hand is the server's answer for it.
  const pinReady = quoteIsForPin(quote, deliveryPin);
  const awaitingPricing = quoteLoading || (!quote && (cart?.items?.length ?? 0) > 0);
  const { data: campaignStatus } = useCampaign(Math.round(cartSubtotal));
  const autoAppliedRef = useRef(false);

  useEffect(() => {
    if (autoAppliedRef.current) return;
    if (businessAccount) return;
    if (!campaignStatus?.eligible || !campaignStatus.couponCode) return;
    if (cart?.couponCode) return;
    if (!cart?.items?.length) return;

    autoAppliedRef.current = true;
    applyCoupon(campaignStatus.couponCode).catch((err) => {
      /*
        Still not an error toast — the reward is a bonus the customer did not ask for,
        and shouting at them about a failure they did not cause helps nobody.

        But it is no longer swallowed either. This one call was the ONLY place the
        campaign became visible, so a silent failure here was indistinguishable from the
        campaign being switched off — which is exactly how a correctly configured live
        campaign came to look broken. Reported to Sentry so it is a signal rather than a
        mystery, and the ref is reset so a re-render can try again.
      */
      Sentry.captureException(err, {
        tags: { feature: 'campaign', step: 'cart-auto-apply' },
        extra: { code: campaignStatus.couponCode, slug: campaignStatus.slug },
      });
      autoAppliedRef.current = false;
    });
  }, [businessAccount, campaignStatus?.eligible, campaignStatus?.couponCode, cart?.couponCode, cart?.items?.length, applyCoupon]);

  /*
    ── Dropping an offer that stopped being theirs ────────────────────────────

    A campaign coupon can be sitting on a cart from a previous visit and then cease to
    apply — the campaign was gated on activation, or switched off, or the customer used
    it on another order. The server refuses it on every re-quote, so without this the
    cart shows a permanent red error under the promo box for a code the customer never
    typed and cannot remove without noticing a link they have no reason to look for.

    Keyed on `couponErrorCode`, not on the message: only 'campaign' refusals are dropped.
    An ordinary coupon the customer chose themselves is left exactly where it is, error
    and all — they picked it, and silently deleting someone's coupon is worse than
    showing them why it did not work. Cart-shaped campaign refusals ("add more to
    unlock") are untagged by the server for the same reason.

    Cannot fight the auto-apply above: that one requires `eligible`, and every refusal
    tagged 'campaign' means this customer is not. The ref keeps a failed removal from
    retrying on every render.
  */
  // The code this effect has already acted on, rather than a bare "have I run" boolean.
  // A boolean cannot distinguish "already handled" from "a different coupon now needs
  // handling", and it is never cleared on failure: a removal that keeps failing must not
  // be retried on every render, since `removeCoupon` is a fresh identity on each provider
  // render and would spin.
  const staleCouponRef = useRef<string | null>(null);
  useEffect(() => {
    const code = cart?.couponCode;
    if (!code || staleCouponRef.current === code) return;
    /*
      Only act on a quote that priced THIS code.

      `quote` is retained across a coupon change (see `quotedCouponCode`), so during the
      debounce it still carries the previous code's refusal. Without this check, a
      customer who typed their own coupon immediately after a campaign coupon was refused
      would have their coupon silently deleted on the strength of the old response.
    */
    if (quotedCouponCode !== code) return;
    // 'b2b_no_offers': a coupon that sat on the cart from before the account became
    // a business one. It can never apply now, so take it off rather than leave a red
    // error the customer can do nothing about.
    if (quote?.couponErrorCode !== 'campaign' && quote?.couponErrorCode !== 'b2b_no_offers') return;

    staleCouponRef.current = code;
    removeCoupon().catch((err) => {
      // Reported rather than shown. The customer did not ask for this coupon and cannot
      // act on its removal failing; what matters is that WE find out, because the
      // visible symptom is an error they cannot clear.
      Sentry.captureException(err, {
        tags: { feature: 'campaign', step: 'cart-stale-coupon-removal' },
        extra: { code },
      });
    });
  }, [cart?.couponCode, quotedCouponCode, quote?.couponErrorCode, removeCoupon]);

  const applyCode = async (raw: string) => {
    const code = raw.trim().toUpperCase();
    if (!code || couponBusy) return;
    setCouponBusy(true);
    setCouponError(null);
    try {
      const { discountApplied, message } = await applyCoupon(code);
      setCouponInput('');
      /*
        ⚠️ A resolved promise does NOT mean money came off.

        A returning buyer who has already used their one discount from this affiliate
        code gets a 200 with `discountApplied: false` — the code is kept and still
        credits the affiliate, but the total is unchanged. A green "RAHUL10 applied"
        there is a straightforward lie: the customer looks at an unmoved total and
        either retries a code that is working exactly as intended, or assumes checkout
        is broken. Say what actually happened instead.
      */
      if (discountApplied) {
        toast.success(`${code} applied`);
        setCelebrateCode(code);
      } else {
        toast(message || `${code} saved — no discount on this order`);
      }
    } catch (err: any) {
      setCouponError(err?.message || 'Could not apply this coupon');
    } finally {
      setCouponBusy(false);
    }
  };

  const handleApplyCoupon = () => applyCode(couponInput);

  const handleRemoveCoupon = async () => {
    if (couponBusy) return;
    setCouponBusy(true);
    setCouponError(null);
    try {
      await removeCoupon();
    } catch (err: any) {
      setCouponError(err?.message || 'Could not remove this coupon');
    } finally {
      setCouponBusy(false);
    }
  };
  const { isAuthenticated } = useAuth();
  // A code handed over by a QR landing page (e.g. the Hilux owners' card).
  usePendingCouponAutoApply(cart, isAuthenticated, applyCoupon);
  const { formatPrice } = useCurrency();
  const offerLabel = useFestivalOfferLabel();
  const [updatingItem, setUpdatingItem] = useState<string | null>(null);
  const [recentChanges, setRecentChanges] = useState<any[]>([]);
  const [hasShownChanges, setHasShownChanges] = useState(false);

  useEffect(() => {
    const fetchCartWithStockCheck = async () => {
      try {
        const response: any = await apiClient.get(API_ENDPOINTS.CART);
        if (response.recentChanges?.length > 0) {
          setRecentChanges(response.recentChanges);
          if (!hasShownChanges) {
            response.recentChanges.forEach((change: any) => {
              if (change.type === 'REMOVED_OUT_OF_STOCK') toast.error(change.message, { icon: '❌', duration: 6000 });
              else if (change.type === 'QUANTITY_ADJUSTED') toast(change.message, { icon: '⚠️', style: { background: '#FFA726', color: '#fff' }, duration: 6000 });
            });
            setHasShownChanges(true);
            setTimeout(() => setHasShownChanges(false), 5000);
          }
        }
        if (response.stockMessages?.length > 0) {
          response.stockMessages.forEach((msg: string) => toast(msg, { icon: '⚠️', style: { background: '#FFA726', color: '#fff' } }));
        }
      } catch (error) {
        console.error('Failed to fetch cart:', error);
      }
    };
    if (isAuthenticated && !isLoading) fetchCartWithStockCheck();
  }, [isAuthenticated, isLoading]);

  // A line is identified by product + variant, so the same product under two
  // models tracks its spinner/updates independently.
  const lineKey = (productId: string, variantId?: string | null) =>
    productId + (variantId ? `:${variantId}` : '');

  const handleQuantityChange = async (productId: string, newQuantity: number, variantId?: string | null) => {
    if (newQuantity < 1) return;
    try {
      setUpdatingItem(lineKey(productId, variantId));
      await updateQuantity(productId, newQuantity, variantId);
      toast.success('Cart updated');
    } catch (error: any) {
      if (error.message?.includes('out of stock')) {
        toast.error('This item is now out of stock', { icon: '❌' });
        setTimeout(() => removeFromCart(productId, variantId), 2000);
      } else if (error.message?.includes('Only') && error.message?.includes('available')) {
        toast.error(error.message, { icon: '⚠️' });
        if (error.maxQuantity) setTimeout(async () => { await updateQuantity(productId, error.maxQuantity, variantId); }, 1500);
      } else {
        toast.error('Failed to update quantity');
      }
    } finally {
      setUpdatingItem(null);
    }
  };

  const handleRemoveItem = async (productId: string, variantId?: string | null) => {
    if (confirm('Remove this item from cart?')) {
      try {
        await removeFromCart(productId, variantId);
        toast.success('Item removed from cart');
      } catch {
        toast.error('Failed to remove item');
      }
    }
  };

  const handleClearCart = async () => {
    if (confirm('Clear all items from cart?')) {
      try {
        await clearCart();
        toast.success('Cart cleared');
      } catch {
        toast.error('Failed to clear cart');
      }
    }
  };

  if (isLoading && !cart) return <SkeletonLoader type="cart-page" />;

  if (!cart || cart.items?.length === 0) {
    return (
      <div className="min-h-screen bg-obsidian-deep flex items-center justify-center">
        <div className="text-center py-12 px-6" data-fx-empty="">
          <ShoppingBag className="mx-auto h-16 w-16 text-ink-muted/50 mb-8" strokeWidth={1} />
          <Eyebrow className="mb-4">Your bag</Eyebrow>
          <h1 className="text-[clamp(24px,3vw,36px)] font-bold leading-tight text-ink mb-4">Your cart is empty</h1>
          <p className="text-ink-muted font-display mb-8">Nothing here yet — let&apos;s find something.</p>
          <Link
            href="/products"
            className="inline-flex items-center gap-2.5 bg-gold text-white font-display text-[15px] font-semibold px-7 py-4 transition-opacity hover:opacity-90 rounded-full"
          >
            Browse Products
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-obsidian-deep py-8">
      {/* Fires once when a coupon lands, on its own state. Renders nothing the rest of
          the time, and never gates the checkout button behind being dismissed. */}
      <SavingsCelebration quote={quote} pinReady={pinReady} />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <ChristmasPageBand />
        {/* Header */}
        <Reveal className="mb-10">
          <Eyebrow>Your bag</Eyebrow>
          <h1 className="mt-4 text-[clamp(24px,3vw,36px)] font-bold leading-[0.95] tracking-[-0.01em] text-ink">Shopping Cart</h1>
          <p className="mt-3 font-display text-[13px] tracking-[0.04em] text-ink-muted">
            <span className="text-ink">{cart.items.length}</span> item{cart.items.length !== 1 ? 's' : ''} in your cart
          </p>
        </Reveal>

        {/* Stock change banner */}
        {recentChanges.length > 0 && (
          <div className="mb-6 bg-orange-500/10 border-l-4 border-orange-500 rounded-lg p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-6 w-6 text-orange-700 shrink-0 mt-0.5" />
              <div className="flex-1">
                <h3 className="text-sm font-display font-bold text-orange-700 uppercase tracking-wide">Cart Updates Due to Stock Changes</h3>
                <ul className="mt-2 space-y-1">
                  {recentChanges.map((change, idx) => (
                    <li key={idx} className="text-sm text-orange-700 font-display flex items-start gap-2">
                      <span className="text-orange-700 mt-0.5">·</span>
                      <span>
                        {change.type === 'REMOVED_OUT_OF_STOCK' ? (
                          <strong>{change.productName}</strong>
                        ) : change.type === 'QUANTITY_ADJUSTED' ? (
                          <><strong>{change.productName}</strong>: qty {change.previousQuantity} → {change.newQuantity}</>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        <div className="lg:grid lg:grid-cols-12 lg:gap-8">
          {/* Cart Items */}
          <div className="lg:col-span-8">
            <div className="bg-obsidian border border-hairline rounded-lg">
              <div className="p-4 border-b border-hairline flex justify-between items-center">
                <h2 className="font-display text-ink tracking-[-0.01em]">Cart Items</h2>
                <button onClick={handleClearCart} className="text-sm text-red-600 hover:text-red-600 font-display transition-colors">
                  Clear Cart
                </button>
              </div>

              <div className="divide-y divide-hairline">
                {cart.items.map((item, index) => {
                  /*
                    During the Diwali offer the unit price is the SERVER's offer price
                    (quote.festivalOfferLines) — never computed here. Before the quote
                    lands, the cart's catalogue price shows, as it always has.
                  */
                  const offerLine = findFestivalOfferLine(quote, item.product._id, item.variantId);
                  /*
                    The unit price and line total are the SERVER's (quote.lines) — the
                    same figures the total is the sum of. The price stored on the cart
                    line is only what it cost when it was added: after a price edit it
                    showed ₹11,150 under a total built from ₹11,950.
                  */
                  const { unitPrice, lineTotal } = resolveLinePrice(quote, item);
                  const uid = lineKey(item.product._id, item.variantId);
                  return (
                  <div key={`${uid}-${index}`} className="p-4 sm:p-6">
                    <div className="flex gap-3 sm:gap-4">
                      <Link
                        href={productUrl(item.product, '/products') || '/products'}
                        className="shrink-0 w-20 h-20 sm:w-24 sm:h-24 bg-obsidian-raised border border-hairline rounded-lg overflow-hidden"
                      >
                        <EnhancedImage
                          src={firstImageUrl(item.product.images)}
                          alt={item.product.name}
                          width={96}
                          height={96}
                          context="product"
                          className="object-cover w-full h-full"
                        />
                      </Link>

                      {/* min-w-0 lets long product names wrap instead of pushing the
                          price and delete button off the right edge on phones. */}
                      <div className="flex-1 min-w-0">
                        <div className="flex justify-between gap-2">
                          <div className="min-w-0">
                            <Link
                              href={productUrl(item.product, '/products') || '/products'}
                              className="font-display text-ink tracking-[-0.01em] hover:text-gold transition-colors break-words"
                            >
                              {item.product.name}
                            </Link>
                            {item.variantLabel && (
                              <p className="text-[12px] uppercase tracking-[0.12em] text-gold mt-1 font-semibold">{item.variantLabel}</p>
                            )}
                            <p className="text-sm text-ink-muted font-display mt-1">
                              {formatPrice(unitPrice, { exact: true })} each
                            </p>
                            <PriceChangeNotice
                              change={item.priceChange}
                              formatMoney={(n) => formatPrice(n, { exact: true })}
                              className="mt-1.5"
                            />
                            <FestivalOfferTag
                              offer={offerLine}
                              formatMoney={(n) => formatPrice(n, { exact: true })}
                              mrp={offerLine?.mrp}
                              className="mt-1"
                            />
                            <CartLineDiscount
                              quote={quote}
                              productId={item.product._id}
                              variantId={item.variantId}
                            />
                          </div>
                          <button
                            onClick={() => handleRemoveItem(item.product._id, item.variantId)}
                            className="shrink-0 self-start -mr-1 p-1 text-ink-muted hover:text-red-600 transition-colors"
                            title="Remove item"
                            aria-label="Remove item"
                          >
                            <Trash2 className="h-5 w-5" />
                          </button>
                        </div>

                        <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                          <div className="flex items-center border border-hairline rounded-lg">
                            <button
                              onClick={() => handleQuantityChange(item.product._id, item.quantity - 1, item.variantId)}
                              disabled={item.quantity <= 1 || updatingItem === uid}
                              aria-label="Decrease quantity"
                              className="p-2 text-ink/70 hover:bg-obsidian-raised disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                            >
                              <Minus className="h-4 w-4" />
                            </button>
                            <span className="px-3 sm:px-4 py-2 min-w-10 sm:min-w-12 text-center text-ink font-display font-bold">
                              {item.quantity}
                            </span>
                            <button
                              onClick={() => handleQuantityChange(item.product._id, item.quantity + 1, item.variantId)}
                              disabled={item.product.stock === 'out' || updatingItem === uid}
                              aria-label="Increase quantity"
                              className="p-2 text-ink/70 hover:bg-obsidian-raised disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>
                          <p className="text-lg font-display font-bold text-gold whitespace-nowrap">
                            {formatPrice(lineTotal, { exact: true })}
                          </p>
                        </div>

                        {item.product.stock === 'out' ? (
                          <div className="mt-2 flex items-center gap-2 text-red-600 bg-red-500/10 border border-red-500/30 px-3 py-2 rounded-lg">
                            <AlertTriangle className="h-4 w-4" />
                            <span className="text-sm font-display">This item is now out of stock</span>
                          </div>
                        ) : item.product.stock === 'low' ? (
                          <p className="text-sm text-orange-700 font-display mt-2">⚠ Low stock</p>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-6">
              <Link href="/products" className="inline-flex items-center gap-2 text-gold hover:text-ink font-display font-bold uppercase tracking-[0.12em] transition-colors">
                ← Continue Shopping
              </Link>
            </div>
          </div>

          {/* Order Summary */}
          <div className="lg:col-span-4 mt-8 lg:mt-0">
            <div className="bg-obsidian border border-hairline rounded-lg p-6 sticky top-[calc(var(--store-header-h)+20px)]">
              <h2 className="text-lg font-display text-ink tracking-[-0.01em] mb-4">Order Summary</h2>

              {/* Renders only for an eligible invited customer with a non-empty cart. */}
              <div className="mb-4">
                {/* The server's discount is only passed when the quote's applied coupon is
                    the CAMPAIGN's own — otherwise an unrelated coupon's discount would be
                    displayed under the campaign's label. */}
                <CampaignMeter
                  cartValue={cartSubtotal}
                  appliedDiscount={quote?.appliedCampaign ? quote.couponDiscount : null}
                />
              </div>

              {/*
                The offer, stated plainly, whether or not it has applied.

                A shopper cannot tell an offer that is working from one that is broken by
                looking at a total. Before this the cart said nothing at all: a signed-out
                visitor saw no discount and no reason for its absence, and had no way to
                know that signing in was worth anything.
              */}
              <CampaignCartNotice
                applied={Boolean(quote?.appliedCampaign)}
                discount={quote?.appliedCampaign ? quote.couponDiscount : 0}
                cartValue={cartSubtotal}
              />

              {quoteError && (
                /* The totals below are the browser's own fallback when the server's
                   pricing call fails — no tax, no discount. Saying so is the difference
                   between a wrong number and a known-unreliable one. */
                <p className="mb-4 rounded border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700">
                  We could not price your bag just now, so tax and any offer are not shown
                  here. Your final total is confirmed at checkout.
                </p>
              )}

              <div className="space-y-3 mb-6">
                <div className="flex justify-between text-ink/70 font-display text-sm">
                  {/* BEFORE GST, so Subtotal + GST = Total. Prices include GST, and
                      this row used to print the inclusive figure with the GST inside
                      it listed again below — "₹1,57,300 + ₹23,995 = ₹1,57,300". Exact
                      (paise kept), because it is part of a sum the shopper can check. */}
                  <span>Subtotal (before GST)</span>
                  <span>{quote?.subtotalBeforeTax != null ? formatPrice(quote.subtotalBeforeTax, { exact: true }) : '—'}</span>
                </div>
                {quote && quote.couponDiscount > 0 && (
                  /* Exact, because the lines above break this figure down: rounding the
                     total while the parts keep their paise leaves a shopper adding up
                     the bag and finding a rupee that is not there. */
                  <div className="flex justify-between text-gold font-display text-sm">
                    <span>Discount ({quote.appliedCoupon?.code})</span>
                    <span>−{formatPrice(quote.couponDiscount, { exact: true })}</span>
                  </div>
                )}
                {quote && (quote.savings?.festival ?? 0) > 0 && (
                  // Already inside the line prices (and so inside the subtotal above) —
                  // shown so the shopper can see what Diwali took off. Server figure.
                  <div className="flex justify-between text-[#b4231a] dark:text-[#ff8a7a] font-display text-sm">
                    <span>{offerLabel.icon} {offerLabel.name} saving (already in prices)</span>
                    <span>{formatPrice(quote.savings.festival!, { exact: true })}</span>
                  </div>
                )}
                {quote && quote.savings?.total > 0 && (
                  // The honest headline: what the catalogue already took off PLUS what
                  // the code added. Server-resolved; nothing here is summed in the browser.
                  <div className="flex justify-between text-emerald-500 font-display text-sm">
                    <span>You save</span>
                    <span>{formatPrice(quote.savings.total, { exact: true })}</span>
                  </div>
                )}
                <div className="flex justify-between text-ink/70 font-display text-sm">
                  <span>Tax (18% GST)</span>
                  {/* Never print a confident ₹0. Tax is inclusive and always non-zero on a
                      real basket, so a zero here means the quote did not load — which read
                      as "no tax charged" rather than "not calculated yet". */}
                  <span>{quote ? formatPrice(quote.tax, { exact: true }) : '—'}</span>
                </div>
                {/* Delivery fees, itemised and server-computed, with the Black Friday
                    button. While the shop has fees off this prints a
                    "₹0 (no delivery fee)" row instead. Fees appear once a PIN is entered. */}
                <CouponGiftCelebration
                  armedCode={celebrateCode}
                  onDisarm={disarmCelebration}
                  quotedCode={quote?.appliedCoupon?.code ?? null}
                  discount={quote?.couponDiscount ?? null}
                  loading={quoteLoading}
                  pinReady={pinReady}
                  format={(n) => formatPrice(n, { exact: true })}
                />
                <DeliveryFeeBreakdown
                  fees={quote ? (quote.deliveryFees ?? null) : undefined}
                  loading={quoteLoading}
                  requested={offerRequested}
                  onRequestChange={setOfferRequested}
                  savings={quote?.savings ?? null}
                  shipsFrom={quote?.shipsFrom}
                  pinInput={{ value: deliveryPin, onChange: setDeliveryPin }}
                  format={(n) => formatPrice(n, { exact: true })}
                  christmasScratch
                />
                <div className="border-t border-hairline pt-3 flex justify-between">
                  <span className="font-display text-ink tracking-[-0.01em]">Total</span>
                  <span className="text-xl font-display font-bold text-gold">
                    {/*
                      Never the client's own total while the server's is in flight.

                      The fallback used to be `cart.total`, which is the UNDISCOUNTED sum —
                      so the page opened on the full price and dropped a second or two
                      later when the offer applied. A shopper reads that flicker as the
                      price changing under them, which on a money path is worse than a
                      brief "working it out".
                    */}
                    {quote
                      ? formatPrice(quote.totalAmount, { exact: true })
                      : awaitingPricing ? 'Working it out…' : '—'}
                  </span>
                </div>
              </div>

              {/* The PIN code is mandatory (owner, 2026-12-08). While the PIN box above is
                  showing and holds no valid PIN, this is a disabled button with the reason
                  in words — not a link that can still be followed. Checkout re-checks the
                  address's own PIN, and the server refuses the order without one. */}
              {pinNeeded ? (
                <>
                  <button
                    type="button"
                    disabled
                    aria-describedby="cart-pin-required"
                    className="w-full bg-obsidian-deep text-ink-muted font-display text-[15px] font-semibold py-4 flex items-center justify-center gap-2.5 rounded-full cursor-not-allowed"
                  >
                    Proceed to Checkout
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <p id="cart-pin-required" role="status" data-testid="cart-pin-required" className="mt-2 text-center text-sm font-display text-red-600">
                    {PIN_REQUIRED_MESSAGE}
                  </p>
                </>
              ) : (
                <Link
                  href="/checkout"
                  className="w-full bg-gold text-white font-display text-[15px] font-semibold py-4 transition-opacity hover:opacity-90 flex items-center justify-center gap-2.5 rounded-full"
                >
                  Proceed to Checkout
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}

              <div className="mt-4 text-center">
                <p className="text-xs text-ink-muted font-display">🔒 Secure Checkout · Safe Payment</p>
              </div>

              {businessAccount && (
                <p className="mt-6 pt-6 border-t border-hairline text-xs text-ink-muted font-display">
                  Business account: you pay the regular website price and get a GST invoice.
                  Offers and coupons are for personal customers.
                </p>
              )}
              {/* Promo code */}
              {!businessAccount && (
              <div className="mt-6 pt-6 border-t border-hairline">
                <p className="text-sm font-display font-bold text-ink/70 uppercase tracking-[0.12em] mb-2">Have a promo code?</p>

                {cart.couponCode ? (
                  <div className="flex items-center justify-between gap-2 bg-obsidian-raised border border-gold/40 rounded-lg px-3 py-2">
                    <span className="text-sm font-display font-bold text-gold">{cart.couponCode} {couponRefused ? 'not applied' : 'applied'}</span>
                    <button
                      onClick={handleRemoveCoupon}
                      disabled={couponBusy}
                      className="text-ink-muted hover:text-red-600 transition-colors disabled:opacity-50"
                      title="Remove coupon"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleApplyCoupon(); }}
                      placeholder="Enter code"
                      className="flex-1 bg-obsidian-raised border border-hairline text-ink placeholder:text-ink-muted rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-gold font-display"
                    />
                    <button
                      onClick={handleApplyCoupon}
                      disabled={!couponInput.trim() || couponBusy}
                      className="bg-obsidian-raised hover:bg-gold text-ink/70 hover:text-obsidian px-4 py-2 rounded-lg text-sm font-display font-bold uppercase tracking-[0.12em] transition-colors disabled:opacity-50 disabled:hover:bg-obsidian-raised disabled:hover:text-ink/70"
                    >
                      {couponBusy ? '…' : 'Apply'}
                    </button>
                  </div>
                )}

                {!cart.couponCode && availableCoupons.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {availableCoupons.map((c) => (
                      <button
                        key={c.code}
                        onClick={() => setCouponInput(c.code)}
                        title={c.description || ''}
                        className="text-xs font-display font-bold uppercase tracking-wide text-gold border border-gold/30 hover:border-gold rounded-lg px-2 py-1 transition-colors"
                      >
                        {c.code}
                      </button>
                    ))}
                  </div>
                )}

                {/*
                  The referral discount this buyer arrived with but has not applied.

                  Server-computed (`pricingService.computeQuote` prices it with the same
                  function that would apply it, so the figure shown is the figure they
                  get) and OFFERED, never imposed: there is one coupon slot and spending
                  it on a code they did not ask for could displace a better one they were
                  about to type. Absent whenever a coupon is already applied.
                */}
                {quote?.suggestedCoupon && !cart.couponCode && (
                  <button
                    type="button"
                    onClick={() => applyCode(quote.suggestedCoupon!.code)}
                    disabled={couponBusy}
                    className="mt-2 w-full text-left rounded-lg border border-gold/40 bg-gold/5 px-3 py-2 hover:bg-gold/10 disabled:opacity-50"
                  >
                    <span className="text-xs font-display text-ink-muted">
                      You were referred — apply{' '}
                      <strong className="font-mono text-gold">{quote.suggestedCoupon.code}</strong>
                      {/* Nothing is promised when it saves nothing: a free-shipping coupon
                          waives nothing when no delivery fee is charged. */}
                      {quote.suggestedCoupon.estimatedDiscount > 0 && (
                        <> to save {formatPrice(quote.suggestedCoupon.estimatedDiscount)}</>
                      )}
                    </span>
                  </button>
                )}

                {/* One message at a time: the answer to the last tap, else why the coupon
                    already on the cart gives nothing now (order creation refuses it too). */}
                {(couponError || couponRefused) && (
                  <p role="alert" className="text-red-600 text-xs font-display mt-1.5">{couponError || couponRefused}</p>
                )}
                {cart.couponCode && quote?.couponErrorCode === 'affiliate_no_discount' && (
                  /*
                    ⚠️ NOT red, and it must not be.

                    The customer typed a real referral code and had already used their one
                    discount from it. Nothing is broken and there is nothing for them to
                    fix: the order goes through at full price and the affiliate is still
                    credited. A red error would push them to keep retrying a code that is
                    working exactly as intended, or to abandon the cart.
                  */
                  <p className="text-ink-muted text-xs font-display mt-1.5">
                    {quote.couponError} — no discount on this order, but{' '}
                    <strong className="font-mono">{cart.couponCode}</strong> still credits
                    whoever referred you.
                  </p>
                )}
              </div>
              )}
            </div>
          </div>
        </div>

        <FaqSection place="cart" className="mt-10" />
      </div>
    </div>
  );
}
