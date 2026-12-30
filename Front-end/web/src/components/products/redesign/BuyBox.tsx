'use client';

import { useState } from 'react';
import { useFestivalOfferPrice, useFestivalPriceRange } from '@/components/festival/FestivalOfferContext';
import FestivalOfferTag from '@/components/festival/FestivalOfferTag';
import { resolveFestivalSetting, type FestivalOfferSetting, type FestivalVariantSetting } from '@/lib/festival/festivalOffer';
import FestivalDealBadge from '@/components/festival/FestivalDealBadge';
import { useFestivalOfferLabel } from '@/components/festival/FestivalThemeContext';
import { saleEventName } from '@/lib/festival/themes';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ShoppingBag, Zap, Heart, Shield, Truck, RotateCcw, CreditCard, Star } from 'lucide-react';
import { toast } from 'react-hot-toast';
import type { StockStatus } from '@/lib/stock';
import { useCart } from '@/context/CartContext';
import { useWishlist } from '@/context/WishlistContext';
import { useAuth } from '@/context/AuthContext';
import { useCurrency } from '@/context/CurrencyContext';
import { savingsLabel } from '@/lib/savings';
import { decodeTextEntities } from '@/lib/plainText';
import CampaignRateBadge from '@/components/campaign/CampaignRateBadge';
import { useCampaignProductRates } from '@/hooks/queries/useCampaignProductRates';
import { useAddedToCartToast } from '@/hooks/useAddedToCartToast';
import { trustBadges, shippingStatement, type TrustIcon } from '@/lib/storePolicies';
import { useDeliveryFeesPublic } from '@/hooks/queries/useDeliveryFeesPublic';
import { useDeliveryEstimates } from '@/hooks/queries/useDeliveryEstimates';
import DeliveryEstimate from '@/components/products/delivery/DeliveryEstimate';
import { UNBOXING_VIDEO_NOTE } from '@/lib/constants';
import ProductLiveViewers from '@/components/live/ProductLiveViewers';
import Eyebrow from '@/components/ui/Eyebrow';
import SaleCountdown, { useSaleCountdown } from '@/components/products/SaleCountdown';
import EmiOptions from '@/components/products/redesign/EmiOptions';
import NotifyMeButton from '@/components/products/redesign/NotifyMeButton';
import JoinWaitlistButton from '@/components/products/redesign/JoinWaitlistButton';
import PreOrderButton, { usePreOrderOpen } from '@/components/preorder/PreOrderButton';
import { useKeepFloatingButtonsClear } from '@/lib/floatingClearance';

const TRUST_ICONS: Record<TrustIcon, typeof Shield> = { CreditCard, Shield, Truck, RotateCcw };
const MAX_QTY = 99;

export interface ProductVariant {
  _id: string;
  label: string;
  price: number;
  originalPrice?: number | null;
  stock: StockStatus;
  sku?: string;
  /**
   * Key of the gallery image representing this model, or absent for "use the
   * product's main image". A pointer into the product's own gallery — the PDP
   * resolves it to a slide index (lib/variantImage.ts) so picking a model moves
   * the gallery to that photo.
   */
  imageKey?: string | null;
  /** Meta catalogue content_id (backend-computed, matches the feed). */
  metaContentId?: string;
}

export interface BuyBoxProduct {
  festivalOfferSetting?: FestivalOfferSetting | null;
  festivalOfferVariantSettings?: FestivalVariantSetting[] | null;
  _id: string;
  slug?: string;
  /** Staff marked it as open for pre-order (only while on backorder). */
  preOrder?: { enabled?: boolean } | null;
  name: string;
  price: number;
  originalPrice?: number;
  saleEndsAt?: string | null;
  stock: StockStatus;
  sku?: string;
  category?: { name: string } | string;
  averageRating: number;
  totalReviews: number;
  shortDescription?: string;
  // Variable-product fields (absent/simple for the vast majority).
  productType?: 'simple' | 'variable' | 'grouped';
  variants?: ProductVariant[];
  priceMin?: number;
  priceMax?: number;
  /** Meta catalogue content_id (backend-computed, matches the feed). */
  metaContentId?: string;
}

