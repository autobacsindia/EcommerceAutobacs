'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import Img from '../redesign/Img';
import ProductRow from './ProductRow';
import { useCurrency } from '@/context/CurrencyContext';
import { useFestival } from '@/components/festival/FestivalThemeContext';
import { festivalVars } from '@/components/festival/festivalStyle';
import { isSaleEventTheme } from '@/lib/festival/themes';
import { GIFT_BAND_LIMITS, type GiftTier } from './giftTiers';
import BlackFridayHero from './BlackFridayHero';
import { NewYearHero } from './NewYearHome';
import type { BannerSlide } from './HeroBanners';
import type { StoreProduct, StoreReviewSummary } from './storeData';
import GenerateCouponButton from '@/components/gift/GenerateCouponButton';
import type { HomeCouponOffer } from '@/lib/homeCoupon';
import HeroRatingBadge from './HeroRatingBadge';
import type { StockStatus } from '@/lib/stock';
import type { FestivalOfferSetting } from '@/lib/festival/festivalOffer';
import { CarIcon, GiftIcon, TruckIcon } from '@/components/festival/ChristmasArt';

/**
 * The festive dress for the store home page, switched by the admin festival
 * theme (FestivalThemeProvider) — the same on/off + date window as the toran and
 * the countdown, so it turns itself off at the end date with no deploy.
 *
 * Everything here is presentation. Every number shown (discount, product count,
 * prices) is the catalogue's own, already fetched server-side for the normal
 * shelves; nothing here computes, rounds or promises a price. Words come from the
 * theme tokens (lib/festival/themes.ts), never hard-coded here.
 *
 * The first client render matches the server HTML because the provider's
 * `initialLive` is computed during the same server render — no flash, no shift.
 */

/**
 * The home page's outer wrapper, tagged with the live festival's style so the
 * store's own colour tokens can follow it (Black Friday turns the brand-green
 * accents red). In the server HTML, so nothing flashes from green to red.
 */
export function FestiveScope({ className, children }: { className: string; children: ReactNode }) {
  const festival = useFestival();
  return <div className={className} data-fx-style={festival?.tokens.style}>{children}</div>;
}

/** Renders `festive` while the festival is live on this route, `normal` otherwise. */
export function FestiveSwitch({ festive, normal }: { festive: ReactNode; normal: ReactNode }) {
  return <>{useFestival() ? festive : normal}</>;
}

export interface FestiveHeroPhoto {
  src: string;
  href: string;
  name: string;
  /** Real rupees saved on that product (M.R.P. − price), 0 when it is not on sale. */
  save: number;
  /** Product id (simple products only), for the Black Friday ₹0-delivery saving. */
  id?: string;
  /**
   * Catalogue fields for the Black Friday hero's full cards (price, M.R.P., add to cart).
   * Present only for showcase products; banner fallback photos have none and the card
   * then shows just the photo, name and a "View deal" link.
   */
  price?: number;
  originalPrice?: number;
  stock?: StockStatus;
  variable?: boolean;
  festivalOfferSetting?: FestivalOfferSetting | null;
}

