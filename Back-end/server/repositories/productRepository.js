/**
 * Product Repository - DATA ACCESS LAYER ONLY
 * 
 * This layer is responsible for:
 * - Direct database operations
 * - Query building
 * - Data transformation from DB format
 * 
 * NO business logic should be here!
 */

import Product from '../models/Product.js';
import Category from '../models/Category.js';
import Vehicle from '../models/Vehicle.js';
import Brand from '../models/Brand.js';
import { STOCK_STATUS } from '../utils/stockStatus.js';
import mongoose from 'mongoose';
import { QUERY_TIMEOUTS } from '../config/db.js';

class ProductRepository {
  /**
   * Sitemap data: active, indexable products with a minimal projection
   * (slug + updatedAt only). Excludes seo.noindex products. The pre-find hook
   * already scopes to deletedAt: null.
   *
   * ⚠️ The sort MUST stay total — `updatedAt` alone is not unique, and the
   * caller pages this endpoint with skip/limit. With a non-total sort MongoDB
   * is free to order tied documents differently per query, so a document can
   * land on page 2 in one call and page 3 in the next: it is returned twice and
   * another is never returned at all. On production that silently cost the
   * sitemap 46 of 931 products — 931 rows came back across 4 pages carrying
   * only 885 distinct slugs. Bulk writes stamp many products with an identical
   * `updatedAt`, so ties are the norm here, not an edge case. `_id` is unique,
   * which makes the ordering total and skip/limit deterministic.
   */
  async findSitemap({ limit = 250, skip = 0 } = {}) {
    return Product.find({
      isActive: true,
      slug: { $exists: true, $nin: [null, ''] },
      'seo.noindex': { $ne: true },
    })
      .select('slug updatedAt')
      .sort({ updatedAt: -1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean()
      .maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * Count of indexable products — drives sitemap shard planning.
   * countDocuments does NOT trigger the /^find/ soft-delete hook, so
   * deletedAt: null is set explicitly here.
   */
  /**
   * Current + previous slugs of every PUBLIC product, for the old-URL redirect map
   * (services/slugRedirectService.js). All public slugs are returned, not just
   * renamed ones, so the map can refuse an old slug another product now owns.
   * Bounded by the catalogue (~1,400) and projected to two small fields.
   */
  async findSlugsForRedirects() {
    return Product.find({ isActive: true, deletedAt: null, slug: { $exists: true, $nin: [null, ''] } })
      .select('slug previousSlugs')
      .limit(50000)
      .lean()
      .maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /** Soft-deleted products, for the redirect map (old URL → its category). */
  async findDeletedForRedirects() {
    return Product.find({ deletedAt: { $ne: null }, slug: { $exists: true, $nin: [null, ''] } })
      .setOptions({ includeDeleted: true })
      .select('slug previousSlugs categories')
      .limit(50000)
      .lean()
      .maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /** Any product, deleted ones included, with only the fields a redirect needs. */
  async findForRedirect(id) {
    return Product.findById(id).setOptions({ includeDeleted: true }).select('name slug previousSlugs isActive').lean();
  }

  /** True when a LIVE product currently answers on this slug. */
  async existsLiveSlug(slug) {
    return Boolean(await Product.exists({ slug, isActive: true }));
  }

  async countSitemap() {
    return Product.countDocuments({
      isActive: true,
      deletedAt: null,
      slug: { $exists: true, $nin: [null, ''] },
      'seo.noindex': { $ne: true },
    }).maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * Meta (Facebook/Instagram) catalogue feed data.
   *
   * Same visibility rules as the sitemap — active, non-noindex, has a slug — but a
   * richer projection because the feed carries price/stock/brand/images and the
   * per-variant rows of variable products. Out-of-stock items are INCLUDED on
   * purpose: Meta expects them present (marked `out of stock`) so ad delivery
   * pauses rather than the item vanishing and its ad history resetting.
   *
   * `wpId` / `variants.wpVariationId` are what let the feed reproduce the exact
   * retailer_id the old Facebook-for-WooCommerce plugin wrote, so Meta updates the
   * existing catalogue items in place instead of creating duplicates.
   *
   * Also feeds the Google Merchant Center feed, which needs two extra fields:
   * `sku` (emitted as MPN — brand + MPN is the identifier pair Google accepts for
   * parts with no GTIN) and `categories` (populated to names for `product_type`).
   * Both are cheap and both improve the Meta feed too, so one projection serves
   * both channels rather than two near-identical reads of the same collection.
   */
  async findForFeed() {
    return Product.find({
      isActive: true,
      slug: { $exists: true, $nin: [null, ''] },
      'seo.noindex': { $ne: true },
    })
      .select(
        'name shortDescription description slug price originalPrice salePrice ' +
        'saleEndsAt stock brand images wpId productType variants updatedAt ' +
        'sku categories festivalOfferSetting festivalOfferVariantSettings'
      )
      .populate({ path: 'categories', select: 'name' })
      .sort({ updatedAt: -1 })
      .lean()
      .maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * One page of the admin "Export to Excel" catalogue, keyset-paged on `_id` so the
   * read stays bounded however large the catalogue grows. Drafts ARE included —
   * this is the admin's whole working catalogue, not the storefront — but
   * soft-deleted products are not (`deletedAt: null` also matches a missing field).
   * Only the first image is read; the export carries one image link per row.
   */
  async findForExport({ afterId = null, limit = 500 } = {}) {
    return Product.find({ deletedAt: null, ...(afterId && { _id: { $gt: afterId } }) })
      .select({
        name: 1, sku: 1, slug: 1, brand: 1, categories: 1, compatibleVehicles: 1,
        price: 1, originalPrice: 1, saleEndsAt: 1, stock: 1, isActive: 1,
        productType: 1, variants: 1, updatedAt: 1, images: { $slice: 1 },
      })
      .sort({ _id: 1 })
      .limit(limit)
      .lean()
      .maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /** First image of each live product among `ids` (supplier enquiries show it to suppliers). */
  /** Name + packed weight (shippingSize.weightKg; null = not measured yet). */
  async findShippingWeights(ids) {
    return Product.find({ _id: { $in: ids }, deletedAt: null })
      .select('name shippingSize.weightKg')
      .limit(ids.length)
      .lean();
  }

  async findImages(ids) {
    return Product.find({ _id: { $in: ids }, deletedAt: null })
      .select('images')
      .limit(ids.length)
      .lean();
  }

  /** Live products among `ids`, with what the audit and the cache purge need. */
  async findForFestivalOfferChange(ids) {
    return Product.find({ _id: { $in: ids }, deletedAt: null })
      .select('name slug festivalOfferSetting')
      .limit(ids.length)
      .lean();
  }

  /**
   * Apply one Diwali offer setting to many products; null removes it (Automatic).
   * `timestamps: false`: not a content change, so the sitemap's lastmod stays put.
   */
  async setFestivalOfferSetting(ids, stored) {
    const update = stored
      ? { $set: { festivalOfferSetting: stored } }
      : { $unset: { festivalOfferSetting: 1 } };
    const res = await Product.updateMany(
      { _id: { $in: ids }, deletedAt: null },
      update,
      { timestamps: false, runValidators: true },
    );
    return res.modifiedCount;
  }

  /** One live product with what the per-model Diwali offer save needs. */
  async findForFestivalOfferEdit(id) {
    return Product.findOne({ _id: id, deletedAt: null })
      .select('name slug productType festivalOfferSetting festivalOfferVariantSettings variants._id variants.label')
      .lean();
  }

  /**
   * Write the product-level setting and the per-model list in ONE update, so the box
   * can never be half-saved. The filter requires every referenced model to still
   * exist: a model deleted by a concurrent product save makes this match nothing
   * (the caller answers 409) instead of storing an orphaned entry.
   * @returns {Promise<boolean>} whether the product matched
   */
  async setFestivalOfferFull(id, stored, entries) {
    const variantIds = entries.map((e) => e.variantId);
    const filter = { _id: id, deletedAt: null, ...(variantIds.length && { 'variants._id': { $all: variantIds } }) };
    const update = {
      ...(stored ? { $set: { festivalOfferSetting: stored } } : { $unset: { festivalOfferSetting: 1 } }),
    };
    if (entries.length) update.$set = { ...(update.$set || {}), festivalOfferVariantSettings: entries };
    else update.$unset = { ...(update.$unset || {}), festivalOfferVariantSettings: 1 };
    const res = await Product.updateOne(filter, update, { timestamps: false, runValidators: true });
    return res.matchedCount > 0;
  }

  /** A product with its Carkart trade price, for the admin editor (services/tradePriceService.js). */
  async findForTradePrice(id) {
    return Product.findOne({ _id: id, deletedAt: null })
      .select('tradePricing name slug productType price originalPrice variants._id variants.label variants.price variants.originalPrice')
      .lean();
  }

  /**
   * Live products with their trade price, for the Carkart buyer API only
   * (services/supplierPortal/shop). Never call this for a public response.
   */
  async findLiveWithTradePrice(ids, { detail = false } = {}) {
    const q = Product.find({ _id: { $in: ids }, isActive: true, deletedAt: null })
      .select('tradePricing name brand sku images productType stock price originalPrice saleEndsAt '
        + 'variants._id variants.label variants.sku variants.stock variants.price variants.originalPrice variants.saleEndsAt variants.imageKey'
        + (detail ? ' shortDescription specifications packageContents compatibleVehicles vehicleFitYears' : ''))
      .limit(ids.length);
    if (detail) q.populate({ path: 'compatibleVehicles', select: 'make model', options: { limit: 200 } });
    return q.lean();
  }

  /**
   * Write or clear the trade price. The filter requires every priced model to still
   * exist, as setFestivalOfferFull does. `updatedAt` is left alone: it is public
   * (sitemap, feeds) and nothing public changed.
   * @returns {Promise<boolean>} whether the product matched
   */
  async setTradePricing({ _id, productType }, stored) {
    const ids = (stored?.variants || []).map((v) => v.variantId);
    const res = await Product.updateOne(
      { _id, deletedAt: null, productType: productType || 'simple', ...(ids.length && { 'variants._id': { $all: ids } }) },
      stored ? { $set: { tradePricing: stored } } : { $unset: { tradePricing: 1 } },
      { timestamps: false, runValidators: true },
    );
    return res.matchedCount > 0;
  }

  /**
   * One keyset page of products that are not on Automatic. `mode` narrows to
   * none/custom. The `$type` must stay in BOTH cases: it is what proves to the planner
   * that the partial index covers this query. Without it a mode filter walks `_id`
   * instead (measured: 2,501 documents read to return 51 from a 5,000 product catalogue).
   */
  async findFestivalOfferExceptions({ mode = null, afterId = null, limit = 50 } = {}) {
    return Product.find({
      'festivalOfferSetting.mode': mode ? { $type: 'string', $eq: mode } : { $type: 'string' },
      deletedAt: null,
      ...(afterId && { _id: { $gt: afterId } }),
    })
      .select('name slug price productType priceMin priceMax isActive festivalOfferSetting')
      .sort({ _id: 1 })
      .limit(limit)
      .lean()
      .maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /** Live products among `ids`, with what a size-class change needs (sizes for "Automatic"). */
  async findForShippingClassChange(ids) {
    return Product.find({ _id: { $in: ids }, deletedAt: null })
      .select('name slug shippingClass shippingClassSource shippingSize listedSize')
      .limit(ids.length)
      .lean();
  }

  /**
   * Set one class (+ who decided it) on many products. `timestamps: false`: an
   * internal shipping field, not a content change, so the sitemap's lastmod stays put.
   */
  async setShippingClass(ids, { shippingClass, shippingClassSource }) {
    const res = await Product.updateMany(
      { _id: { $in: ids }, deletedAt: null },
      { $set: { shippingClass, shippingClassSource } },
      { timestamps: false, runValidators: true },
    );
    return res.modifiedCount;
  }

  /**
   * One keyset page of products in a size class; `shippingClass: null` = not set
   * yet (a `null` match also covers products saved before the field existed).
   * Drafts included: this is the admin's working catalogue.
   */
  async findByShippingClass({ shippingClass = null, afterId = null, limit = 50 } = {}) {
    return Product.find({
      shippingClass,
      deletedAt: null,
      ...(afterId && { _id: { $gt: afterId } }),
    })
      .select('name slug isActive shippingClass shippingClassSource')
      .sort({ _id: 1 })
      .limit(limit)
      .lean()
      .maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * Set the SEO team's status on one product. `timestamps: false` keeps
   * `updatedAt` untouched — a review marker is not a content change.
   * @returns {Promise<object|null>} `{ _id, seoReview }`, or null if not found
   */
  async setSeoReview(productId, { status, userId }) {
    return Product.findOneAndUpdate(
      { _id: productId, deletedAt: null },
      { $set: { 'seoReview.status': status, 'seoReview.updatedBy': userId, 'seoReview.updatedAt': new Date() } },
      { new: true, timestamps: false, runValidators: true, projection: { seoReview: 1 } },
    ).lean();
  }

  /** Product names by id, for the GTM leads sheet. Lean; Map of id → name. */
  async findNamesByIds(ids) {
    if (!ids?.length) return new Map();
    // Soft-deleted products included: their name is still the right answer.
    const rows = await Product.find({ _id: { $in: ids } }).select('name').lean();
    return new Map(rows.map((p) => [String(p._id), p.name || null]));
  }

  /**
   * The LIVE, publicly visible products among `ids`, with only what a reel's product
   * block shows (services/reelService.js). Inactive and soft-deleted products are
   * absent from the result — that absence is what hides their reels from the feed.
   * Lean, projected, bounded by `ids`.
   * @returns {Promise<Map<string, object>>}
   */
  async findReelCardsByIds(ids) {
    if (!ids?.length) return new Map();
    const rows = await Product.find({ _id: { $in: ids }, isActive: true, deletedAt: null })
      .select('name slug images price originalPrice saleEndsAt averageRating totalReviews stock productType priceMin priceMax festivalOfferSetting')
      .limit(ids.length)
      .lean();
    return new Map(rows.map((p) => [String(p._id), p]));
  }

  /**
   * Name and return policy of the given products (deleted ones included — an order line
   * keeps pointing at a product after it leaves the catalogue). Lean, bounded by `ids`.
   * @returns {Promise<Map<string, {name: string, returnPolicy?: object}>>}
   */
  async findReturnPolicies(ids) {
    const rows = await Product.find({ _id: { $in: ids } }).select('name returnPolicy').lean();
    return new Map(rows.map((p) => [String(p._id), p]));
  }

  /**
   * SKUs for a set of products — the product's own and each variant's — for the
   * team panel's order view (procurement quotes them to suppliers). One query, by
   * _id; lean. Map of product id → { sku, variants: Map(variant id → sku) }.
   */
  async findSkusByIds(ids) {
    if (!ids?.length) return new Map();
    const rows = await Product.find({ _id: { $in: ids } }).select('sku variants._id variants.sku').lean();
    return new Map(rows.map((p) => [String(p._id), {
      sku: p.sku || null,
      variants: new Map((p.variants || []).map((v) => [String(v._id), v.sku || null])),
    }]));
  }

  /**
   * Find products by query
   */
  async find(query, options = {}) {
    const {
      limit = 24,
      skip = 0,
      sort = { createdAt: -1 },
      populate = []
    } = options;

    let queryBuilder = Product.find(query);

  // Apply populate
    if (populate.length > 0) {
      populate.forEach(pop => {
        queryBuilder = queryBuilder.populate(pop.path, pop.select);
      });
    }

    // Apply sort, skip, limit
    return queryBuilder
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .lean()
      .maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * Find single product by ID
   */
  async findById(productId, populate = []) {
    let query = Product.findById(productId);
    
    if (populate.length > 0) {
      populate.forEach(pop => {
        query = query.populate(pop.path, pop.select);
      });
    }

    return query;
  }

  /**
   * Lightweight availability view for the back-in-stock feature: just the fields
   * needed to validate a notify-me request, resolve a variant, and build the email
   * (no heavy `description`). Lean — read-only.
   */
  async findStockView(productId) {
    return Product.findById(productId)
      .select('name slug stock variants productType images')
      .lean();
  }

  /** Price and availability only, for the price-drop check. Lean. */
  async findPriceView(productId) {
    return Product.findById(productId)
      .select('name slug isActive stock price originalPrice saleEndsAt variants._id variants.label variants.stock variants.price variants.originalPrice variants.saleEndsAt')
      .lean();
  }

  /**
   * Stock-view for a set of products (admin Stock Requests list). Lean.
   */
  async findStockViewByIds(ids) {
    return Product.find({ _id: { $in: ids } })
      .select('name slug stock variants productType images')
      .lean();
  }

  /**
   * Find single product by slug
   */
  async findBySlug(slug, populate = []) {
    let query = Product.findOne({ slug, isActive: true });
    
    if (populate.length > 0) {
      populate.forEach(pop => {
        query = query.populate(pop.path, pop.select);
      });
    }

    return query;
  }

  /**
   * Find featured products
   */
  async findFeatured(limit = 6) {
    return Product.find({ isActive: true, isFeatured: true })
      .populate('categories', 'name slug')
      .limit(Number(limit))
      .sort({ createdAt: -1 })
      .lean()
      .maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * Find products on offer/discount, paginated. Mirrors the page/skip/count shape
   * `_searchWithMongoDB` uses for the main listing, so the offers endpoint can return
   * the same `{total, pages, currentPage, hasNext, hasPrev}` the frontend already
   * knows how to render (`normalizeProductsResponse` + the shared `Pagination`
   * component) instead of a bespoke shape.
   */
  async findOnOffer({ page = 1, limit = 24 } = {}) {
    const now = new Date();
    const skip = (Number(page) - 1) * Number(limit);

    const query = {
      isActive: true,
      $and: [
        {
          $or: [
            { isOfferFeatured: true },
            { $expr: { $gt: ['$originalPrice', '$price'] } }
          ]
        },
        {
          $or: [
            { offerStartDate: { $exists: false } },
            { offerStartDate: null },
            { offerStartDate: { $lte: now } }
          ]
        },
        {
          $or: [
            { offerEndDate: { $exists: false } },
            { offerEndDate: null },
            { offerEndDate: { $gte: now } }
          ]
        }
      ]
    };

    const [products, total] = await Promise.all([
      Product.find(query)
        .populate('categories', 'name slug')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(Number(limit))
        .lean()
        .maxTimeMS(QUERY_TIMEOUTS.listing),
      Product.countDocuments(query).maxTimeMS(QUERY_TIMEOUTS.listing)
    ]);

    return { products, total };
  }

  /**
   * Find vehicle by ID or slug with progressive fallback.
   *
   * The public vehicles page uses static slugs (e.g. "hyundai", "bmw") that may
   * not exactly match the DB slugs (e.g. "hyundai-creta", "bmw-x5"). We try
   * four strategies in order so stale/partial slugs still resolve correctly:
   *
   * 1. ObjectId lookup (fastest path)
   * 2. Exact slug match
   * 3. Slug-prefix match — "hyundai" matches "hyundai-creta"
   * 4. Normalised match — strips non-alphanumerics, handles "isuzu-dmax" ↔ "isuzu-d-max"
   * 5. Make-name match — treats identifier as a make name (last resort)
   */
  async findVehicleByIdOrSlug(identifier) {
    const { default: Vehicle } = await import('../models/Vehicle.js');

    if (this.isValidObjectId(identifier)) {
      return Vehicle.findById(identifier);
    }

    // 2. Exact slug
    const exact = await Vehicle.findOne({ slug: identifier, isActive: true });
    if (exact) return exact;

    // 3. Slug prefix — identifier is a leading portion of the full slug
    //    e.g. "hyundai" matches "hyundai-creta", "bmw" matches "bmw-x5"
    const safeId = identifier.replace(/[^a-zA-Z0-9-]/g, '');
    if (safeId.length >= 2) {
      const prefix = await Vehicle.findOne({
        slug: { $regex: new RegExp(`^${safeId}-`, 'i') },
        isActive: true,
      }).sort({ slug: 1 });
      if (prefix) return prefix;
    }

    // 4. Normalised slug — strip non-alphanumeric chars from both sides
    //    handles "isuzu-dmax" ↔ "isuzu-d-max" (both normalise to "isuzudmax")
    const norm = identifier.replace(/[^a-z0-9]/gi, '').toLowerCase();
    if (norm.length >= 3) {
      const allActive = await Vehicle.find({ isActive: true }).select('_id slug').lean();
      const hit = allActive.find(v =>
        v.slug.replace(/[^a-z0-9]/g, '').toLowerCase().startsWith(norm)
      );
      if (hit) return Vehicle.findById(hit._id);
    }

    // 5. Make-name fallback — treat the identifier as a vehicle make
    const makeQuery = identifier.replace(/-/g, ' ');
    return Vehicle.findOne({
      make: { $regex: new RegExp(`^${makeQuery}$`, 'i') },
      isActive: true,
    });
  }

  /**
   * Get all active brands for the storefront "Shop by brand" list.
   *
   * Car makes (`type: 'make'` — Jeep, Toyota…) are excluded: they belong to the
   * "shop by vehicle" journey, and listing one beside parts manufacturers tells a
   * shopper that Jeep makes accessories. A make only ever surfaced here when a
   * product carried its name as `brand` (the list hides zero-product rows), which
   * is how "Jeep" appeared. The make row itself stays active for make-facing UIs.
   */
  async findAllBrands() {
    const { default: Brand } = await import('../models/Brand.js');
    return Brand.find({ isActive: true, type: { $ne: 'make' } }).sort({ name: 1 }).lean();
  }

  /**
   * Which of the given vehicle ids have at least one active product mapped to
   * them. Drives the vehicle sitemap, so a vehicle with no products is never
   * submitted as an empty listing page.
   */
  async distinctCompatibleVehicles(vehicleIds) {
    if (!vehicleIds?.length) return [];
    return Product.distinct('compatibleVehicles', {
      compatibleVehicles: { $in: vehicleIds },
      isActive: true,
    }).maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * Count products by brand
   */
  async countProductsByBrand(brandNames) {
    return Product.aggregate([
      {
        $match: {
          brand: { $in: brandNames },
          isActive: true
        }
      },
      {
        $group: {
          _id: '$brand',
          count: { $sum: 1 }
        }
      }
    ]).option({ maxTimeMS: QUERY_TIMEOUTS.aggregation });
  }

  /**
   * Count total products matching query
   */
  async count(query) {
    return Product.countDocuments(query).maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * Active product ids grouped by category id. Returns
   * [{ _id: categoryId, ids: [productId, …] }] — the DISTINCT set of products
   * tagged with each category (a product tagged with N categories appears in N
   * groups, once each). Callers union these sets up the category tree so a
   * subtree total counts each product ONCE even when it's tagged with both a
   * hub and a descendant; a plain $sum would double-count those and inflate the
   * badge above the listing's distinct total. Mirrors SearchService.getFacets.
   */
  async distinctActiveIdsByCategory() {
    return Product.aggregate([
      { $match: { isActive: true, categories: { $exists: true, $ne: [] } } },
      { $unwind: '$categories' },
      { $group: { _id: '$categories', ids: { $addToSet: '$_id' } } }
    ]).option({ maxTimeMS: QUERY_TIMEOUTS.aggregation });
  }

  /**
   * Get product stock status by ID. Missing product → treated as out of stock.
   */
  async getStock(productId) {
    const product = await Product.findById(productId, 'stock');
    return product?.stock ?? STOCK_STATUS.OUT;
  }

  /**
   * Set product stock status ('in' | 'low' | 'out' | 'backorder').
   */
  async updateStock(productId, status) {
    return Product.updateOne(
      { _id: productId },
      { stock: status }
    );
  }

  /**
   * Create new product
   */
  async create(productData) {
    return Product.create(productData);
  }

  /**
   * Update product
   */
  async update(productId, updateData) {
    return Product.findByIdAndUpdate(productId, updateData, { new: true });
  }

  /**
   * Delete product
   */
  async delete(productId) {
    return Product.findByIdAndDelete(productId);
  }

  /**
   * Time-boxed sales whose window has closed (saleEndsAt <= now). Minimal
   * projection — the sweep only needs the ids and the two prices to revert.
   * The pre-find hook already scopes to deletedAt: null.
   */
  async findExpiredSales(now = new Date(), limit = 500) {
    // `slug` is projected so the sweep can hand per-PDP revalidation tags to the
    // frontend revalidator — an expired sale moves the price UP, and a stale PDP
    // would keep advertising the lower sale price.
    return Product.find({ saleEndsAt: { $ne: null, $lte: now } })
      .select('_id price originalPrice slug')
      .limit(limit)
      .lean();
  }

  /**
   * Revert one expired sale: charged price moves UP to originalPrice, and the
   * sale markers (originalPrice slash + saleEndsAt window) are cleared. Uses
   * findByIdAndUpdate so the post-update hook re-syncs Elasticsearch.
   */
  async revertExpiredSale(productId, revertPrice) {
    return Product.findByIdAndUpdate(
      productId,
      { $set: { price: revertPrice }, $unset: { originalPrice: '', saleEndsAt: '' } },
      { new: true }
    );
  }

  /**
   * Check if product exists
   */
  async exists(productId) {
    const count = await Product.countDocuments({ _id: productId });
    return count > 0;
  }

  /**
   * Validate MongoDB ObjectId
   */
  isValidObjectId(id) {
    return mongoose.Types.ObjectId.isValid(id);
  }

  /**
   * What the product-card delivery-fee estimate needs, for a bounded list of ids:
   * active SIMPLE products only (a variable product's card shows a "From" price, not
   * one model's box). Lean + projected; the caller caps the id list.
   */
  async findCardFeeInputs(ids) {
    const valid = ids.filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (!valid.length) return [];
    return Product.find(
      { _id: { $in: valid }, isActive: true, productType: { $ne: 'variable' } },
      {
        price: 1, originalPrice: 1, saleEndsAt: 1, stock: 1, categories: 1,
        shippingSize: 1, listedSize: 1, shippingClass: 1, packingFee: 1, festivalOfferSetting: 1,
      },
    ).lean().maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * What the delivery estimate needs per product (size inputs + categories for the
   * category guess). Variable products included: variants share the parent's box.
   */
  async findDeliveryEstimateInputs(ids) {
    const valid = ids.filter((id) => mongoose.Types.ObjectId.isValid(id));
    if (!valid.length) return [];
    return Product.find(
      { _id: { $in: valid }, isActive: true },
      { categories: 1, shippingSize: 1, listedSize: 1, shippingClass: 1 },
    ).lean().maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * Find active product by ID (requires isActive: true)
   */
  async findActiveById(productId, session = null) {
    let q = Product.findOne({ _id: productId, isActive: true });
    if (session) q = q.session(session);
    return q;
  }

  // Stock is a coarse status (not a quantity), so orders no longer deduct or
  // restore per-unit stock. Availability is enforced by checking that a
  // product is not marked out of stock; see orderService.validateAndPriceItems.

  /**
   * Get text search suggestions
   */
  async getSuggestions(query, limit = 10) {
    return Product.find(
      { $text: { $search: query }, isActive: true },
      { score: { $meta: 'textScore' }, name: 1, slug: 1 }
    )
      .sort({ score: { $meta: 'textScore' } })
      .limit(limit)
      .select('name slug')
      .lean()
      .maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * Reset `salesScore` to 0 for products outside the scored set.
   *
   * Exists on the repository (rather than as a direct model call in
   * salesScoreService) because direct model imports outside repositories/ are
   * eslint-forbidden. Scoped to documents that currently have a non-zero score, so
   * this stays a small targeted write rather than a full-collection update that
   * would churn the change stream feeding the Atlas index on every nightly run.
   */
  /**
   * Bulk-apply computed `salesScore` values.
   *
   * `ordered: false` so one bad operation cannot abort the rest of a nightly
   * recompute. Bypassing Mongoose middleware is safe here specifically because
   * Atlas Search indexes the collection via change streams — there is no separate
   * search index to enqueue, which is the usual reason bulkWrite drifts a
   * denormalized field.
   */
  /*
    `timestamps: false` on both sales-score writes: `salesScore` is a derived
    ranking signal recomputed nightly, not a content change, and `updatedAt` is
    what the sitemap publishes as <lastmod>. With the default, every product
    that sold in the last 90 days was re-stamped 02:30 UTC every night — the
    decay makes its score change daily — so Google saw ~75 products "edited"
    every day with nothing on the page different.
  */
  async bulkWriteSalesScores(operations) {
    if (!operations || operations.length === 0) return null;
    return Product.bulkWrite(operations, { ordered: false, timestamps: false });
  }

  async clearSalesScoresExcept(ids) {
    return Product.updateMany(
      { _id: { $nin: ids }, salesScore: { $gt: 0 } },
      { $set: { salesScore: 0 } },
      { timestamps: false }
    );
  }

  /**
   * How many products carry this vehicle in `compatibleVehicles`.
   *
   * Counts INACTIVE products too (unlike distinctCompatibleVehicles, which
   * drives the sitemap): a permanent vehicle delete strips the ref from every
   * product regardless of publish state, so the number the admin is asked to
   * confirm has to match the number of documents actually written.
   */
  async countByCompatibleVehicle(vehicleId) {
    return Product.countDocuments({ compatibleVehicles: vehicleId })
      .maxTimeMS(QUERY_TIMEOUTS.listing);
  }

  /**
   * Strip a vehicle ref from every product that carries it. Used by the
   * permanent vehicle delete so no product is left pointing at a row that no
   * longer exists (orphaned refs are what broke vehicle fitment before).
   *
   * `$pull` is idempotent — re-running after a partial failure is a no-op on
   * the products already cleaned, which is what lets the delete be retried
   * safely without a transaction.
   *
   * Atlas Search picks these writes up via change streams, so there is no
   * reindex to enqueue.
   */
  async pullCompatibleVehicle(vehicleId) {
    return Product.updateMany(
      { compatibleVehicles: vehicleId },
      // Its model-year row goes with it (Product.vehicleFitYears).
      { $pull: { compatibleVehicles: vehicleId, vehicleFitYears: { vehicle: vehicleId } } }
    );
  }

  /** Is this a product shoppers can open on the website? One read by `_id`. */
  async isPublicProduct(id) {
    return Boolean(await Product.exists({ _id: id, isActive: true, deletedAt: null })
      .maxTimeMS(QUERY_TIMEOUTS.listing));
  }
}

// Singleton instance

export default new ProductRepository();
