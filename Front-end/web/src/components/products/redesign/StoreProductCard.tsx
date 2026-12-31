'use client';

import Link from 'next/link';
import { Heart, ShoppingBag, HeadphonesIcon, SlidersHorizontal, Gift } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { useRouter } from 'next/navigation';
import ProductImage from '@/components/products/ProductImage';
import { useCart } from '@/context/CartContext';
import { useWishlist } from '@/context/WishlistContext';
import { useAuth } from '@/context/AuthContext';
import { useCurrency } from '@/context/CurrencyContext';
import { savingsLabel } from '@/lib/savings';
import { Product, productUrl } from '@/lib/types';
import { cn } from '@/lib/utils';
import { useAddedToCartToast } from '@/hooks/useAddedToCartToast';
import { useFestivalOfferPrice, useFestivalPriceRange } from '@/components/festival/FestivalOfferContext';
import FestivalOfferTag from '@/components/festival/FestivalOfferTag';
import {
  campaignSavingLabel,
  lineSavings,
  type ProductRate,
} from '@/hooks/queries/useCampaignProductRates';
import type { CardFeeWaiver } from '@/hooks/queries/useCardFeeWaivers';
import { ZeroDeliveryRibbon, zeroDeliverySaveLabel } from '@/components/products/ZeroDeliveryRibbon';
import { useFestival } from '@/components/festival/FestivalThemeContext';
import { isSaleEventTheme } from '@/lib/festival/themes';
import DeliveryEstimate from '@/components/products/delivery/DeliveryEstimate';
import type { DeliveryWindow } from '@/lib/deliveryWindow';

/**
 * Storefront product card — white tile in the home page's style. Self-contained client island —
 * owns wishlist + add-to-cart directly so the whole card is on-theme. Adopts the
 * MLC reference pattern (favourite heart, status badge, price + gold add button)
 * reskinned to the home design's hover vocabulary (image scale, gold accents).
 */