export function FestiveHero({
  photos,
  maxOff,
  dealsTotal,
  productTotal = 0,
  categoryCount,
  freeDelivery = false,
  rating = null,
  couponOffer = null,
  slides = [],
}: {
  photos: FestiveHeroPhoto[];
  maxOff: number;
  dealsTotal: number;
  /** Every active product — the Black Friday "₹0 delivery fees" stat. */
  productTotal?: number;
  categoryCount: number;
  /** Server: checkout is waiving shipping/packing/delivery right now. Shows the seal. */
  freeDelivery?: boolean;
  /** Site-wide review score for the hero's rating badge; none when null. */
  rating?: StoreReviewSummary | null;
  /** The open coupon offer (server); the banner's "Generate coupon" button shows only with one. */
  couponOffer?: HomeCouponOffer | null;
  /** The usual banners; the New Year hero is a carousel and shows them after its own. */
  slides?: BannerSlide[];
}) {
  const festival = useFestival();
  const { formatPrice } = useCurrency();
  if (!festival) return null;
  const { tokens } = festival;
  if (tokens.style === 'newyear') {
    return <NewYearHero tokens={tokens} slides={slides} maxOff={maxOff} showPerks={freeDelivery} rating={rating} couponOffer={couponOffer} />;
  }
  if (isSaleEventTheme(tokens)) {
    return (
      <BlackFridayHero
        tokens={tokens}
        photos={photos}
        maxOff={maxOff}
        dealsTotal={dealsTotal}
        productTotal={productTotal}
        categoryCount={categoryCount}
        showSeal={freeDelivery}
        rating={rating}
        couponOffer={couponOffer}
      />
    );
  }
  const copy = tokens.home;
  const [before, accent, after] = copy.heroTitle;
  const stats = [
    maxOff > 0 && { value: `${maxOff}%`, label: 'top saving' },
    dealsTotal > 0 && { value: `${dealsTotal}`, label: dealsTotal === 1 ? 'product on sale' : 'products on sale' },
    categoryCount > 0 && { value: `${categoryCount}`, label: categoryCount === 1 ? 'category' : 'categories' },
  ].filter(Boolean) as { value: string; label: string }[];
  const art = photos.slice(0, 3);

  return (
    <section className="fxh" style={festivalVars(tokens)} aria-label={copy.heroEyebrow} data-testid="festive-hero">
      <div className="fxh-lanterns" aria-hidden="true">
        {[0, 1, 2, 3, 4, 5].map((n) => <span key={n} className="fxh-lantern" />)}
      </div>
      <div className="fxh-inner">
        <div className="fxh-copy">
          <p className="fxh-eyebrow">✦ {copy.heroEyebrow} ✦</p>
          <h2 className="fxh-title">
            {before}<em>{accent}</em>{after}
          </h2>
          <p className="fxh-sub">{copy.heroSubtitle}</p>
          {(stats.length > 0 || rating) && (
            <div className="hrb-row fxh-statrow">
              {stats.length > 0 && (
                <dl className="fxh-stats">
                  {stats.map((s) => (
                    <div key={s.label}>
                      <dt>{s.label}</dt>
                      <dd>{s.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <HeroRatingBadge summary={rating} className="hrb-on-dark" />
            </div>
          )}
          <div className="fxh-ctas">
            <Link href="/offers" className="fxh-btn fxh-btn-gold">
              <span aria-hidden="true">{tokens.icons.lamp}</span> {copy.heroCta}
            </Link>
            <GenerateCouponButton offer={couponOffer} className="fxh-btn fxh-btn-coupon" />
            <Link href="/vehicles" className="fxh-btn fxh-btn-ghost">Find parts for my car</Link>
          </div>
        </div>
        {art.length > 0 && (
          <div className={`fxh-art fxh-art-${art.length}`}>
            {art.map((p, k) => (
              <Link key={`${p.href}-${k}`} href={p.href} className="fxh-arch">
                <span className="fxh-arch-media">
                  <Img src={p.src} alt={p.name} className="fxh-arch-img" sizes="(max-width: 768px) 30vw, 220px" priority={k === 0} />
                </span>
                {p.save > 0 && <span className="fxh-arch-tag">Save {formatPrice(p.save)}</span>}
              </Link>
            ))}
          </div>
        )}
      </div>
      <div className="fxh-diyas" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((n) => <span key={n} className="fxh-diya" />)}
      </div>
    </section>
  );
}

/**
 * Black Friday offer cards, under the category cards. Three doors into the sale:
 * the real top saving, the free-delivery promise (only for a theme that sets the
 * seal — it must match what checkout charges), and shop-by-car. Renders nothing
 * outside a sale-event festival (Black Friday, Christmas).
 */
export function FestiveOffers({
  maxOff,
  dealsTotal,
  freeDelivery = false,
}: {
  maxOff: number;
  dealsTotal: number;
  /** Server: checkout is waiving shipping/packing/delivery right now (lib/festival/freeDelivery.ts). */
  freeDelivery?: boolean;
}) {
  const festival = useFestival();
  if (!festival || !isSaleEventTheme(festival.tokens)) return null;
  const { tokens } = festival;
  const seal = freeDelivery ? tokens.freeDeliverySeal : undefined;
  const xmas = tokens.style === 'christmas';
  return (
    <section className="bfo" data-fx-style={tokens.style} style={festivalVars(tokens)} aria-label={`${tokens.name} offers`} data-testid="festive-offers">
      {maxOff > 0 && (
        <Link href="/offers" className="bfo-card bfo-card-red" data-festive-tap>
          {xmas && <GiftIcon className="bfo-ico" />}
          <span className="bfo-kicker">{tokens.name} deals</span>
          <span className="bfo-big">Up to {maxOff}% off</span>
          <span className="bfo-text">
            {dealsTotal > 0 ? `${dealsTotal} ${dealsTotal === 1 ? 'product' : 'products'} on sale` : 'On genuine parts'} · Shop now →
          </span>
          {xmas && <span className="bfo-flake" aria-hidden="true">❄</span>}
        </Link>
      )}
      {seal && (
        <Link href="/offers" className="bfo-card bfo-card-gold">
          {xmas && <TruckIcon className="bfo-ico" />}
          <span className="bfo-kicker">{seal.top}</span>
          <span className="bfo-big">{seal.middle}</span>
          <span className="bfo-text">{seal.bottom} on {tokens.name} orders</span>
          {xmas && <span className="bfo-flake" aria-hidden="true">❄</span>}
        </Link>
      )}
      <Link href="/vehicles" className="bfo-card bfo-card-dark">
        {xmas && <CarIcon className="bfo-ico" />}
        <span className="bfo-kicker">{xmas ? 'Make it Christmas-ready' : 'Made for your car'}</span>
        <span className="bfo-big">Shop by vehicle</span>
        <span className="bfo-text">Pick your car — see only parts that fit →</span>
        {xmas && <span className="bfo-flake" aria-hidden="true">❄</span>}
      </Link>
    </section>
  );
}

/** "Today's Deals" shelf, retitled for the festival. Same products, same tiles. */
export function DealsShelf({ products }: { products: StoreProduct[] }) {
  const festival = useFestival();
  return (
    <ProductRow
      id="sh-deals"
      title={festival ? festival.tokens.home.dealsTitle : "Today's Deals"}
      subtitle={festival ? festival.tokens.home.dealsSubtitle : 'Real savings on genuine parts — M.R.P. shown on every deal'}
      href="/offers"
      products={products}
    />
  );
}

export function GiftSection({ tiers }: { tiers: GiftTier[] }) {
  const festival = useFestival();
  const { formatPrice } = useCurrency();
  if (!festival || !tiers.length) return null;
  const copy = festival.tokens.home;
  const bandLabel = (band: 0 | 1 | 2) =>
    band === 0
      ? `Under ${formatPrice(GIFT_BAND_LIMITS[0])}`
      : band === 1
        ? `Under ${formatPrice(GIFT_BAND_LIMITS[1])}`
        : `${formatPrice(GIFT_BAND_LIMITS[1])} and above`;

  return (
    <section className="fxg" data-fx-style={festival.tokens.style} style={festivalVars(festival.tokens)} aria-labelledby="fxg-title" data-testid="festive-gifts">
      <div className="fxg-head">
        <div>
          <h2 id="fxg-title" className="fxg-title">{festival.tokens.style === 'neon' || festival.tokens.style === 'newyear' ? null : <span aria-hidden="true">🎁 </span>}{copy.giftTitle}</h2>
          <p className="fxg-sub">{copy.giftSubtitle}</p>
        </div>
        <Link href="/offers" className="fxg-link">{festival.tokens.style === 'neon' || festival.tokens.style === 'newyear' ? 'Explore all deals →' : 'Explore gifts →'}</Link>
      </div>
      <div className={`fxg-tiers fxg-tiers-${tiers.length}`}>
        {tiers.map((t) => (
          <div key={t.band} className="fxg-tier">
            <p className="fxg-tier-name">{copy.giftTiers[t.band]}</p>
            <p className="fxg-tier-amt">{bandLabel(t.band)}</p>
            <div className="fxg-items">
              {t.products.map((p) => (
                <Link key={p.id} href={p.href} className="fxg-item">
                  <span className="fxg-item-media">
                    <Img src={p.image} alt={p.name} className="fxg-item-img" sizes="(max-width: 768px) 40vw, 160px" />
                  </span>
                  <span className="fxg-item-name">{p.name}</span>
                  <span className="fxg-item-price">{formatPrice(p.price)}</span>
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function FestiveWish() {
  const festival = useFestival();
  if (!festival) return null;
  const { tokens } = festival;
  return (
    <section className="fxw" data-fx-style={tokens.style} style={festivalVars(tokens)} data-testid="festive-wish">
      <p className="fxw-title">
        {tokens.style === 'neon' || tokens.style === 'newyear' ? (
          tokens.home.wishTitle
        ) : (
          <>
            <span aria-hidden="true">{tokens.icons.lamp}</span> {tokens.home.wishTitle} <span aria-hidden="true">{tokens.icons.lamp}</span>
          </>
        )}
      </p>
      <p className="fxw-sub">{tokens.home.wishSubtitle}</p>
    </section>
  );
}
