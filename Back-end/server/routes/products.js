import express from "express";
import { validateRequest } from "../middleware/validateRequest.js";
import { body } from "express-validator";
import { asyncHandler } from "../middleware/errorMiddleware.js";
import productRepository from "../repositories/productRepository.js";
import rateLimit from 'express-rate-limit';
import { getClientIp } from '../middleware/rate-limit/clientIp.js';
import { searchRateLimit, searchBurstLimit, publicBrowsingRateLimit } from '../middleware/rateLimitMiddleware.js';
import {
  validateProductIdParam,
  validateStockUpdate,
  validateBrandParam,
  validateSearchSuggestions,
  validateSearchHistory,
  validateSearchTermParam,
  validateSearchAnalytics,
  validateProductSearch
} from "../middleware/validationMiddleware.js";
import { protect, admin, adminOrMarketing } from "../middleware/authMiddleware.js";
import { setFestivalOfferSetting, listFestivalOfferExceptions, setProductFestivalOffer } from "../controllers/productFestivalOfferController.js";
import { validateSetFestivalOfferSetting, validateFestivalOfferExceptions, validateSetProductFestivalOffer } from "../validators/festivalOffer.validator.js";
import { setShippingClass, listShippingClass, getShippingClassBoxes, putShippingClassBoxes } from "../controllers/shippingClassController.js";
import { validateSetShippingClass, validateListShippingClass, validateClassBoxes } from "../validators/shippingClass.validator.js";
import { httpCache } from "../middleware/httpCache.js";
import { invalidatePublicCache } from "../middleware/publicCacheMiddleware.js";
import {
  uploadMultiple,
  handleMulterError,
  validateUploadedFiles,
  concurrentUploadGuard,
} from "../middleware/uploadMiddleware.js";
import {
  getProducts,
  getAdminProducts,
  getProductFacets,
  getSearchSuggestions,
  getSearchAnalytics,
  getSearchHistory,
  clearSearchHistory,
  removeSearchHistoryTerm,
  getFeaturedProducts,
  getOfferProducts,
  getProductsByVehicle,
  getBrands,
  getSimilarProducts,
  getComplementaryProducts
} from "../controllers/productController.js";
import {
  createProductWithImages,
  updateProductWithImages,
  deleteProductWithImages,
  uploadProductImages,
  deleteProductImage,
} from "../controllers/productImageController.js";
import { uploadCSV, importProductsCSV } from "../controllers/productBulkController.js";
import { buildProductsWorkbook } from "../services/productExportService.js";
import auditLogger from "../services/auditLogger.js";
import { getPriceStock, updatePriceStock } from "../services/productPriceStockService.js";
import { formatIsoDateIST } from "../utils/datetime.js";
import { createNotifyRequest, createWaitlistRequest } from "../controllers/stockNotificationController.js";
import {
  getBrandProducts,
  getBrandDetails,
} from "../controllers/productBrandController.js";
import {
  getProduct,
  getProductBySlug,
  updateStock,
  cleanupWordPress,
  getCleanupStatus,
} from "../controllers/productAdminController.js";
import Product from "../models/Product.js";
import { validateRedirectTarget, setProductRedirect, getProductRedirect } from "../services/productRedirectService.js";
import {
  importWordPressProducts,
  getMissingWordPressProducts,
  previewWordPressImport,
  importBrandProducts,
  getImportStatus,
  getImportJobStatus,
  getScheduledImports,
  scheduleImport,
  importWordPressFull,
  importWordPressCategories,
} from "../controllers/productImportController.js";

const router = express.Router();

// CRITICAL: Rate limiting for public product endpoints (high-traffic)
const publicProductRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200, // 200 requests per 15 min (generous for legitimate traffic)
  message: { 
    success: false, 
    message: 'Too many requests. Please try again later.' 
  },
  standardHeaders: true,
  legacyHeaders: false,
  // express-rate-limit defaults to `req.ip`, the Cloudflare edge — key on the
  // real client instead. The key stays the bare IP, as the default was.
  keyGenerator: getClientIp,
});