export default function StoreProductCard({
  product,
  featured = false,
  fitmentBadge,
  campaignRate,
  className,
  priority = false,
  feeWaiver,
  deliveryEstimate,
}: {
  product: Product;
  featured?: boolean;
  /** When set (vehicle pages), shows a green "Fits <vehicle>" compatibility pill. */
  fitmentBadge?: string;
  /**
   * This product's rate under the running campaign, batch-fetched by the
   * caller (one request for the whole grid via `useCampaignProductRates`) rather than
   * per-card — see `ProductGrid`. `null`/`undefined` renders no badge, same as "no
   * campaign running" or "this user can no longer claim it".
   */
  campaignRate?: ProductRate | null;
  className?: string;
  /**
   * Load this card's photo immediately at high priority instead of lazily. Set by
   * grids for their FIRST row only: that photo is the page's largest paint, and a
   * lazy image is not even requested until layout has run.
   */
  priority?: boolean;
  /**
   * Black Friday: what the offer waives on this product (server figures, batch-fetched by
   * the grid via `useCardFeeWaivers`). Adds the diagonal ₹0 DELIVERY ribbon and folds the
   * fees into the red "Save ₹X+" badge. null/undefined = the plain card.
   */
  feeWaiver?: CardFeeWaiver | null;
  /**
   * Delivery window (server's, batch-fetched by the grid via `useDeliveryEstimates`).
   * The line's space is reserved either way; nothing shows for a sold-out item.
   */
  deliveryEstimate?: DeliveryWindow | null;
}) {
  const router = useRouter();
  const url = productUrl(product);
  const { addToCart } = useCart();
  const { isAuthenticated } = useAuth();
  const { isInWishlist, addToWishlist, removeFromWishlist } = useWishlist();
  const { formatPrice } = useCurrency();
  // Reads the same cached eligibility answer as the badge/banner, so a whole grid of
  // these shares one entry — see `useAddedToCartToast`.
  const notifyAdded = useAddedToCartToast();

  const firstImage =
    Array.isArray(product.images) && product.images.length > 0
      ? product.images[0].url
      : typeof product.images === 'string'
        ? product.images
        : '';

  const categoryName =
    product.categories?.[0]?.name ??
    (typeof product.category === 'object' && product.category ? (product.category as { name?: string }).name : undefined) ??
    (typeof product.category === 'string' ? product.category : undefined);

  // A variable product can't be quick-added from a card (a model must be picked on
  // the PDP), so it shows a "From" price and a Select affordance that opens the PDP.
  const isVariable = product.productType === 'variable';
  const priceMin = product.priceMin ?? product.price;
  const priceMax = product.priceMax ?? product.price;
  const showsRange = isVariable && priceMax > priceMin;

  const onSale = !isVariable && !!product.originalPrice && product.originalPrice > product.price;
  // Rupees saved against the M.R.P. ("Save ₹250"), not a percentage — display only.
  // Black Friday: a sold-out or variable card advertises no ₹0 delivery (nothing to check
  // out / no single box). Otherwise the badge also counts the fees the offer waives.
  // Server-rendered festival theme: known on first paint, so layout keyed off it never shifts.
  const blackFriday = isSaleEventTheme(useFestival()?.tokens);
  const unavailable = !isVariable && (product.stock === 'out' || product.stock === 'backorder') ? product.stock : null;
  const waiver = !isVariable && !unavailable ? feeWaiver ?? null : null;
  const saveLabel = zeroDeliverySaveLabel(waiver, (n) => formatPrice(n))
    ?? (onSale ? savingsLabel(product.price, product.originalPrice, (n) => formatPrice(n)) : null);
  // Diwali offer — an EXTRA % on top of the price shown; the sale badge and M.R.P.
  // strike-through stay exactly as they are. For a variable product every model is
  // priced with its own Diwali choice and the cheapest result is the true "From" price.
  const simpleOffer = useFestivalOfferPrice(isVariable ? null : product.price, product.festivalOfferSetting);
  const festivalRange = useFestivalPriceRange(isVariable ? product : null);
  const festivalOffer = isVariable ? festivalRange?.minOffer ?? null : simpleOffer;
  const outOfStock = product.stock === 'out';
  const backorder = product.stock === 'backorder';
  const wished = isInWishlist(product._id);
  // Sold-out items still earn a rate, but advertising a discount nobody can check out
  // with is a broken promise dressed as marketing. Card-specific: unlike the PDP badge
  // (which a shopper reaches deliberately and which only gates on variant selection),
  // a card is a discovery surface sitting right next to an explicit "Sold out" badge —
  // showing both reads as a mixed message the PDP doesn't have to worry about.
  const campaignPercent = !outOfStock && campaignRate && campaignRate.percent > 0 ? campaignRate.percent : 0;
  /*
    The offer as MONEY, not as a rate.

    A percentage on a card is a sum the shopper has to do before they know whether the
    offer is worth anything — and 8% reads identically on a ₹900 mat and a ₹8 lakh body
    kit, which is precisely the comparison a discovery surface exists to make easy.

    Computed from the price this card is DISPLAYING (a variable product shows its cheapest
    variant), so the badge and the price beneath it always describe the same unit. Both
    inputs are server-published and `lineSavings` floors paise exactly as the server does,
    so the figure here cannot drift from what the cart charges.
  */
  const campaignSaving = campaignSavingLabel({
    saving: lineSavings({
      // A campaign coupon applies to the price the cart CHARGES, which during the
      // Diwali offer is the offer price.
      price: festivalOffer?.finalPrice ?? (isVariable ? priceMin : product.price),
      quantity: 1,
      percent: campaignPercent,
    }).campaign,
    // Exact: rounding ₹29.97 up to "₹30 off" is a promise the cart then breaks.
    formatPrice: (v) => formatPrice(v, { exact: true }),
    from: showsRange,
  });

  const toggleWish = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isAuthenticated) return router.push('/login');
    try {
      wished ? await removeFromWishlist(product._id) : await addToWishlist(product._id);
      toast.success(wished ? 'Removed from wishlist' : 'Added to wishlist');
    } catch {
      toast.error('Failed to update wishlist');
    }
  };

  const add = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (outOfStock) return;
    // Variable products need a model chosen on the PDP — the server rejects an
    // add without a variant, so send the shopper there instead of quick-adding.
    if (isVariable) {
      if (url) router.push(url);
      return;
    }
    // Backorder is enquiry-only — route to the consultation flow with the
    // product name prefilled instead of adding to cart.
    if (backorder) {
      router.push(`/consultation?product=${encodeURIComponent(product.name)}`);
      return;
    }
    // Optimistic: the cart badge and this toast fire on tap; addToCart rolls the
    // count back and the catch surfaces an error toast if the server rejects.
    notifyAdded({
      price: product.price,
      originalPrice: product.originalPrice,
      campaignPercent,
    });
    try {
      await addToCart(product._id, 1);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add to cart');
    }
  };

  const CardInner = (
    <>
      {/* Image — the whole product on a light plate, the way the home page shows it.
          The plate is a literal colour (the light theme's --color-obsidian), not the
          token: catalogue photos are cut-outs on white and use mix-blend-multiply to
          drop that white. On the dark theme's card colour, multiply darkened the
          whole photo until products were barely visible. Photos are not inverted for
          dark mode, so their plate is not either — same as the home page tiles. */}
      <div className="relative aspect-square overflow-hidden bg-[#f7f9f8]">
        {firstImage ? (
          <ProductImage
            src={firstImage}
            alt={product.name}
            priority={priority}
            // Two across on a phone is 44% of the screen once gaps and page margins are
            // out. Saying 50vw pushed a 2x phone to the next image size, twice the bytes.
            sizes="(max-width: 640px) 45vw, (max-width: 1024px) 33vw, 25vw"
            className="h-full w-full object-contain mix-blend-multiply transition-transform duration-500 ease-lux group-hover:scale-[1.04]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[13px] text-[#5f6363]">
            No image
          </div>
        )}

        {/* Badges */}
        {/* z-[2]: the Save tag always sits above the ₹0 DELIVERY ribbon (z-1). */}
        <div className="absolute left-2.5 top-2.5 z-[2] flex max-w-[calc(100%-4rem)] flex-col items-start gap-1.5">
          {fitmentBadge && (
            <span className="max-w-full rounded-md bg-emerald-700 px-2 py-1 text-[11px] font-bold text-white">
              ✓ Fits {fitmentBadge}
            </span>
          )}
          {outOfStock && (
            <span className="rounded-md bg-ink/80 px-2 py-1 text-[11px] font-semibold text-white">
              Sold out
            </span>
          )}
          {product.stock === 'backorder' && (
            <span className="rounded-md bg-amber-700 px-2 py-1 text-[11px] font-semibold text-white">
              Backorder
            </span>
          )}
          {saveLabel && !outOfStock && (
            <span className="rounded-md bg-[#cc0c39] px-2 py-1 text-[11px] font-bold text-[#fff]" data-testid="card-save-badge">
              {saveLabel}
            </span>
          )}
          {featured && !onSale && !waiver && !outOfStock && (
            <span className="rounded-md bg-gold px-2 py-1 text-[11px] font-bold text-white">
              ★ Top pick
            </span>
          )}
          {campaignSaving && (
            <span className="flex items-center gap-1 rounded-md border border-gold/40 bg-white/95 px-2 py-1 text-[11px] font-bold text-gold">
              <Gift size={12} className="shrink-0" aria-hidden />
              {campaignSaving}
            </span>
          )}
        </div>

        {/* Wishlist */}
        <button
          onClick={toggleWish}
          aria-label={wished ? 'Remove from wishlist' : 'Add to wishlist'}
          className={cn(
            'absolute right-2.5 z-[2] grid h-9 w-9 place-items-center rounded-full bg-white shadow-sm transition-transform hover:scale-105',
            // 36px circle, 44px tap area (an invisible ring around it) — the thumb-sized
            // minimum, without making the heart look bigger on the photo.
            "before:absolute before:-inset-1 before:rounded-full before:content-['']",
            // Black Friday: the top-right corner belongs to the ₹0 DELIVERY ribbon, so the
            // heart sits bottom-right for the whole festival. Keyed off the server-rendered
            // festival theme (not the async waiver), so it never jumps after load.
            blackFriday ? 'bottom-2.5' : 'top-2.5',
          )}
          data-wishlist-pos={blackFriday ? 'bottom' : 'top'}
        >
          <Heart className={cn('h-4 w-4 transition-colors', wished ? 'fill-[#cc0c39] text-danger' : 'text-ink-muted')} />
        </button>
        {waiver && <ZeroDeliveryRibbon />}
      </div>

      {/* Body */}
      {/* Padding steps down on phones. In a 2-up grid a card is ~165px wide, so
          generous padding spends a quarter of it on whitespace — width the price
          and the add button then have to fight over. */}
      <div className="flex flex-1 flex-col p-3 sm:p-4">
        {categoryName && (
          <p className="mb-1 text-[12px] font-semibold text-gold">{categoryName}</p>
        )}
        <h3 className="mb-1.5 line-clamp-2 text-[14px] font-medium leading-snug text-ink transition-colors group-hover:text-gold sm:text-[15px]">
          {product.name}
        </h3>

        {product.averageRating > 0 && (
          <div className="mb-2 flex items-center gap-1.5">
            <span className="text-[13px] tracking-[1px] text-[#f2a516]" aria-hidden>
              {'★'.repeat(Math.round(product.averageRating))}
              <span className="text-[#d5d9d9]">{'★'.repeat(5 - Math.round(product.averageRating))}</span>
            </span>
            <span className="text-[12px] text-link">{product.averageRating.toFixed(1)}</span>
          </div>
        )}

        {/* Price + add */}
        {/*
          The add button MUST NOT shrink, and the price MUST NOT be able to push it.

          Both are flex items, and a flex item's default `min-width: auto` means it
          cannot shrink below its min-content width. A price is one unbreakable token,
          so the price block never yields — which left the button as the only thing in
          the row that could absorb a deficit. On a ~165px phone card it duly collapsed
          from 40px to the 16px of its icon and then spilled past the card edge, where
          the shell's `overflow-hidden` cut it off. Measured on prod at 390px: every
          discounted card lost its add button, and at 360px so did 15 of 20 cards,
          discounted or not. This is the primary conversion control on the primary
          discovery surface, so it wins the row outright:

            - `shrink-0` on the button — its 40px is reserved before anything else.
            - `min-w-0` + `flex-wrap` on the price block — the compare-at price drops
              to a second line rather than shoving, since MRP is the secondary figure.
            - a smaller type step below `sm` — at 18px the widest live price (₹4,95,000,
              89.5px) did not fit the 85px a phone card can offer even with no MRP
              beside it, so `shrink-0` alone would only have moved the clipping onto
              the price.

          Verified in a real browser against the live grid at 360/390/430px, including
          a forced 7-figure price: button 40px and fully inside the card in every case.
          jsdom has no layout, so the tests below can only pin the classes.
        */}
        <div className="mt-auto flex items-end justify-between gap-2 pt-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            {showsRange && (
              <span className="text-[12px] text-ink-muted">From</span>
            )}
            <span className="text-[16px] font-bold text-ink sm:text-[18px]">
              {formatPrice(festivalOffer?.finalPrice ?? (isVariable ? priceMin : product.price))}
            </span>
            {onSale && (
              <span className="text-[11px] text-ink-muted line-through sm:text-[12px]">
                {formatPrice(product.originalPrice!)}
              </span>
            )}
            <FestivalOfferTag
              offer={festivalOffer}
              formatMoney={(n) => formatPrice(n, { exact: true })}
              className="w-full text-[11px]"
              mrp={onSale ? product.originalPrice : null}
            />
          </div>
          <button
            onClick={add}
            disabled={outOfStock}
            aria-label={isVariable ? 'Select a model' : backorder ? 'Enquire about this product' : 'Add to cart'}
            title={isVariable ? 'Choose a model on the product page' : backorder ? 'On backorder — click to enquire' : undefined}
            className={cn(
              'grid h-10 w-10 shrink-0 place-items-center rounded-full transition-all duration-300',
              outOfStock
                ? 'cursor-not-allowed border border-hairline text-ink-muted'
                : 'bg-gold text-white shadow-sm hover:scale-105 hover:bg-[#0b6b3c] hover:text-[#fff]'
            )}
          >
            {isVariable ? <SlidersHorizontal className="h-4 w-4" /> : backorder ? <HeadphonesIcon className="h-4 w-4" /> : <ShoppingBag className="h-4 w-4" />}
          </button>
        </div>
        <DeliveryEstimate window={outOfStock ? null : deliveryEstimate} className="mt-2" />
      </div>
    </>
  );

  const shell = cn(
    'group relative flex h-full flex-col overflow-hidden rounded-xl border border-hairline bg-white shadow-sm transition-[box-shadow,border-color,transform] duration-300 hover:-translate-y-0.5 hover:border-gold/30 hover:shadow-[0_10px_24px_rgba(10,92,51,0.12)]',
    className
  );

  return url ? (
    <Link href={url} className={shell} data-fx-card="">
      {CardInner}
    </Link>
  ) : (
    <div className={shell} data-fx-card="">{CardInner}</div>
  );
}
