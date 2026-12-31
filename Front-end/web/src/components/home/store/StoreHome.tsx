import HeroBanners, { type BannerSlide } from './HeroBanners';
import CategoryCards, { TOP_DEAL_TILES } from './CategoryCards';
import ProductRow from './ProductRow';
import BrandStrip from './BrandStrip';
import TrustStrip from './TrustStrip';
import ReviewStrip from './ReviewStrip';
import InstallerHomeSection from '@/components/installers/InstallerHomeSection';
import '../../installers/installers.css';
import type { HomeCouponOffer } from '@/lib/homeCoupon';
import { savingsAmount } from '@/lib/savings';
import { CATEGORY_ROW_SIZE, MAX_CATEGORY_ROWS, MIN_ROW, discountPct, type StoreCategoryRow, type StoreHomeData, type StoreProduct } from './storeData';
import { DealsShelf, FestiveHero, FestiveOffers, FestiveScope, FestiveSwitch, FestiveWish, GiftSection, type FestiveHeroPhoto } from './FestiveHome';
import { buildGiftTiers, type GiftTier } from './giftTiers';
import { claimShelves } from './uniqueShelves';
import { buildPremiumPicks } from './shelfOrder';
import { NewYearBanners, NewYearCategories, NewYearCountBar, NewYearDeals, NewYearGate, type NewYearBanner } from './NewYearHome';
import ShopByVehicleCard from './ShopByVehicleCard';
import './store.css';

/**
 * Banner slides, composed from live catalogue content (see HeroBanners).
 *
 * Each slide's three photographs come from `pickPhotos`: the admin's featured
 * products first, then the slide's own ranked list. See `storeData.featured`
 * for why — in short, the ranking that is factually correct ("the biggest
 * discount") is not the same as the one that sells, and only a person can tell
 * the difference.
 */
export function buildSlides(data: StoreHomeData): BannerSlide[] {
  const slides: BannerSlide[] = [];

  /**
   * Three images for a banner: the admin's featured picks first, topped up from
   * the banner's own list, de-duplicated so one photo never appears twice.
   *
   * `onlyFrom` restricts the featured picks to products that are already in
   * that list. The deals banner needs it: a banner headlined "Up to 58% off"
   * must never illustrate itself with a product that carries no discount,
   * however good the photograph is. Ticking Featured promotes a product WITHIN
   * a banner; it does not smuggle it into one it does not belong in.
   */
  /*
    Featured products are handed out ACROSS the banners, not repeated on each.

    The first version gave every banner `data.featured` from the top, so with
    three or more ticked, all three banners showed the same three photographs —
    a carousel that appears not to move. `used` is shared across the calls, so
    a product promoted onto one banner is not offered to the next.
  */
  const used = new Set<string>();

  const pickPhotos = (pool: StoreProduct[], onlyFrom = false) => {
    const eligible = onlyFrom
      ? data.featured.filter((f) => pool.some((p) => p.id === f.id))
      : data.featured;

    const chosen: StoreProduct[] = [];
    const take = (p: StoreProduct) => {
      if (chosen.length >= 3) return;
      if (chosen.some((c) => c.id === p.id)) return;
      chosen.push(p);
      used.add(p.id);
    };

    // Featured picks this banner has not already spent elsewhere.
    for (const p of eligible) if (!used.has(p.id)) take(p);
    // Then the banner's own list, still skipping anything already on screen.
    for (const p of pool) if (!used.has(p.id)) take(p);
    /*
      Last resort: if everything in this banner's pool is already shown
      elsewhere, repeat rather than render a short or empty banner. A banner
      with two photos where the layout expects three looks broken; a repeated
      photo merely looks unlucky, and only happens on a very small catalogue.
    */
    for (const p of pool) take(p);

    return chosen.slice(0, 3).map((p) => ({ src: p.image, href: p.href, name: p.name }));
  };

  const maxOff = data.deals.reduce((m, p) => Math.max(m, discountPct(p)), 0);
  if (data.deals.length >= 3 && maxOff > 0) {
    slides.push({
      id: 'deals',
      eyebrow: "Today's Deals",
      title: `Up to ${maxOff}% off on top upgrades`,
      subtitle: `${data.dealsTotal} products on sale now — suspension, body kits, lighting and more.`,
      cta: 'Shop the deals',
      href: '/offers',
      images: pickPhotos(data.deals, true),
      tone: 'green',
    });
  }

  slides.push({
    id: 'vehicle',
    eyebrow: 'Shop by vehicle',
    title: 'Parts that fit your car',
    subtitle: 'Choose your make and model — see only the upgrades that fit it.',
    cta: 'Find my parts',
    href: '/vehicles',
    images: pickPhotos(data.bestSellers.length >= 3 ? data.bestSellers : data.newArrivals),
    tone: 'mint',
  });

  if (data.newArrivals.length >= 3) {
    slides.push({
      id: 'new',
      eyebrow: 'Just landed',
      title: 'New arrivals this week',
      subtitle: 'Fresh additions to the catalogue, from brands you trust.',
      cta: 'See what\u2019s new',
      href: '/products',
      images: pickPhotos(data.newArrivals),
      tone: 'sand',
    });
  }
  return slides;
}