// @route   GET /products
// @desc    Get all products with filtering, sorting, and pagination
// @access  Public
// CRITICAL: Layered rate limiting for search (broad IP cap → burst → sustained)
router.get("/", publicBrowsingRateLimit, searchBurstLimit, searchRateLimit, httpCache('PRODUCT_LIST'), validateProductSearch, asyncHandler(getProducts));

// @route   GET /products/admin/list
// @desc    Admin product-management list: includes INACTIVE products, honours a
//          status=active|inactive filter, and is uncached (fresh after every edit).
// @access  Private/Admin
// Defined before "/:id" so the literal path wins over the id param. No cache
// middleware here on purpose — admins must see their edits immediately.
router.get("/admin/list", protect, adminOrMarketing, validateProductSearch, asyncHandler(getAdminProducts));

// @route   GET /products/admin/export
// @desc    Whole catalogue (drafts included, deleted excluded) as an .xlsx download:
//          a Products sheet (one row per product) and an Options sheet (one per option). Built fully before any byte is sent,
//          so a failure is a normal JSON error rather than a truncated file.
// @access  Private/Admin
router.get("/admin/export", protect, admin, asyncHandler(async (req, res) => {
  const { buffer, productCount, optionCount } = await buildProductsWorkbook();
  auditLogger.logAction(req, 'EXPORT', 'Product', null, { format: 'xlsx', products: productCount, options: optionCount });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="autobacs-products-${formatIsoDateIST(new Date())}.xlsx"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(buffer);
}));

// @route   GET /products/facets
// @desc    Per-brand and per-category counts for the filter sidebar (accepts the same filters)
// @access  Public
router.get("/facets", publicBrowsingRateLimit, searchBurstLimit, searchRateLimit, httpCache('PRODUCT_FACETS'), validateProductSearch, asyncHandler(getProductFacets));

// @route   GET /products/suggestions
// @desc    Get search suggestions
// @access  Public
// CRITICAL: Rate limit search suggestions (autocomplete fires on every keystroke)
router.get("/suggestions", publicBrowsingRateLimit, searchBurstLimit, searchRateLimit, httpCache('PRODUCT_SEARCH'), validateSearchSuggestions, asyncHandler(getSearchSuggestions));

// @route   GET /products/analytics
// @desc    Get search analytics
// @access  Private/Admin
router.get("/analytics", protect, admin, validateSearchAnalytics, asyncHandler(getSearchAnalytics));

// @route   GET /products/history
// @desc    Get search history
// @access  Public
router.get("/history", validateSearchHistory, httpCache('PRODUCT_HISTORY'), asyncHandler(getSearchHistory));

// @route   DELETE /products/history
// @desc    Clear search history
// @access  Public
router.delete("/history", asyncHandler(clearSearchHistory));

// @route   DELETE /products/history/:term
// @desc    Remove term from search history
// @access  Public
router.delete("/history/:term", validateSearchTermParam, asyncHandler(removeSearchHistoryTerm));

// @route   GET /products/featured
// @desc    Get featured products
// @access  Public
router.get("/featured", publicProductRateLimit, httpCache('PRODUCT_FEATURED'), asyncHandler(getFeaturedProducts));

// @route   GET /products/offers
// @desc    Get products to showcase on Offers page
// @access  Public
router.get("/offers", httpCache('PRODUCT_OFFERS'), asyncHandler(getOfferProducts));

// @route   GET /products/sitemap?limit=250&page=1
// @desc    Lightweight slug+updatedAt list for sitemap generation (indexable only)
// @access  Public
// NOTE: must be declared before the dynamic "/:id" route so "sitemap" isn't
// captured as an id.
router.get("/sitemap", publicBrowsingRateLimit, asyncHandler(async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 250, 500);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const products = await productRepository.findSitemap({ limit, skip: (page - 1) * limit });
  res.set('Cache-Control', 'public, max-age=3600');
  res.json({ products });
}));

// @route   GET /products/count
// @desc    Count of indexable products (drives sitemap shard planning)
// @access  Public
router.get("/count", publicBrowsingRateLimit, asyncHandler(async (_req, res) => {
  const total = await productRepository.countSitemap();
  res.set('Cache-Control', 'public, max-age=3600');
  res.json({ total });
}));

