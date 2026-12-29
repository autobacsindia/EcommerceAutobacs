import express from "express";
import brandRepository from "../repositories/brandRepository.js";
import productRepository from "../repositories/productRepository.js";
import Product from "../models/Product.js";
import { asyncHandler } from "../middleware/errorMiddleware.js";
import { protect, admin, adminOrMarketing } from "../middleware/authMiddleware.js";
import { 
  validateBrand, 
  validateBrandUpdate, 
  validateBrandProductMap, 
  validateIdParam,
  validateRouteProductId
} from "../middleware/validationMiddleware.js";
import { invalidateCache } from "../middleware/cacheMiddleware.js";
import { httpCache } from "../middleware/httpCache.js";
import { revalidateFrontendTags } from "../services/frontendRevalidator.js";
import { productBulkTags, productTags } from "../utils/nextTags.js";
import { uploadSingle, handleMulterError, validateUploadedFiles, concurrentUploadGuard } from "../middleware/uploadMiddleware.js";
import { normalizeSeo } from "../utils/seo.js";
import { escapeRegex } from "../utils/listQuery.js";
import { putPublicAsset } from "../services/storage/publicUploads.js";
import { deleteHostedImages } from "../services/storage/publicImageDeletes.js";

const router = express.Router();

// TTLs live in config/cacheProfiles.js (BRAND_LIST / BRAND_PRODUCTS).

// Helper function to generate slug from name
const generateSlug = (name) => {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
};

// Normalize the stored logo ({ url, public_id } | string) to a flat URL string
// for API responses. The frontend treats `brand.logo` as a string URL.
const logoUrl = (logo) => {
  if (typeof logo === 'string') return logo || null;
  if (logo && typeof logo === 'object') return logo.url || null;
  return null;
};

// @route   GET /brands
// @desc    Get all brands with pagination
// @access  Public
router.get("/", httpCache('BRAND_LIST'), asyncHandler(async (req, res) => {
  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 20;
  const search = req.query.search || '';
  const skip = (page - 1) * limit;

  // Build query
  const query = {};
  if (search) {
    query.name = { $regex: escapeRegex(search), $options: 'i' };
  }

  // Optional facet filters (omitted → unchanged legacy behaviour: all brands).
  //   make=true  → only car makes (type:'make')
  //   make=false → parts brands + house (everything except makes)
  //   active=true|false → filter by isActive
  const { make, active } = req.query;
  if (make === 'true') query.type = 'make';
  else if (make === 'false') query.type = { $ne: 'make' };
  if (active === 'true') query.isActive = true;
  else if (active === 'false') query.isActive = false;

  // Get total count for pagination
  const total = await brandRepository.countDocuments(query);

  // Get brands with product count
  const brands = await brandRepository.find(query)
    .sort({ name: 1 })
    .skip(skip)
    .limit(limit);

  // Get product counts for each brand
  const brandsWithCount = await Promise.all(
    brands.map(async (brand) => {
      const productCount = await Product.countDocuments({ 
        brand: { $regex: new RegExp(`^${brand.name}$`, 'i') },
        isActive: true 
      });
      return {
        ...brand.toJSON(),
        logo: logoUrl(brand.logo),
        productCount
      };
    })
  );

  res.json({
    success: true,
    brands: brandsWithCount,
    pagination: {
      total,
      page,
      pages: Math.ceil(total / limit),
      limit,
      hasNext: page < Math.ceil(total / limit),
      hasPrev: page > 1
    }
  });
}));

// @route   GET /brands/sitemap
// @desc    Lightweight slug+updatedAt list for sitemap generation
// @access  Public
// NOTE: must precede the dynamic "/:id" route so "sitemap" isn't captured as an id.
//
// Only brands that would make a page worth indexing:
//   - isActive, has a slug, not seo.noindex  → the same visibility rules as
//     products/categories
//   - AND carries at least one active product.
//
// That last filter is the reason this can't just reuse the brand list.
// /brands/:slug renders 200 for ANY brand document, product count irrelevant, so
// without it the sitemap would submit ~44 empty brand pages — thin content we'd
// be asking Google to crawl. `Product.brand` is a denormalised NAME string, not a
// ref, so the join is by name, exactly as productService.getBrandsWithCounts()
// already does it.
router.get("/sitemap", asyncHandler(async (_req, res) => {
  const brands = await brandRepository
    .find({
      isActive: true,
      slug: { $exists: true, $nin: [null, ''] },
      'seo.noindex': { $ne: true },
    })
    .select('name slug updatedAt')
    .sort({ updatedAt: -1 })
    .lean();

  const counts = await productRepository.countProductsByBrand(brands.map((b) => b.name));
  const withProducts = new Set(counts.filter((c) => c.count > 0).map((c) => c._id));

  res.set('Cache-Control', 'public, max-age=3600');
  res.json({
    brands: brands
      .filter((b) => withProducts.has(b.name))
      .map(({ slug, updatedAt }) => ({ slug, updatedAt })),
  });
}));

