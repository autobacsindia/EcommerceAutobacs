/**
 * Next.js Data Cache tag builders — the single source of truth for which tags a
 * write path hands to services/frontendRevalidator.js.
 *
 * Why this file exists: the tags were previously inlined per controller, which
 * let them drift apart. Two classes of bug came out of that drift:
 *
 *   1. A frontend page tagged its fetch with a name no producer could emit (the
 *      catalog listing used the bare 'products'; the revalidator's allowlist only
 *      passes `home: product: category: nav: seo: blog: careers:` prefixes), so
 *      the page served stale until its `revalidate` window expired.
 *   2. Bulk paths emitted only the coarse collection tag and skipped the
 *      per-entity tag, leaving every edited detail page stale.
 *
 * Ordering contract: COARSE TAGS FIRST. The revalidator sends tags in batches of
 * 20 and stops at a MAX_TOTAL_TAGS ceiling, so a bulk write with hundreds of
 * slugs must not push the collection-level tags past that ceiling.
 *
 * Every tag returned here must keep an allowlisted prefix — both the revalidator
 * and the frontend /api/revalidate route drop anything else silently.
 */

/** Coarse tags refreshed by ANY product write: home featured grid + /products. */
const PRODUCT_COLLECTION_TAGS = ['home:products', 'product:list'];

/** Coarse tags refreshed by ANY category write: home grid, nav menu, /categories. */
const CATEGORY_COLLECTION_TAGS = ['home:categories', 'nav:categories', 'category:list'];

/**
 * Tags for a product write.
 * @param {{slug?: string}|null} product  the written product (post-write doc)
 */
export const productTags = (product) => [
  ...PRODUCT_COLLECTION_TAGS,
  ...(product?.slug ? [`product:${product.slug}`] : []),
];

/**
 * Tags for a bulk product write. Collection tags first, then one PDP tag per
 * affected slug — the revalidator batches these across several requests and
 * drops only the tail if the total exceeds its ceiling.
 * @param {Array<{slug?: string}>} products
 */
export const productBulkTags = (products = []) => [
  ...PRODUCT_COLLECTION_TAGS,
  ...products.map((p) => p?.slug).filter(Boolean).map((slug) => `product:${slug}`),
];

/**
 * Tags for a category write.
 * @param {{slug?: string}|null} category
 */
export const categoryTags = (category) => [
  ...CATEGORY_COLLECTION_TAGS,
  ...(category?.slug ? [`category:${category.slug}`] : []),
];

/** Tags for a careers/JobPosting write — /careers renders one server-fetched list. */
export const careersTags = () => ['careers:list'];

/**
 * Tags for an Installer write: the /installers list (map + home section) and the
 * detail page of every slug the write touched (old and new on a rename).
 */
export const installerTags = (slugs = []) => [
  'installer:list',
  ...[...new Set(slugs.filter(Boolean))].map((slug) => `installer:${slug}`),
];

/**
 * Tags for a promo-banner write.
 *
 * One tag, because there is one banner: it is fetched server-side in the root
 * layout and on the home page, and both fetches carry this single tag. Any write
 * — create, edit, toggle, delete — refreshes every storefront page that holds it.
 */
export const promoBannerTags = () => ['promo:banner'];

/** Tags for a festival-theme write — the root layout reads it under this tag. */
export const festivalThemeTags = () => ['promo:festival-theme'];

/**
 * Tags for a festival-offer (Diwali price offer) write. The root layout reads the
 * public offer under this tag, so every cached storefront page (cards, PDP price,
 * JSON-LD) re-renders with the offer on/off as soon as the admin saves.
 */
export const festivalOfferTags = () => ['promo:festival-offer'];

/** Tags for the home page's "Generate coupon" button (GET /qr-offers). */
export const qrCouponTags = () => ['promo:qr-coupon'];

/**
 * Tags for a media article write. Only blog-type articles have a cached public
 * page (/blog/[slug] on the storefront) and feed the home journal shelf; press,
 * gallery and video items render client-side and need no Data Cache refresh.
 * @param {{slug?: string, type?: string}|null} article
 */
export const articleTags = (article) => {
  if (article?.type && article.type !== 'blog') return [];
  return ['home:journal', ...(article?.slug ? [`blog:${article.slug}`] : [])];
};

/**
 * Tags for a Spin-to-Win campaign or prize write.
 *
 * One tag, because there is one teaser: the home hero server-fetches
 * GET /spin/public/live and carries this tag (see the frontend's homeData.ts).
 * Emitted from purgeSpinCache(), which every campaign and prize write already
 * calls — so the Redis purge and the Next Data Cache purge can never drift apart.
 *
 * NOTE: a campaign EXPIRING writes nothing, so no tag can fire at `endsAt`. The
 * teaser endpoint re-checks the window on every read and the hero hides the slide
 * client-side once `endsAt` passes; this tag covers operator actions only.
 */
export const spinTags = () => ['home:spin'];

/**
 * Tags for a press-coverage write (create / edit / delete).
 *
 * The /media page reads press client-side, but the home page's "As featured in"
 * strip server-fetches GET /media/press with this tag, so without it a new or
 * unpublished press item would linger on the home page for the 300s ISR window.
 */
export const pressTags = () => ['home:press'];

export default { productTags, productBulkTags, categoryTags, careersTags, articleTags, promoBannerTags, festivalThemeTags, festivalOfferTags, qrCouponTags, spinTags, pressTags };