// @route   GET /products/by-vehicle/:vehicleId
// @desc    Get products compatible with a specific vehicle
// @access  Public
router.get('/by-vehicle/:vehicleId', asyncHandler(getProductsByVehicle));

// @route   GET /products/brands
// @desc    Get all available brands
// @access  Public
router.get('/brands', publicProductRateLimit, httpCache('PRODUCT_BRANDS'), asyncHandler(getBrands));

// @route   GET /products/brands/:brandName
// @desc    Get products for a specific brand
// @access  Public
router.get('/brands/:brandName', publicProductRateLimit, httpCache('PRODUCT_BRANDS'), asyncHandler(getBrandProducts));

// @route   GET /products/brands/:brandName/details
// @desc    Get details for a specific brand
// @access  Public
router.get('/brands/:brandName/details', asyncHandler(getBrandDetails));

// ── Import routes ──────────────────────────────────────────────────────────────

// @route   POST /products/import/csv
// @desc    Bulk-import products from a CSV file (admin)
// @access  Private/Admin
router.post("/import/csv", protect, admin, uploadCSV, asyncHandler(importProductsCSV));

// @route   POST /products/import/wordpress
// @desc    Import products from WordPress
// @access  Private/Admin
router.post("/import/wordpress", protect, admin, asyncHandler(importWordPressProducts));

// @route   GET /products/import/wordpress/missing
// @desc    List WordPress products not yet in local DB
// @access  Private/Admin
router.get("/import/wordpress/missing", protect, admin, asyncHandler(getMissingWordPressProducts));

// @route   GET /products/import/wordpress/preview
// @desc    Preview what a WordPress import would create/update
// @access  Private/Admin
router.get("/import/wordpress/preview", protect, admin, asyncHandler(previewWordPressImport));

// @route   POST /products/import/wordpress/full
// @desc    Import all products and categories from WordPress
// @access  Private/Admin
router.post("/import/wordpress/full", protect, admin, asyncHandler(importWordPressFull));

// @route   POST /products/import/wordpress/categories
// @desc    Import only categories from WordPress
// @access  Private/Admin
router.post("/import/wordpress/categories", protect, admin, asyncHandler(importWordPressCategories));

// @route   POST /products/import/brand/:brandName
// @desc    Import products for a specific brand from WordPress
// @access  Private/Admin
router.post("/import/brand/:brandName", protect, admin, validateBrandParam, asyncHandler(importBrandProducts));

// @route   GET /products/import/status
// @desc    Get recent import job list
// @access  Private/Admin
router.get("/import/status", protect, admin, asyncHandler(getImportStatus));

// @route   GET /products/import/status/:jobId
// @desc    Get a specific import job status
// @access  Private/Admin
router.get("/import/status/:jobId", protect, admin, asyncHandler(getImportJobStatus));

// @route   GET /products/import/schedule
// @desc    List all scheduled imports
// @access  Private/Admin
router.get("/import/schedule", protect, admin, asyncHandler(getScheduledImports));

// @route   POST /products/import/schedule
// @desc    Schedule recurring imports
// @access  Private/Admin
router.post("/import/schedule", protect, admin, asyncHandler(scheduleImport));

// ── Cleanup routes ─────────────────────────────────────────────────────────────

// @route   POST /products/cleanup/wordpress
// @desc    Clean up WordPress imported products (remove HTML tags and categorise)
// @access  Private/Admin
router.post("/cleanup/wordpress", protect, admin, asyncHandler(cleanupWordPress));

// @route   GET /products/cleanup/status
// @desc    Get cleanup status
// @access  Private/Admin
router.get("/cleanup/status", protect, admin, asyncHandler(getCleanupStatus));

// ── Product CRUD ───────────────────────────────────────────────────────────────

// @route   GET /products/slug/:slug
// @desc    Get product by slug (SEO-friendly canonical URL)
// @access  Public
router.get("/slug/:slug", httpCache('PRODUCT_DETAIL'), asyncHandler(getProductBySlug));