/** Photos in the festive hero. */
const HERO_SHOWCASE = 3;

/**
 * The three products the festive hero shows — the first thing a visitor sees.
 *
 * 1. The admin's choice first: products ticked "Featured" on the product form
 *    (in stock, with a photo). The owner knows which products sell and
 *    photograph well; a rule cannot judge a photo.
 * 2. Topped up automatically when fewer than three are ticked: the most
 *    valuable deals that are in stock, on sale and have a photo.
 *
 * Either way at most one per brand and one per category, so the hero never
 * shows three near-identical suspension kits of one maker. Fewer than three in
 * total → the caller falls back to the banner photos.
 */
export function pickHeroShowcase(deals: StoreProduct[], featured: StoreProduct[] = []): StoreProduct[] {
  const brands = new Set<string>();
  const categories = new Set<string>();
  const picked: StoreProduct[] = [];
  const take = (p: StoreProduct) => {
    if (picked.length >= HERO_SHOWCASE || picked.some((q) => q.id === p.id)) return;
    const brand = p.brand.trim().toLowerCase();
    if (brand && brands.has(brand)) return;
    if (p.category && categories.has(p.category)) return;
    picked.push(p);
    if (brand) brands.add(brand);
    if (p.category) categories.add(p.category);
  };
  const byPrice = (a: StoreProduct, b: StoreProduct) => b.price - a.price;
  featured.filter((p) => p.image && (p.stock === 'in' || p.stock === 'low')).sort(byPrice).forEach(take);
  deals.filter((p) => p.image && p.stock === 'in' && discountPct(p) > 0).sort(byPrice).forEach(take);
  return picked;
}

/**
 * Inputs for the festive hero, from the same live data. Photos are the
 * admin's featured picks topped up with the best deals (pickHeroShowcase), each
 * tagged with its own real discount (0 = no tag); with too few they fall back to
 * the deals banner's (or first banner's) photos.
 */
export function buildFestiveHero(data: StoreHomeData, slides: BannerSlide[]) {
  const saveByHref = new Map(data.deals.map((p) => [p.href, savingsAmount(p.price, p.originalPrice)]));
  const showcase = pickHeroShowcase(data.deals, data.featured);
  const source = slides.find((s) => s.id === 'deals') ?? slides[0];
  const photos: FestiveHeroPhoto[] = showcase.length >= HERO_SHOWCASE
    ? showcase.map((p) => ({
      src: p.image, href: p.href, name: p.name, save: savingsAmount(p.price, p.originalPrice), id: p.variable ? undefined : p.id,
      price: p.price, originalPrice: p.originalPrice, stock: p.stock, variable: p.variable, festivalOfferSetting: p.festivalOfferSetting,
    }))
    : (source?.images ?? []).map((img) => ({ ...img, save: saveByHref.get(img.href) ?? 0 }));
  return {
    photos,
    maxOff: data.deals.reduce((m, p) => Math.max(m, discountPct(p)), 0),
    dealsTotal: data.deals.length ? data.dealsTotal : 0,
    productTotal: data.productTotal,
    categoryCount: data.categories.length,
  };
}

/**
 * What each home-page shelf shows, claimed top to bottom in page order so no
 * product appears on two shelves (uniqueShelves.ts). The festive gift section
 * draws from the bottom shelves first (new arrivals) so the rows near the top
 * keep their best products.
 */
