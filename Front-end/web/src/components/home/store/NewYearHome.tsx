'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import Img from '../redesign/Img';
import { useFestival, useOfferCountdown } from '@/components/festival/FestivalThemeContext';
import { festivalVars } from '@/components/festival/festivalStyle';
import type { FestivalThemeTokens } from '@/lib/festival/themes';
import GenerateCouponButton from '@/components/gift/GenerateCouponButton';
import type { HomeCouponOffer } from '@/lib/homeCoupon';
import { useCardFeeWaivers } from '@/hooks/queries/useCardFeeWaivers';
import { HeroCountdown, PerksCarousel } from './BlackFridayHero';
import BlackFridayHeroCard from './BlackFridayHeroCard';
import type { FestiveHeroPhoto } from './FestiveHome';
import HeroBanners, { type BannerSlide } from './HeroBanners';
import HeroRatingBadge from './HeroRatingBadge';
import { AlarmClockIcon, ArrowIcon, GoldGift, LaurelIcon, NewYearFeatures, NewYearScene, NewYearTruck, newYearPerkIcon } from './NewYearDecor';
import type { StoreCategory, StoreReviewSummary } from './storeData';

/**
 * The home page under the New Year theme, after the owner's design picture (2027-01-01):
 * hero, countdown bar, category tiles, three deal cards and six banners.
 *
 * Presentation only. Every number is the live catalogue's or the server's: a figure that
 * is missing hides its badge, the ₹0 strip shows only while checkout really waives the
 * fees, and the countdown follows the running offer. Nothing here computes a price.
 */

/** Shows its children only while the New Year theme is on (`off`: only while it is not). */
export function NewYearGate({ off = false, children }: { off?: boolean; children: ReactNode }) {
  const on = useFestival()?.tokens.style === 'newyear';
  return on !== off ? <>{children}</> : null;
}

export function NewYearHero({
  tokens, slides, maxOff, showPerks, rating = null, couponOffer = null,
}: {
  tokens: FestivalThemeTokens;
  /** The home page's usual banners, shown after the New Year one. */
  slides: BannerSlide[];
  /** Biggest real discount in the catalogue; at 0 the tag shows no figure. */
  maxOff: number;
  /** Only when checkout really waives the delivery fees (server flag). */
  showPerks: boolean;
  rating?: StoreReviewSummary | null;
  couponOffer?: HomeCouponOffer | null;
}) {
  const copy = tokens.home;
  const [happy, newYear, year] = copy.heroTitle;
  return (
    <section className="bfh nyh" style={festivalVars(tokens)} aria-label={`${tokens.name} offers`} data-testid="festive-hero" data-fx-style={tokens.style}>
      {showPerks && tokens.perks?.length ? (
        <PerksCarousel perks={tokens.perks} lead={tokens.perksLead ?? ['Zero', 'hidden fees']} label={`${tokens.name} delivery offer`} leadIcon={<LaurelIcon />} perkIcon={newYearPerkIcon} />
      ) : null}
      <HeroBanners
        // The New Year banner already carries the deals message.
        slides={slides.filter((s) => s.id !== 'deals')}
        rating={rating}
        couponOffer={couponOffer}
        lead={
          <div className="nyh-lead">
            <NewYearScene />
            {/* The words are drawn in the picture; this is the same text for screen readers and search. */}
            <h2 className="nyh-sr">{happy} {newYear} {year}</h2>
            <p className="nyh-sr">{copy.heroEyebrow}. {copy.heroSubtitle}</p>
            <div className="nyh-copy">
              <NewYearFeatures />
              <div className="nyh-ctas">
                <Link href="/offers" className="nyh-btn nyh-btn-main" data-festive-tap>{copy.heroCta} <ArrowIcon /></Link>
                <GenerateCouponButton offer={couponOffer} className="nyh-btn nyh-btn-line" />
                <HeroRatingBadge summary={rating} className="hrb-on-dark" />
              </div>
            </div>
            <NewYearTruck />
            {/* The red tag itself is in the picture, so it always carries words: the real figure, or none. */}
            {maxOff > 0 ? (
              <Link href="/offers" className="nyh-tag" aria-label={`Up to ${maxOff}% off — shop the deals`}>
                <span className="nyh-tag-up">Up to</span>
                <span className="nyh-tag-pct">{maxOff}%</span>
                <span className="nyh-tag-off">OFF</span>
              </Link>
            ) : (
              <Link href="/offers" className="nyh-tag nyh-tag-plain">
                <span className="nyh-tag-up">New Year</span>
                <span className="nyh-tag-off">Deals</span>
              </Link>
            )}
          </div>
        }
      />
    </section>
  );
}