// @route   GET /products/batch?ids=id1,id2,id3
// @desc    Fetch multiple products by ID in one request (used by compare page)
// @access  Public
router.get("/batch", publicProductRateLimit, asyncHandler(async (req, res) => {
  const raw = req.query.ids;
  if (!raw) {
    return res.status(400).json({ success: false, message: 'ids query param required' });
  }

  const ids = String(raw).split(',').map(s => s.trim()).filter(Boolean);
  if (ids.length === 0 || ids.length > 4) {
    return res.status(400).json({ success: false, message: 'Provide 1–4 product IDs' });
  }

  const mongoose = await import('mongoose');
  const validIds = ids.filter(id => mongoose.default.Types.ObjectId.isValid(id));
  if (validIds.length !== ids.length) {
    return res.status(400).json({ success: false, message: 'One or more invalid product IDs' });
  }

  const products = await Product.find({ _id: { $in: validIds }, isActive: true })
    .populate('categories', 'name slug')
    .populate('compatibleVehicles', 'make model slug image')
    .lean();

  res.json({ success: true, products });
}));

// @route   GET /products/:id/admin-fetch
// @desc    Fetch product by ID for admin editing — no redirect, returns inactive products too
// @access  Private/Admin
router.get("/:id/admin-fetch", protect, adminOrMarketing, validateProductIdParam, asyncHandler(getProduct));

// @route   GET /products/:id
// @desc    301 redirect to slug-based canonical URL; preserves backlinks and prevents duplicate indexing
// @access  Public
router.get("/:id", validateProductIdParam, httpCache('PRODUCT_DETAIL'), asyncHandler(async (req, res) => {
  // `isActive` is selected and checked, not just `slug`. Without it this public
  // route treated a DRAFT exactly like a published product:
  //   • with a slug → 301 to /slug/<slug>, disclosing the draft's slug (and so its
  //     name) to anyone holding the id, even though that slug lookup then 404s;
  //   • WITHOUT a slug → fell through to productAdminController.getProduct, which
  //     does an unfiltered findById and returns the FULL document — an unpublished
  //     product served in its entirety from an unauthenticated route.
  //
  // The second path is empty today (verified 2026-09-16: 0 of 950 products lack a
  // slug) which is why it went unnoticed, but it is one bad import away from being
  // live. Admins are unaffected: they have the dedicated protect+admin route
  // `/:id/admin-fetch`, which is what the admin UI already calls.
  const product = await Product.findById(req.params.id).select('slug isActive').lean();

  if (!product || product.isActive !== true) {
    return res.status(404).json({ success: false, message: 'Product not found' });
  }

  if (product.slug) {
    // Permanent redirect — consolidates SEO authority and prevents duplicate indexing
    // Redirect to the slug-based endpoint with /api/v1/ prefix
    return res.redirect(301, `/api/v1/products/slug/${product.slug}`);
  }

  // Product exists but has no slug yet (pre-migration doc) — serve directly
  return (await import('../controllers/productAdminController.js')).getProduct(req, res);
}));

// @route   POST /products/:id/notify-me
// @desc    Register the logged-in customer for a back-in-stock alert (idempotent)
// @access  Private
router.post("/:id/notify-me", protect, validateProductIdParam, asyncHandler(createNotifyRequest));

// @route   POST /products/:id/join-waitlist
// @desc    Add the logged-in customer to an on-backorder product's waiting list
//          (idempotent) — also seeds a warm CRM lead.
// @access  Private
router.post("/:id/join-waitlist", protect, validateProductIdParam, asyncHandler(createWaitlistRequest));

// @route   GET /products/:id/similar
// @desc    Get products similar to the specified product (same category/brand/tags)
// @access  Public
router.get('/:id/similar', validateProductIdParam, publicProductRateLimit, httpCache('PRODUCT_SIMILAR'), asyncHandler(getSimilarProducts));

// @route   GET /products/:id/complementary
// @desc    Get complementary products (commonly bought together)
// @access  Public
router.get('/:id/complementary', validateProductIdParam, publicProductRateLimit, httpCache('PRODUCT_COMPLEMENTARY'), asyncHandler(getComplementaryProducts));