export function buildShelves(data: StoreHomeData, festive = false, heroHrefs: string[] = []) {
  const seen = new Set<string>();
  // Already on screen above the shelves: the festive hero's photos, and the
  // first few deals in the "Top deals for you" box.
  const hero = new Set(heroHrefs);
  for (const list of [data.deals, data.featured, data.bestSellers, data.newArrivals, data.dearest]) {
    for (const p of list) if (hero.has(p.href)) seen.add(p.id);
  }
  // The "Top deals for you" box skips the hero's products too (topDeals below).
  const topDeals = data.deals.filter((p) => !hero.has(p.href));
  if (topDeals.length >= TOP_DEAL_TILES) for (const p of topDeals.slice(0, TOP_DEAL_TILES)) seen.add(p.id);

  const [deals] = claimShelves([{ products: data.deals, min: MIN_ROW, whenShort: 'repeat' }], seen);
  // Premium Picks is rebuilt from what is still unseen (featured first, then the
  // dearest buyable products), so it refills to full size instead of shrinking.
  const unseen = (l: StoreProduct[]) => l.filter((p) => !seen.has(p.id));
  const fresh = buildPremiumPicks(unseen(data.featured), unseen(data.dearest));
  const [premiumPicks] = claimShelves([
    { products: fresh.length >= MIN_ROW ? fresh : data.premiumPicks, min: MIN_ROW, whenShort: 'repeat' },
  ], seen);

  // Built either way (the visitor's clock may switch the festival on before the
  // next server render), but it only takes its products off the shelves below
  // while the server already sees the festival live.
  const pools = [data.newArrivals, data.featured, data.deals, data.bestSellers];
  // Top-up for a short band: everything the home page fetched, even if shown above.
  const topUp = [...pools, data.dearest, ...data.categoryRows.map((r) => r.products)].flat();
  const giftPools = pools.map(unseen);
  const giftTiers: GiftTier[] = buildGiftTiers(giftPools, 4, topUp);
  // Only the products drawn from the unseen pools leave the shelves below; a
  // top-up is a repeat by design and must not shrink a category row.
  const freshIds = new Set(giftPools.flat().map((p) => p.id));
  if (festive) for (const t of giftTiers) for (const p of t.products) if (freshIds.has(p.id)) seen.add(p.id);

  const [bestSellers] = claimShelves([{ products: data.bestSellers, min: MIN_ROW, whenShort: 'repeat' }], seen);
  const categoryRows: StoreCategoryRow[] = [];
  for (const row of data.categoryRows) {
    if (categoryRows.length >= MAX_CATEGORY_ROWS) break;
    const [products] = claimShelves([{ products: row.products, min: MIN_ROW, whenShort: 'hide', max: CATEGORY_ROW_SIZE }], seen);
    if (products.length) categoryRows.push({ category: row.category, products });
  }
  const [newArrivals] = claimShelves([{ products: data.newArrivals, min: MIN_ROW, whenShort: 'repeat' }], seen);
  return { topDeals, deals, premiumPicks, giftTiers, bestSellers, categoryRows, newArrivals };
}

/** The six New Year banners: each points at a shelf and shows a product from it; an empty shelf has none. */
export function buildNewYearBanners(shelves: Pick<ReturnType<typeof buildShelves>, 'premiumPicks' | 'bestSellers' | 'newArrivals' | 'categoryRows'>): { large: NewYearBanner[]; small: NewYearBanner[] } {
  const banner = (title: string, href: string, products: StoreProduct[], text?: string): NewYearBanner[] => {
    const image = products.find((p) => p.image)?.image;
    return image ? [{ title, text, href, image }] : [];
  };
  return {
    large: [
      ...banner('Premium Picks', '/products?sort=price_desc', shelves.premiumPicks, 'Handpicked upgrades for performance, style and comfort.'),
      ...banner('Best Sellers', '/products?sort=sales_desc', shelves.bestSellers, 'Customer favourites, trusted across India.'),
      ...banner('New Arrivals', '/products', shelves.newArrivals, 'The latest car upgrades now in store.'),
    ],
    // The category's own studio picture: a product photo can be a collage or an advert.
    small: shelves.categoryRows.flatMap((row) => {
      const title = `Top in ${row.category.name}`;
      return row.category.image ? [{ title, href: row.category.href, image: row.category.image }] : banner(title, row.category.href, row.products);
    }),
  };
}

/**
 * The light, Amazon-style store home page: dark header (for the white logo), green
 * category bar, offers carousel with overlapping category cards, then product
 * shelves — every one from live data, empty shelves skipped.
 */