// @route   GET /brands/:id
// @desc    Get brand by ID
// @access  Public
router.get("/:id", asyncHandler(async (req, res) => {
  const brand = await brandRepository.findById(req.params.id);

  if (!brand) {
    return res.status(404).json({
      success: false,
      message: 'Brand not found'
    });
  }

  // Get product count
  const productCount = await Product.countDocuments({ 
    brand: { $regex: new RegExp(`^${brand.name}$`, 'i') },
    isActive: true 
  });

  res.json({
    success: true,
    brand: {
      ...brand.toJSON(),
      logo: logoUrl(brand.logo),
      productCount
    }
  });
}));

// @route   POST /brands
// @desc    Create new brand (optionally with logo file upload)
// @access  Private/Admin
router.post(
  "/",
  protect,
  adminOrMarketing,
  concurrentUploadGuard,
  uploadSingle('logo'),
  handleMulterError,
  validateUploadedFiles,
  validateBrand,
  asyncHandler(async (req, res) => {
    const { name, description } = req.body;
    const slug = generateSlug(name);

    const existingBrand = await brandRepository.findOne({
      $or: [{ name: { $regex: new RegExp(`^${name}$`, 'i') } }, { slug }]
    });
    if (existingBrand) {
      return res.status(400).json({ success: false, message: 'A brand with this name already exists' });
    }

    let logoData = { url: req.body.logo || '', public_id: '' };

    if (req.file) {
      const uploaded = await putPublicAsset(req.file.buffer, {
        folder: 'autobacs/brands',
        contentType: req.file.mimetype,
      });
      logoData = { url: uploaded.secure_url, public_id: uploaded.public_id };
    }

    const brand = await brandRepository.create({
      name, slug, logo: logoData, description, isActive: true,
      seo: normalizeSeo(req.body.seo),
    });

    invalidateCache('brands');
    revalidateFrontendTags(['home:brands']);

    res.status(201).json({ success: true, message: 'Brand created successfully', brand });
  })
);

// @route   PUT /brands/:id
// @desc    Update brand (optionally replace logo via file upload)
// @access  Private/Admin
router.put(
  "/:id",
  protect,
  adminOrMarketing,
  concurrentUploadGuard,
  uploadSingle('logo'),
  handleMulterError,
  validateUploadedFiles,
  validateBrandUpdate,
  asyncHandler(async (req, res) => {
    const { name, description, isActive } = req.body;

    const brand = await brandRepository.findById(req.params.id);
    if (!brand) {
      return res.status(404).json({ success: false, message: 'Brand not found' });
    }

    if (name && name !== brand.name) {
      const existingBrand = await brandRepository.findOne({
        name: { $regex: new RegExp(`^${name}$`, 'i') },
        _id: { $ne: req.params.id }
      });
      if (existingBrand) {
        return res.status(400).json({ success: false, message: 'A brand with this name already exists' });
      }

      const oldBrandName = brand.name;
      const renameFilter = { brand: { $regex: new RegExp(`^${oldBrandName}$`, 'i') } };
      // The affected ids used to be captured BEFORE this write, because the
      // filter matches on the old brand name that updateMany overwrites — a
      // post-update query would have returned nothing, and Elasticsearch needed
      // them to enqueue a re-index that `updateMany` bypassed. Atlas Search
      // reads the collection through change streams, so the bulk write is picked
      // up on its own and that extra full read of every matching product is gone.
      await Product.updateMany(renameFilter, { $set: { brand: name } });
      brand.name = name;
      brand.slug = generateSlug(name);
    }

    /*
      The logo the save replaces, deleted only AFTER the save commits.

      Two orderings matter here and they are different problems. Uploading
      before deleting means a failed upload cannot leave the brand pointing at
      a logo that is already gone. Deleting after the SAVE means a failed save
      cannot destroy the old logo while the new one goes unrecorded — which
      would show the admin a broken image with nothing to roll back to.
    */
    let supersededLogo = null;

    // Replace logo if a new file was uploaded
    if (req.file) {
      const old = brand.logo?.public_id ? { public_id: brand.logo.public_id, url: brand.logo.url } : null;
      const uploaded = await putPublicAsset(req.file.buffer, {
        folder: 'autobacs/brands',
        contentType: req.file.mimetype,
      });
      brand.logo = { url: uploaded.secure_url, public_id: uploaded.public_id };
      if (old && old.public_id !== uploaded.public_id) {
        supersededLogo = old;
      }
    } else if (typeof req.body.logo === 'string') {
      // Plain URL string passed (no file) — keep existing public_id if URL unchanged
      brand.logo = { url: req.body.logo, public_id: brand.logo?.public_id || '' };
    }

    if (description !== undefined) brand.description = description;
    if (isActive !== undefined)    brand.isActive = isActive;
    if (req.body.seo !== undefined) brand.seo = normalizeSeo(req.body.seo);

    await brand.save();

    // Routed by the OLD ref's own url, so a logo stored before the provider
    // flip is deleted from the store that actually holds it.
    if (supersededLogo) await deleteHostedImages([supersededLogo]);

    invalidateCache('brands', 'products');
    revalidateFrontendTags(['home:brands']);

    res.json({ success: true, message: 'Brand updated successfully', brand });
  })
);