// @route   POST /products
// @desc    Create a new product (supports multipart/form-data with images)
// @access  Private/Admin
router.post(
  "/",
  protect,
  adminOrMarketing,
  concurrentUploadGuard,
  uploadMultiple('images', 8),
  handleMulterError,
  validateUploadedFiles,
  asyncHandler(createProductWithImages)
);

// @route   PUT /products/:id
// @desc    Update product (supports multipart/form-data with optional new images)
// @access  Private/Admin
router.put(
  "/:id",
  protect,
  adminOrMarketing,
  validateProductIdParam,
  concurrentUploadGuard,
  uploadMultiple('images', 8),
  handleMulterError,
  validateUploadedFiles,
  // Cache invalidation happens inside updateProductWithImages via
  // invalidateCache('products'), whose glob matches every product cache key
  // (public:products:*, route:products:*, v2:products:list:*). The old
  // route-level hook here used PRODUCT_DETAIL:*/PRODUCT_LIST* patterns that
  // never matched the real md5 keys — a silent no-op.
  asyncHandler(updateProductWithImages)
);

// @route   GET /products/admin/festival-offer-exceptions?mode=none|custom&cursor=&limit=
// @desc    Products not on Automatic for the Diwali offer (keyset-paged, bounded)
// @access  Private/Admin, Marketing
router.get(
  "/admin/festival-offer-exceptions",
  protect,
  adminOrMarketing,
  validateFestivalOfferExceptions,
  validateRequest,
  asyncHandler(listFestivalOfferExceptions)
);

// @route   PATCH /products/festival-offer-setting  { productIds[], mode, percent? }
// @desc    Set the Diwali offer for one or many products (the only write path)
// @access  Private/Admin, Marketing
router.patch(
  "/festival-offer-setting",
  protect,
  adminOrMarketing,
  validateSetFestivalOfferSetting,
  validateRequest,
  asyncHandler(setFestivalOfferSetting)
);

// @route   PATCH /products/shipping-class  { productIds[], shippingClass: small|medium|large|xl|auto }
// @desc    Set the size class on many products (the admin list's bulk bar)
// @access  Private/Admin, Marketing
router.patch(
  "/shipping-class",
  protect,
  adminOrMarketing,
  validateSetShippingClass,
  validateRequest,
  asyncHandler(setShippingClass)
);

// @route   GET /products/admin/shipping-class?class=small|medium|large|xl|none&cursor=&limit=
// @desc    Products in one size class ('none' = not set yet), keyset-paged
// @access  Private/Admin, Marketing
router.get(
  "/admin/shipping-class",
  protect,
  adminOrMarketing,
  validateListShippingClass,
  validateRequest,
  asyncHandler(listShippingClass)
);

// @route   GET|PUT /products/admin/shipping-class-boxes  { boxes: { small, medium, large } }
// @desc    The standard box per size class. Changing it is admin-only.
router.get("/admin/shipping-class-boxes", protect, adminOrMarketing, asyncHandler(getShippingClassBoxes));
router.put("/admin/shipping-class-boxes", protect, admin, validateClassBoxes, validateRequest, asyncHandler(putShippingClassBoxes));

// @route   PUT /products/:id/festival-offer  { mode, percent?, variants?[] }
// @desc    The product editor's Diwali box: product choice + per-model choices, saved together
// @access  Private/Admin, Marketing
router.put(
  "/:id/festival-offer",
  protect,
  adminOrMarketing,
  validateSetProductFestivalOffer,
  validateRequest,
  asyncHandler(setProductFestivalOffer)
);

// @route   GET|PATCH /products/:id/price-stock
//          PATCH { updatedAt, price?, originalPrice?|null, stock?, variants?: [{ id, price?, originalPrice?|null, stock? }] }
// @desc    Price + availability quick edit (RV Workspace phone app). Guarded by the
//          `updatedAt` the caller loaded: a stale copy gets 409, never a silent
//          overwrite. Purges the catalogue cache itself — see the service.
// @access  Private/Admin, Marketing
router.get(
  "/:id/price-stock",
  protect,
  adminOrMarketing,
  validateProductIdParam,
  asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, ...(await getPriceStock(req.params.id)) });
  })
);
router.patch(
  "/:id/price-stock",
  protect,
  adminOrMarketing,
  validateProductIdParam,
  asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, ...(await updatePriceStock(req, req.params.id, req.body)) });
  })
);