export default function StoreHome({
  data,
  freeDelivery = false,
  festive = false,
  couponOffer = null,
}: {
  data: StoreHomeData;
  /** A festival theme is live (server read). Only decides whether the gift section claims products. */
  festive?: boolean;
  /** Black Friday free-delivery offer live at checkout (server); gates the seal. */
  freeDelivery?: boolean;
  /** The open coupon offer (server); the banner's "Generate coupon" button shows only with one. */
  couponOffer?: HomeCouponOffer | null;
}) {
  // The header, the admin promo strip and the footer come from the root layout
  // (ConditionalHeader / ConditionalPromoBanner / ConditionalFooter), exactly as on
  // every other page. The home page used to render its own copies and rely on
  // the layout hiding its versions on '/'; on Vercel the ISR-regenerated home
  // page rendered BOTH, so customers saw two headers and two footers.
  // One clock for "2 weeks ago" on both server and browser (see reviewFormat.ts).
  const renderedAt = data.renderedAt ?? Date.now();
  const slides = buildSlides(data);
  const festiveHero = buildFestiveHero(data, slides);
  // The hero's rating badge links to the reviews section, so it shows only when
  // that section renders (ReviewStrip needs at least one review) AND there is a
  // trustworthy site-wide score (toReviewSummary: MIN_SUMMARY_REVIEWS+ reviews).
  const heroRating = data.reviews.length > 0 ? data.reviewSummary ?? null : null;
  const shelves = buildShelves(data, festive, festive ? festiveHero.photos.slice(0, 3).map((p) => p.href) : []);
  return (
    <FestiveScope className="sh sh-theme">
      <main className="sh-main">
        {/* The page's one H1, for search engines and screen readers; the banner
            titles below are the visible headlines. */}
        <h1 className="sh-sr-only">Autobacs India — car parts, accessories and upgrades online</h1>
        {/* While the admin festival theme is live the banner carousel gives way to
            the festive hero; everything else stays where customers expect it. */}
        <FestiveSwitch
          festive={<FestiveHero {...festiveHero} freeDelivery={freeDelivery} rating={heroRating} couponOffer={couponOffer} slides={slides} />}
          normal={<HeroBanners slides={slides} rating={heroRating} couponOffer={couponOffer} />}
        />
        <div className="sh-content">
          {/* New Year: the owner's green design, top to bottom, ahead of the usual shelves. */}
          <NewYearGate>
            <div className="ny-top">
              <NewYearCountBar maxOff={festiveHero.maxOff} dealsTotal={festiveHero.dealsTotal} />
              <NewYearCategories categories={data.categories} />
              <NewYearDeals photos={festiveHero.photos} />
              <NewYearBanners {...buildNewYearBanners(shelves)} />
              <BrandStrip brands={data.brands} title="Shop by Brand" moreHref="/brands" />
              <ShopByVehicleCard title="Find Parts for Your Vehicle" text="Get the right parts that fit your car." cta="Find Parts" />
              <TrustStrip />
            </div>
          </NewYearGate>
          <NewYearGate off>
            <CategoryCards categories={data.categories} deals={shelves.topDeals} />
            <FestiveOffers maxOff={festiveHero.maxOff} dealsTotal={festiveHero.dealsTotal} freeDelivery={freeDelivery} />
          </NewYearGate>
          <DealsShelf products={shelves.deals} />
          <ProductRow
            id="sh-premium"
            title="Premium Picks"
            subtitle="Our finest upgrades, hand-picked"
            href="/products?sort=price_desc"
            products={shelves.premiumPicks}
          />
          <GiftSection tiers={shelves.giftTiers} />
          <ProductRow
            id="sh-best"
            title="Best Sellers"
            subtitle="Most bought by our customers"
            href="/products?sort=sales_desc"
            products={shelves.bestSellers}
            rankBadges={3}
          />
          <NewYearGate off><TrustStrip /></NewYearGate>
          {/* Customer reviews sit with the trust strip, mid-page, instead of after
              the brand logos at the very bottom where most visitors never got. */}
          <ReviewStrip
            reviews={data.reviews}
            summary={data.reviewSummary ?? null}
            now={renderedAt}
            googleReviewUrl={data.googleReviewUrl ?? null}
          />
          <InstallerHomeSection />
          {shelves.categoryRows.map((row) => (
            <ProductRow
              key={row.category.slug}
              id={`sh-cat-${row.category.slug}`}
              title={`Top in ${row.category.name}`}
              href={row.category.href}
              products={row.products}
            />
          ))}
          <ProductRow
            id="sh-new"
            title="New Arrivals"
            subtitle="Fresh additions to the catalogue"
            href="/products"
            products={shelves.newArrivals}
          />
          <NewYearGate off><BrandStrip brands={data.brands} /></NewYearGate>
          <FestiveWish />
        </div>
      </main>
    </FestiveScope>
  );
}