/** The green and gold bar under the hero: time left on the offer, and the real top saving. */
export function NewYearCountBar({ maxOff, dealsTotal }: { maxOff: number; dealsTotal: number }) {
  const festival = useFestival();
  const { end } = useOfferCountdown();
  if (!festival || (end === null && maxOff <= 0)) return null;
  const { tokens } = festival;
  return (
    <section className="nyb" aria-label={`${tokens.name} offer details`} data-testid="newyear-bar">
      {end !== null && (
        <div className="nyb-count">
          <AlarmClockIcon className="nyb-ico" />
          <HeroCountdown label={tokens.copy.countdownLabel} />
        </div>
      )}
      {maxOff > 0 && (
        <Link href="/offers" className="nyb-deal" data-festive-tap>
          <GoldGift className="nyb-gift" />
          <span>
            <span className="nyb-kicker">{tokens.name} Special</span>
            <span className="nyb-big">Up to {maxOff}% off</span>
            <span className="nyb-text">
              {dealsTotal > 0 && <>{dealsTotal} {dealsTotal === 1 ? 'product' : 'products'} on sale · </>}Shop now <ArrowIcon />
            </span>
          </span>
        </Link>
      )}
    </section>
  );
}

function Head({ id, title, href, more }: { id: string; title: string; href: string; more: string }) {
  return (
    <div className="ny-head">
      <h2 id={id}>{title}</h2>
      <Link href={href}>{more} <ArrowIcon /></Link>
    </div>
  );
}

const CATEGORY_TILES = 8;

export function NewYearCategories({ categories }: { categories: StoreCategory[] }) {
  const tiles = categories.filter((c) => c.image).slice(0, CATEGORY_TILES);
  if (tiles.length < 4) return null;
  return (
    <section aria-labelledby="ny-cats">
      <Head id="ny-cats" title="Shop by Category" href="/categories" more="View All Categories" />
      <div className="ny-cats">
        {tiles.map((c) => (
          <Link key={c.slug} href={c.href} className="ny-cat">
            <span className="ny-cat-media"><Img src={c.image} alt="" className="ny-cat-img" sizes="(max-width: 768px) 40vw, 180px" /></span>
            <span className="ny-cat-name">{c.name}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/** Three full deal cards: the admin's featured products first (pickHeroShowcase). */
export function NewYearDeals({ photos }: { photos: FestiveHeroPhoto[] }) {
  const cards = photos.slice(0, 3);
  const fee = useCardFeeWaivers(cards.map((p) => p.id ?? '').filter(Boolean));
  if (!cards.length) return null;
  return (
    <section aria-labelledby="ny-deals">
      <Head id="ny-deals" title="Top Deals for You" href="/offers" more="View All Deals" />
      <div className="ny-deals">
        {cards.map((p) => (
          <BlackFridayHeroCard key={p.href} p={p} waiver={p.id ? fee.waivers?.products[p.id] ?? null : null} pending={fee.pending} priority={false} />
        ))}
      </div>
    </section>
  );
}

export interface NewYearBanner { title: string; text?: string; href: string; image: string }

/** Doors into the shelves further down; each picture is a real product from that shelf. */
export function NewYearBanners({ large, small }: { large: NewYearBanner[]; small: NewYearBanner[] }) {
  const row = (items: NewYearBanner[], kind: 'lg' | 'sm') => items.length > 0 && (
    <div className={`ny-banners ny-banners-${kind}`}>
      {items.map((b) => (
        <Link key={b.title} href={b.href} className="ny-banner">
          <span className="ny-banner-media" aria-hidden="true"><Img src={b.image} alt="" className="ny-banner-img" sizes="(max-width: 768px) 60vw, 300px" /></span>
          <span className="ny-banner-title">{b.title}</span>
          {b.text && <span className="ny-banner-text">{b.text}</span>}
          <span className="ny-banner-go"><ArrowIcon /></span>
        </Link>
      ))}
    </div>
  );
  if (!large.length && !small.length) return null;
  return <section className="ny-banner-rows" aria-label="Explore the store">{row(large, 'lg')}{row(small, 'sm')}</section>;
}