// @route   PATCH /products/:id/seo-review  { status: todo|in_progress|done }
// @desc    SEO team's work status for a product (admin "SEO work" column).
//          Admin-only workflow marker: no catalogue cache to purge, and the
//          product's updatedAt is deliberately left alone.
// @access  Private/Admin
router.patch(
  "/:id/seo-review",
  protect,
  adminOrMarketing,
  validateProductIdParam,
  body('status').isIn(['todo', 'in_progress', 'done']).withMessage('Choose Needs check, Working or Completed'),
  validateRequest,
  asyncHandler(async (req, res) => {
    const updated = await productRepository.setSeoReview(req.params.id, { status: req.body.status, userId: req.user._id });
    if (!updated) return res.status(404).json({ success: false, message: 'Product not found' });
    auditLogger.logAction(req, 'UPDATE', 'Product', req.params.id, { change: 'seo_review', status: req.body.status });
    res.json({ success: true, seoReview: updated.seoReview });
  })
);

// @route   GET|PUT /products/:id/redirect  { redirectTo: "/products/<slug>" | "/categories/<slug>" | null }
// @desc    Where a switched-off product's old URL sends people (redirect table).
//          null clears it. The edge picks the change up within ~5 minutes.
// @access  Private/Admin, Marketing
router.get(
  "/:id/redirect",
  protect,
  adminOrMarketing,
  validateProductIdParam,
  asyncHandler(async (req, res) => {
    const product = await productRepository.findForRedirect(req.params.id);
    if (!product) return res.status(404).json({ success: false, message: 'Product not found' });
    res.json({ success: true, redirectTo: await getProductRedirect(product) });
  })
);
router.put(
  "/:id/redirect",
  protect,
  adminOrMarketing,
  validateProductIdParam,
  asyncHandler(async (req, res) => {
    const product = await productRepository.findForRedirect(req.params.id);
    if (!product) return res.status(404).json({ success: false, message: 'Product not found' });
    const redirectTo = await validateRedirectTarget(req.body?.redirectTo, { selfSlug: product.slug });
    await setProductRedirect(product, redirectTo, req.user._id);
    auditLogger.logAction(req, 'UPDATE', 'Product', req.params.id, { change: 'redirect', redirectTo });
    res.json({ success: true, redirectTo });
  })
);

// @route   DELETE /products/:id
// @desc    Soft-delete product + remove all Cloudinary images
// @access  Private/Admin
router.delete(
  "/:id",
  protect,
  admin,
  validateProductIdParam,
  asyncHandler(deleteProductWithImages)
);

// @route   POST /products/:id/images
// @desc    Add more images to an existing product
// @access  Private/Admin
router.post(
  "/:id/images",
  protect,
  adminOrMarketing,
  concurrentUploadGuard,
  uploadMultiple('images', 8),
  handleMulterError,
  validateUploadedFiles,
  asyncHandler(uploadProductImages)
);

// @route   DELETE /products/:id/images/:encodedPublicId
// @desc    Remove a single image from a product (public_id base64-encoded in URL)
// @access  Private/Admin
router.delete(
  "/:id/images/:encodedPublicId",
  protect,
  adminOrMarketing,
  asyncHandler(deleteProductImage)
);

// @route   POST /products/:id/stock
// @desc    Update product stock
// @access  Private/Admin
router.post(
  "/:id/stock",
  protect,
  adminOrMarketing,
  validateStockUpdate,
  asyncHandler(updateStock),
  // Invalidate all product caches after a stock update. updateStock does no
  // invalidation itself, so this hook is the only flush on this path. The
  // 'products' substring glob reaches public:products:*, route:products:* and
  // the controller-level v2:products:list:* keys (the old PRODUCT_DETAIL:*
  // pattern matched nothing — stock changes served stale until TTL).
  // Terminal side-effect: updateStock already sent the response; calling
  // next() here would fall through to the 404 handler and race the response.
  () => {
    invalidatePublicCache('products');
  }
);

export default router;