// @route   DELETE /brands/:id
// @desc    Delete brand (also removes Cloudinary logo)
// @access  Private/Admin
router.delete("/:id", protect, admin, validateIdParam, asyncHandler(async (req, res) => {
  const brand = await brandRepository.findById(req.params.id);

  if (!brand) {
    return res.status(404).json({
      success: false,
      message: 'Brand not found'
    });
  }

  // Count products associated with this brand
  const productCount = await Product.countDocuments({ 
    brand: { $regex: new RegExp(`^${brand.name}$`, 'i') } 
  });

  // Delete the logo from whichever store holds it (routed by its url).
  if (brand.logo?.public_id) {
    await deleteHostedImages([{ public_id: brand.logo.public_id, url: brand.logo.url }]);
  }

  // Hard delete
  await brandRepository.findByIdAndDelete(req.params.id);

  invalidateCache('brands', 'products');

  res.json({
    success: true,
    message: `Brand deleted successfully. ${productCount} product(s) were associated with this brand.`,
    productCount
  });
}));

// @route   GET /brands/:id/products
// @desc    Get products for a specific brand
// @access  Public
router.get("/:id/products", httpCache('BRAND_PRODUCTS'), asyncHandler(async (req, res) => {
  const brand = await brandRepository.findById(req.params.id);

  if (!brand) {
    return res.status(404).json({
      success: false,
      message: 'Brand not found'
    });
  }

  const page = parseInt(req.query.page) || 1;
  const limit = parseInt(req.query.limit) || 20;
  const skip = (page - 1) * limit;

  const query = { 
    brand: { $regex: new RegExp(`^${brand.name}$`, 'i') },
    isActive: true 
  };

  const total = await Product.countDocuments(query);
  const products = await Product.find(query)
    .populate('categories', 'name slug')
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit);

  res.json({
    success: true,
    brand: brand.toJSON(),
    products,
    pagination: {
      total,
      page,
      pages: Math.ceil(total / limit),
      limit
    }
  });
}));

// @route   POST /brands/:id/products
// @desc    Map products to a brand
// @access  Private/Admin
router.post("/:id/products", protect, adminOrMarketing, validateBrandProductMap, asyncHandler(async (req, res) => {
  const { productIds } = req.body;

  const brand = await brandRepository.findById(req.params.id);

  if (!brand) {
    return res.status(404).json({
      success: false,
      message: 'Brand not found'
    });
  }

  const mapped = await Product.find({ _id: { $in: productIds } }).select('slug').lean();

  // Update products with the brand name
  const result = await Product.updateMany(
    { _id: { $in: productIds } },
    { $set: { brand: brand.name } }
  );

  // Same purge as a product save: Redis + Cloudflare, then the Next.js pages.
  if (result.matchedCount > 0) {
    invalidateCache('brands', 'products');
    revalidateFrontendTags(productBulkTags(mapped));
  }

  res.json({
    success: true,
    message: `${result.modifiedCount} product(s) mapped to ${brand.name}`,
    modifiedCount: result.modifiedCount
  });
}));

// @route   DELETE /brands/:id/products/:productId
// @desc    Unmap a product from a brand
// @access  Private/Admin
router.delete("/:id/products/:productId", protect, adminOrMarketing, validateIdParam, validateRouteProductId, asyncHandler(async (req, res) => {
  const brand = await brandRepository.findById(req.params.id);

  if (!brand) {
    return res.status(404).json({
      success: false,
      message: 'Brand not found'
    });
  }

  const product = await Product.findById(req.params.productId);

  if (!product) {
    return res.status(404).json({
      success: false,
      message: 'Product not found'
    });
  }

  // Remove brand from product
  product.brand = '';
  await product.save();

  invalidateCache('brands', 'products');
  revalidateFrontendTags(productTags(product));

  res.json({
    success: true,
    message: `Product unmapped from ${brand.name}`
  });
}));

// @route   PATCH /brands/:id/toggle-status
// @desc    Toggle brand active status
// @access  Private/Admin
router.patch("/:id/toggle-status", protect, adminOrMarketing, validateIdParam, asyncHandler(async (req, res) => {
  const brand = await brandRepository.findById(req.params.id);

  if (!brand) {
    return res.status(404).json({
      success: false,
      message: 'Brand not found'
    });
  }

  brand.isActive = !brand.isActive;
  await brand.save();

  invalidateCache('brands');
  revalidateFrontendTags(['home:brands']);

  res.json({
    success: true,
    message: `Brand ${brand.isActive ? 'activated' : 'deactivated'} successfully`,
    brand
  });
}));

export default router;