/**
 * PDP purchase panel (obsidian + gold), modelled on the Treato's reference:
 * category eyebrow → title → rating → price → quantity → CTAs → trust badges.
 *
 * Uses only real signals (rating, review count, stock, verified policies) — we
 * never fabricate "N people bought this" social proof (see storePolicies.ts).
 */
export default function BuyBox({
  product,
  selectedVariantId,
  onSelectVariant,
  onWriteReview,
}: {
  product: BuyBoxProduct;
  selectedVariantId?: string | null;
  onSelectVariant?: (variantId: string) => void;
  /**
   * Opens the write-review form further down the page. Raised to the page so
   * the form's own state stays inside <Reviews>; a plain anchor to #reviews
   * would only scroll, leaving the customer to hunt for the button again.
   */
  onWriteReview?: () => void;
}) {
  const router = useRouter();
  const { addToCart } = useCart();
  const { isAuthenticated } = useAuth();
  const { isInWishlist, addToWishlist, removeFromWishlist } = useWishlist();
  const { formatPrice } = useCurrency();
  // Display only: how delivery is charged right now (the checkout quote prices it).
  const { chargeAtCheckout, offerLive: deliveryOfferLive, offerCode: deliveryOfferCode } = useDeliveryFeesPublic();
  // Delivery window ("Delivered by …"): the server's, from this product's size class.
  const delivery = useDeliveryEstimates([product._id]);
  const preOrderOpen = usePreOrderOpen(product);
  // For the add-to-cart congratulation. A cached read the badge below already needs,
  // so this costs nothing extra.
  const { data: campaignRates } = useCampaignProductRates([product._id]);
  const notifyAdded = useAddedToCartToast();

  const [qty, setQty] = useState(1);
  const [adding, setAdding] = useState(false);
  const [buying, setBuying] = useState(false);

  // ── Variable-product resolution ────────────────────────────────────────────
  // For a variable product the buyable unit is the SELECTED variant, which
  // carries its own price + stock. Until one is picked we show a price RANGE and
  // keep Add/Buy disabled. Simple products fall through to their own fields.
  const isVariable = product.productType === 'variable' && (product.variants?.length ?? 0) > 0;
  const variants = product.variants ?? [];
  const selectedVariant = isVariable ? variants.find((v) => v._id === selectedVariantId) ?? null : null;
  const needsSelection = isVariable && !selectedVariant;

  const activePrice = selectedVariant ? selectedVariant.price : product.price;
  const activeOriginal = selectedVariant ? selectedVariant.originalPrice ?? undefined : product.originalPrice;
  // With no selection yet, treat stock as unknown so CTAs stay gated on selection.
  const activeStock: StockStatus | undefined = selectedVariant ? selectedVariant.stock : isVariable ? undefined : product.stock;
  const priceMin = product.priceMin ?? product.price;
  const priceMax = product.priceMax ?? product.price;

  const { live: saleLive } = useSaleCountdown(product.saleEndsAt);
  const onSale =
    !!activeOriginal &&
    activeOriginal > activePrice &&
    // The time-boxed countdown only applies to simple-product sales; variant
    // "was" prices are static badges.
    (isVariable || !product.saleEndsAt || saleLive);
  // Rupees saved against the M.R.P. ("Save ₹250"), not a percentage — display only.
  const saveLabel = onSale ? savingsLabel(activePrice, activeOriginal, (n) => formatPrice(n)) : null;
  /*
    Diwali offer — an EXTRA % on top of the selling price of the exact unit being
    bought; M.R.P. strike-through and the sale badge stay as they are. A simple product
    whose sale window has closed is charged its M.R.P. by the server (effectivePrice),
    so the offer is taken from that price there too. Display mirror; the cart and
    checkout show the server's figure. Each model can have its own Diwali choice, so the
    setting is resolved for the SELECTED model (same rule as the server). Before a model
    is picked the RANGE is shown in Diwali prices, every model priced with its own
    choice — with mixed choices the cheapest model is not always the cheapest price.
  */
  const unitFestivalSetting = resolveFestivalSetting(product, selectedVariant?._id ?? null);
  const saleExpired = !isVariable && !!product.saleEndsAt && !saleLive && !!activeOriginal && activeOriginal > activePrice;
  const offerLabel = useFestivalOfferLabel();
  const festivalOffer = useFestivalOfferPrice(
    needsSelection ? null : saleExpired ? activeOriginal : activePrice,
    unitFestivalSetting,
  );
  const festivalRange = useFestivalPriceRange(needsSelection ? product : null);
  const rangeMin = festivalRange?.min ?? priceMin;
  const rangeMax = festivalRange?.max ?? priceMax;
  const outOfStock = activeStock === 'out';
  const backorder = activeStock === 'backorder';
  // Pre-orders have their own dispatch date and bill freight with the balance, so the
  // usual delivery window and delivery-fee words would be wrong.
  const preOrder = backorder && preOrderOpen;
  const badges = trustBadges(chargeAtCheckout, preOrder);
  const wished = isInWishlist(product._id);

  // Ad-platform AddToCart is fired centrally by CartContext.addToCart (from the
  // server's catalogue id), so this component no longer reports it — see the
  // note there. `metaContentId` stays on the types because the PDP still uses it
  // for the page-level ViewContent / view_item.

  // Backorder items aren't directly purchasable — the shopper joins a waiting list
  // (a warm CRM lead + restock-demand signal) instead of Add to cart / Buy now.
  const categoryName =
    typeof product.category === 'object' ? product.category?.name : product.category;

  // Optimistic snapshot for the cart line (variant-aware).
  const snapshot = () => ({
    name: product.name,
    price: activePrice,
    images: [] as [],
    stock: activeStock ?? ('in' as StockStatus),
    variantLabel: selectedVariant?.label ?? null,
  });

  const add = async () => {
    if (needsSelection) { toast.error('Please select a model first'); return; }
    setAdding(true);
    // Optimistic: badge + toast fire on tap; a server rejection rolls the count
    // back (in addToCart) and the catch surfaces an error toast. The savings wording
    // and the eligibility gate live in the shared hook — see `useAddedToCartToast`.
    notifyAdded({
      // An expired sale is charged at M.R.P., so there is no catalogue saving to claim.
      price: saleExpired ? activeOriginal! : activePrice,
      originalPrice: saleExpired ? null : activeOriginal,
      quantity: qty,
      campaignPercent: campaignRates?.rates?.[product._id]?.percent,
    });
    try {
      await addToCart(product._id, qty, snapshot(), selectedVariant?._id ?? null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to add to cart');
    } finally {
      setAdding(false);
    }
  };

  const buyNow = async () => {
    if (needsSelection) { toast.error('Please select a model first'); return; }
    setBuying(true);
    try {
      await addToCart(product._id, qty, snapshot(), selectedVariant?._id ?? null);
      router.push('/checkout');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to add to cart');
      setBuying(false);
    }
  };

  const toggleWish = async () => {
    if (!isAuthenticated) return router.push('/login');
    try {
      wished ? await removeFromWishlist(product._id) : await addToWishlist(product._id);
      toast.success(wished ? 'Removed from wishlist' : 'Added to wishlist');
    } catch {
      toast.error('Failed to update wishlist');
    }
  };

  const rounded = Math.round(product.averageRating);

  // While Add to cart / Buy now / wishlist are on screen the floating Contact
  // button steps aside, so it can never sit on top of them.
  const ctaRef = useKeepFloatingButtonsClear<HTMLDivElement>();

  return (
    <div>
      {categoryName && <Eyebrow>{categoryName}</Eyebrow>}

      <h1 className="mt-2 font-display text-[clamp(22px,2.4vw,30px)] font-bold leading-[1.25] text-ink">
        {product.name}
      </h1>

      {/* Rating */}
      {product.averageRating > 0 && (
        <div className="mt-4 flex items-center gap-2.5">
          <span className="text-[16px] tracking-[2px] text-[#f2a516]" aria-hidden>
            {'★'.repeat(rounded)}
            <span className="text-[#d5d9d9]">{'★'.repeat(5 - rounded)}</span>
          </span>
          <span className="text-[14px] font-semibold text-ink">{product.averageRating.toFixed(1)}</span>
          {product.totalReviews > 0 && (
            <a href="#reviews" className="text-[14px] text-link underline-offset-4 hover:text-gold hover:underline">
              ({product.totalReviews} {product.totalReviews === 1 ? 'review' : 'reviews'})
            </a>
          )}
        </div>
      )}

      {/* Price — a range until a model is picked, then the exact variant price */}
      <div className="relative mt-5 flex flex-wrap items-baseline gap-3 border-t border-hairline pt-5">
        {/* Sits on the divider line, in space that is already empty: no layout shift. */}
        <ProductLiveViewers productId={product._id} className="absolute right-0 top-0 h-7 -translate-y-1/2 text-[13px] shadow-sm" />
        {needsSelection ? (
          <span className="text-[32px] font-bold leading-none text-ink">
            {rangeMin === rangeMax ? formatPrice(rangeMin) : `${formatPrice(rangeMin)} – ${formatPrice(rangeMax)}`}
          </span>
        ) : (
          <span className="text-[32px] font-bold leading-none text-ink">{formatPrice(festivalOffer ? festivalOffer.finalPrice : activePrice)}</span>
        )}
        {onSale && (
          <>
            <span className="text-[15px] text-ink-muted">M.R.P.: <span className="line-through">{formatPrice(activeOriginal!)}</span></span>
            {saveLabel && (
              <span className="rounded-md bg-[#cc0c39] px-2.5 py-1 text-[13px] font-bold text-[#fff]" data-testid="pdp-save-badge">
                {saveLabel}
              </span>
            )}
            {/* Festival label on an existing sale only — visual, no price logic. */}
            <FestivalDealBadge
              price={needsSelection ? null : saleExpired ? activeOriginal : activePrice}
              setting={unitFestivalSetting}
            />
          </>
        )}
        {/* Diwali offer: %, the price before Diwali, the Diwali saving. */}
        <FestivalOfferTag
          offer={festivalOffer}
          formatMoney={(n) => formatPrice(n, { exact: true })}
          className="w-full text-[13px]"
          mrp={onSale ? activeOriginal : null}
        />
        {needsSelection && festivalRange?.anyOffer && (
          <span className="w-full text-[13px] font-semibold text-[#b4231a] dark:text-[#ff8a7a]">
            {offerLabel.icon} {offerLabel.name} prices — pick a model to see its saving
          </span>
        )}
      </div>
      <p className="mt-2 text-[13px] text-ink-muted">
        {needsSelection ? 'Select a model to see its price · ' : ''}Inclusive of all taxes · {shippingStatement(chargeAtCheckout, preOrder).toLowerCase()}
        {/* Not on a sold-out item: an offer you cannot use reads as a broken promise. */}
        {deliveryOfferLive && !outOfStock && !preOrder && (
          <span className="ml-1 font-semibold text-[#E3132C]">· {saleEventName(deliveryOfferCode)}: apply the offer at checkout for ₹0 delivery fees</span>
        )}
      </p>
      {/* Sold out: no estimate to show, so no reserved blank line either. The
          stock is known when the page is rendered, so dropping the line here
          never shifts the page; for a model picked later the shift follows the
          shopper's own tap. */}
      {!outOfStock && !preOrder && (
        <DeliveryEstimate
          variant="page"
          window={delivery.estimates?.[product._id] ?? null}
          className="mt-3"
        />
      )}

      {/* The campaign, made visible where the buying decision is actually made. Hidden
          until a variable product has a model picked, because the rate is charged on the
          VARIANT's price and quoting it against a range would be a different number. */}
      {!needsSelection && (
        <CampaignRateBadge
          productId={product._id}
          price={festivalOffer ? festivalOffer.finalPrice : activePrice}
          originalPrice={activeOriginal}
          className="mt-3"
        />
      )}
      {onSale && !festivalOffer && !isVariable && <SaleCountdown saleEndsAt={product.saleEndsAt} className="mt-3" />}

      {/* Variant (model) selector — variable products only */}
      {isVariable && (
        <div className="mt-7">
          <label htmlFor="variant-select" className="block text-[14px] font-semibold text-ink">
            Select model
          </label>
          <select
            id="variant-select"
            value={selectedVariant?._id ?? ''}
            onChange={(e) => onSelectVariant?.(e.target.value)}
            className="mt-2 w-full rounded-lg border border-hairline bg-white px-4 py-3 text-[15px] text-ink outline-none transition-colors focus:border-gold focus:ring-2 focus:ring-gold/20"
          >
            <option value="" disabled>
              Choose a model…
            </option>
            {/* Sold-out models stay SELECTABLE so a shopper can pick one and get the
                per-variant "Notify me" CTA; Add/Buy stay disabled for them below. */}
            {variants.map((v) => (
              <option key={v._id} value={v._id}>
                {v.label}
                {v.stock === 'out' ? ' — Sold out' : ` — ${formatPrice(v.price)}`}
              </option>
            ))}
          </select>
        </div>
      )}

      {product.shortDescription && (
        <p className="mt-5 max-w-prose text-[15px] leading-[1.7] text-ink/80">
          {decodeTextEntities(product.shortDescription)}
        </p>
      )}

      {/* Quantity — hidden for enquiry-only (backorder) and sold-out items */}
      <div className="mt-6 flex flex-wrap items-center gap-4">
        {!backorder && !outOfStock && (
          <>
            <span className="text-[14px] font-semibold text-ink">Quantity</span>
            <div className="flex items-center overflow-hidden rounded-full border border-hairline bg-white">
              <button
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                disabled={qty <= 1}
                className="grid h-11 w-11 place-items-center text-ink transition-colors hover:text-gold disabled:opacity-30"
                aria-label="Decrease quantity"
              >
                −
              </button>
              <span className="grid h-11 w-12 place-items-center border-x border-hairline text-[15px] font-semibold text-ink">{qty}</span>
              <button
                onClick={() => setQty((q) => Math.min(MAX_QTY, q + 1))}
                disabled={qty >= MAX_QTY}
                className="grid h-11 w-11 place-items-center text-ink transition-colors hover:text-gold disabled:opacity-30"
                aria-label="Increase quantity"
              >
                +
              </button>
            </div>
          </>
        )}
        {activeStock === 'low' && (
          <span className="rounded-full bg-amber-100 px-3 py-1 text-[13px] font-semibold text-amber-800">Only a few left</span>
        )}
        {backorder && (
          <span className="rounded-full bg-amber-100 px-3 py-1 text-[13px] font-semibold text-amber-800">{preOrder ? 'Not in stock — pre-order or join the waiting list' : 'On backorder — join the waiting list'}</span>
        )}
        {outOfStock && (
          <span className="rounded-full bg-ink/10 px-3 py-1 text-[13px] font-semibold text-ink">Sold out</span>
        )}
      </div>

      {/* EMI / affordability options (Razorpay) — mirrors the WooCommerce widget.
          Hidden until a model is chosen (never advertises the range min) and for
          sold-out items (nothing to finance). */}
      {!backorder && !needsSelection && !outOfStock && <EmiOptions price={festivalOffer ? festivalOffer.finalPrice : activePrice} className="mt-7" />}

      {/* CTAs */}
      <div ref={ctaRef} className="mt-6 flex flex-col gap-3">
        {backorder && <PreOrderButton product={product} variantId={selectedVariant?._id ?? null} />}
        {backorder ? (
          <div className="flex gap-3">
            <JoinWaitlistButton
              productId={product._id}
              variantId={selectedVariant?._id ?? null}
              className="flex-1"
            />
            <button
              onClick={toggleWish}
              aria-label={wished ? 'Remove from wishlist' : 'Add to wishlist'}
              className="grid w-14 place-items-center rounded-full border border-hairline bg-obsidian-raised transition-colors hover:border-gold"
            >
              <Heart className={`h-5 w-5 ${wished ? 'fill-[#cc0c39] text-danger' : 'text-ink-muted'}`} />
            </button>
          </div>
        ) : outOfStock ? (
          // Sold out — swap the dead Add/Buy CTAs for a back-in-stock alert
          // (scoped to the selected variant for variable products).
          <div className="flex gap-3">
            <NotifyMeButton
              productId={product._id}
              variantId={selectedVariant?._id ?? null}
              className="flex-1"
            />
            <button
              onClick={toggleWish}
              aria-label={wished ? 'Remove from wishlist' : 'Add to wishlist'}
              className="grid w-14 place-items-center rounded-full border border-hairline bg-obsidian-raised transition-colors hover:border-gold"
            >
              <Heart className={`h-5 w-5 ${wished ? 'fill-[#cc0c39] text-danger' : 'text-ink-muted'}`} />
            </button>
          </div>
        ) : (
          <>
            {needsSelection && (
              <p className="text-[14px] font-semibold text-gold">Select a model to continue</p>
            )}
            <button
              onClick={add}
              disabled={needsSelection || outOfStock || adding}
              className="flex items-center justify-center gap-2.5 rounded-full bg-gold py-3.5 text-[16px] font-bold text-white shadow-sm transition-colors hover:bg-[#0b6b3c] hover:text-[#fff] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ShoppingBag className="h-4 w-4" />
              {adding ? 'Adding…' : 'Add to cart'}
            </button>
            <div className="flex gap-3">
              <button
                data-festive-tap
                onClick={buyNow}
                disabled={needsSelection || outOfStock || buying}
                className="flex flex-1 items-center justify-center gap-2.5 rounded-full bg-ink py-3.5 text-[16px] font-bold text-obsidian transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Zap className="h-4 w-4" />
                {buying ? 'Processing…' : 'Buy now'}
              </button>
              <button
                onClick={toggleWish}
                aria-label={wished ? 'Remove from wishlist' : 'Add to wishlist'}
                className="grid w-14 place-items-center rounded-full border border-hairline bg-obsidian-raised transition-colors hover:border-gold"
              >
                <Heart className={`h-5 w-5 ${wished ? 'fill-[#cc0c39] text-danger' : 'text-ink-muted'}`} />
              </button>
            </div>
          </>
        )}
      </div>

      {/* Trust badges */}
      <div className="mt-7 grid grid-cols-3 gap-3 rounded-xl bg-gold-soft p-4">
        {badges.map(({ icon, label }) => {
          const Icon = TRUST_ICONS[icon];
          return (
            <div key={label} className="flex flex-col items-center gap-2 text-center">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-gold shadow-sm"><Icon className="h-5 w-5" /></span>
              <span className="text-[12px] font-medium leading-snug text-ink/80">{label}</span>
            </div>
          );
        })}
      </div>

      {/* A return condition, so it is shown BEFORE purchase (Consumer Protection (E-Commerce) Rules, 2020). */}
      <p className="mt-3 flex items-start gap-2 text-[13px] text-ink-muted">
        <RotateCcw className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden />
        <span>
          {UNBOXING_VIDEO_NOTE} Record one while opening the parcel.{' '}
          <Link href="/returns" className="text-gold underline-offset-4 hover:underline">Return Policy</Link>
        </span>
      </p>

      {/*
        Reviews are asked for HERE, where the customer has just decided — not
        only at the bottom of the page. Most people never scroll past the buy
        box, which is a large part of why 923 products carry 5 reviews between
        them.
      */}
      {onWriteReview && (
        <button
          type="button"
          onClick={onWriteReview}
          // A real button, not a 13px text link: shoppers did not notice the
          // link. min-h-12 keeps the tap target above the 44px floor on phones.
          className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full border-2 border-gold px-6 text-[15px] font-semibold text-gold transition-colors hover:bg-gold hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold focus-visible:ring-offset-2 sm:w-auto"
        >
          <Star className="h-5 w-5" aria-hidden />
          Write a review for this product
        </button>
      )}

      {product.sku && (
        <p className="mt-5 text-[13px] text-ink-muted">SKU: {product.sku}</p>
      )}
    </div>
  );
}
