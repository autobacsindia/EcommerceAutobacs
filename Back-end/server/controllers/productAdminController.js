import Product from '../models/Product.js';
import { cleanupWordPressProducts } from '../utils/wordpressProductCleanup.js';
import { attachContentIds } from '../utils/metaCatalogId.js';
import { revalidateFrontendTags } from '../services/frontendRevalidator.js';
import { productTags } from '../utils/nextTags.js';

// isActive lets the storefront skip links to hidden categories, whose pages 404.
// They are flagged, not removed: the admin editor reads the same response and
// would drop them from the product on save.
const CATEGORY_FIELDS = 'name slug description isActive';

// @route   GET /products/:id
// @desc    Get product by ID
// @access  Public
export async function getProduct(req, res) {
  const id = req.params.id; // Sanitised by validateProductIdParam middleware

  const product = await Product.findById(id)
    .populate('categories', CATEGORY_FIELDS)
    .populate('compatibleVehicles', 'make model slug image');

  if (!product) {
    return res.status(404).json({ success: false, message: 'Product not found' });
  }

  res.json({ success: true, product: attachContentIds(product.toObject()) });
}

// @desc    Get product by slug (SEO-friendly URL lookup)
// @route   GET /products/slug/:slug
// @access  Public
export async function getProductBySlug(req, res) {
  const { slug } = req.params;

  const product = await Product.findOne({ slug, isActive: true })
    .populate('categories', CATEGORY_FIELDS)
    .populate('compatibleVehicles', 'make model slug image');

  if (!product) {
    return res.status(404).json({ success: false, message: 'Product not found' });
  }

  res.json({ success: true, product: attachContentIds(product.toObject()) });
}

// @route   POST /products/:id/stock
// @desc    Update product stock
// @access  Private/Admin
export async function updateStock(req, res, next) {
  const { stock } = req.body;
  const id = req.params.id; // Sanitised by validateStockUpdate middleware

  const product = await Product.findByIdAndUpdate(id, { stock }, { new: true });

  if (!product) {
    return res.status(404).json({ success: false, message: 'Product not found' });
  }

  res.json({ success: true, message: 'Stock updated successfully', product });

  // Availability is the highest-stakes field on the PDP: an `out` item must stop
  // being addable immediately. Redis is purged by the route-level hook, but that
  // alone left the Next.js Data Cache serving the old availability for the PDP's
  // full 60s window (and the catalog listing's 300s) — this closes that gap.
  revalidateFrontendTags(productTags(product));

  // ES sync is handled by the post('findOneAndUpdate') hook on ProductSchema.
  next();
}

// @route   POST /products/cleanup/wordpress
// @desc    Clean up WordPress imported products (remove HTML tags and categorise)
// @access  Private/Admin
export async function cleanupWordPress(req, res) {
  const { batchSize } = req.body || {};

  const cleanupResult = await cleanupWordPressProducts(batchSize);

  if (cleanupResult.success) {
    return res.status(200).json({
      success: true,
      message: 'WordPress products cleaned up successfully',
      summary: cleanupResult,
    });
  }

  res.status(500).json({
    success: false,
    message: 'Failed to clean up WordPress products',
    error: cleanupResult.error,
  });
}

// @route   GET /products/cleanup/status
// @desc    Get cleanup status
// @access  Private/Admin
export async function getCleanupStatus(req, res) {
  // TODO: Track cleanup jobs in a database for persistent status reporting
  res.json({
    success: true,
    status: 'Ready to start cleanup',
    lastCleanup: null,
  });
}
