/**
 * Product Controller - HTTP LAYER ONLY
 * 
 * This layer is responsible for:
 * - Handling HTTP requests/responses
 * - Request validation (via middleware)
 * - Calling service layer
 * - Formatting API responses
 * 
 * NO business logic!
 * NO direct database calls!
 */

import productService from "../services/productService.js";
import SearchService from "../services/searchService.js";
import cacheService, { TTL, CACHE_VERSION } from "../services/cacheService.js";
import { buildResponseKey, isCacheDisabled } from "../middleware/httpCache.js";
import { CACHE_PROFILES, resolveTags } from "../config/cacheProfiles.js";
import { buildFacetCacheKey } from '../utils/facetCacheKey.js';

const PRODUCT_LIST_PROFILE = CACHE_PROFILES.PRODUCT_LIST;

// Public product list. Cached here (not in httpCache) because the list is a
// 'lock' profile — CacheService.getWithLock gives single-flight stampede
// protection so a cold cache under load fires ONE search, not N. The key is
// built by the shared buildResponseKey so it's regional and consistent with the
// rest of the unified cache; tags come from the profile so a product write
// invalidates it via invalidateTags('products'). Replaces the old bespoke
// SET-NX lock + 30×100ms poll and the un-invalidatable v2:products:list key.
export const getProducts = async (req, res) => {
  const fetchList = async () => {
    const searchResults = await SearchService.searchProducts(req.query);
    return {
      success: true,
      count: searchResults.products.length,
      ...searchResults.pagination,
      products: searchResults.products,
      facets: searchResults.facets,
      // Surfaced so the storefront can say "no exact matches for X — showing
      // related results" instead of passing widened results off as direct hits.
      relaxed: Boolean(searchResults.relaxed),
      // Passed through for API consistency. The search page reads corrections from
      // /products/suggestions, but a client hitting only this endpoint should not
      // have to make a second request to learn the query was misspelled.
      corrections: searchResults.corrections || [],
      // How a misspelled or joined-up search was read: { original, corrected }.
      correctedQuery: searchResults.correctedQuery || null,
      // Popular products for a search that matched nothing. Never matches.
      suggestedProducts: searchResults.suggestedProducts || [],
    };
  };

  /**
   * Record the search, fire-and-forget.
   *
   * This is the write half of search analytics, and until now it did not exist:
   * SearchService.addToSearchHistory had NO callers anywhere in the codebase, so
   * the popular-terms counters were never written and the admin analytics screen
   * had always been empty. The read endpoints were all wired up to a store nothing
   * filled.
   *
   * Logged OUTSIDE the cache wrapper deliberately — inside it, a cache hit would
   * silently skip the log and popularity would only ever count cache misses.
   * Never awaited: analytics must not add latency to, or be able to fail, a search.
   */
  const logSearch = (term, resultsCount) => {
    if (!term) return;
    // Wrapped in try/catch AND Promise.resolve, not just `.catch`. A synchronous
    // throw — or a stub that returns undefined — would otherwise escape into the
    // request and turn the whole product listing into a 500. Analytics failing must
    // never be able to fail a search; that is the entire contract of this call.
    try {
      Promise.resolve(
        SearchService.addToSearchHistory(term, resultsCount, req.user?._id ?? null)
      ).catch((err) => console.warn('[ProductController] Search logging failed:', err?.message));
    } catch (err) {
      console.warn('[ProductController] Search logging threw synchronously:', err?.message);
    }
  };

  const searchTerm = req.query.q || req.query.search || null;

  try {
    if (isCacheDisabled()) {
      const payload = await fetchList();
      logSearch(searchTerm, payload.total ?? 0);
      return res.json(payload);
    }

    const cacheKey = buildResponseKey(req, PRODUCT_LIST_PROFILE);
    const cached = await cacheService.get(cacheKey);
    if (cached) {
      res.setHeader('X-Cache', 'HIT');
      // Logged on hits too — see logSearch. A popular query is the one MOST likely
      // to be cached, so counting only misses would invert the ranking.
      logSearch(searchTerm, cached.total ?? 0);
      return res.json(cached);
    }

    res.setHeader('X-Cache', 'MISS');
    const tags = resolveTags(PRODUCT_LIST_PROFILE, req);
    const responseData = await cacheService.getWithLock(
      cacheKey,
      fetchList,
      PRODUCT_LIST_PROFILE.ttl,
      tags,
    );
    logSearch(searchTerm, responseData.total ?? 0);
    res.json(responseData);
  } catch (error) {
    console.error('[ProductController] Error in getProducts:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined,
    });
  }
};

// GET /products/admin/list — admin product management list (route is protect+admin).
// Differs from the public getProducts on purpose:
//   • includes INACTIVE products (disabled/draft items the admin must still manage);
//   • honours an optional `status=active|inactive` filter;
//   • NEVER cached — an admin who just edited a product must see the change now, not
//     up to 5 minutes later off the shared public list cache.
// `includeInactive` is passed by the server here, as an ARGUMENT, never read from
// the query.
//
// ⚠ That was necessary but not sufficient, and this comment used to claim the
// guarantee outright. Until 2026-09-16 `buildFilters` on the Atlas path
// destructured `includeInactive` out of `params` — which IS `req.query` for the
// public /products — so `?includeInactive=true` lifted the visibility filter and
// published 21 drafts (929 → 950, verified on production). The flag is now never
// read from params anywhere; isActive is unconditional on the public path.
export const getAdminProducts = async (req, res) => {
  try {
    const searchResults = await SearchService.searchProducts(req.query, { includeInactive: true });
    // The list table only needs the variant COUNT, not every embedded variant
    // (up to ~15 subdocs each). Replace the heavy array with a count so a page of
    // variable products doesn't ship hundreds of unused variant subdocs.
    const products = searchResults.products.map(({ variants, ...p }) => ({
      ...p,
      variantCount: Array.isArray(variants) ? variants.length : 0,
    }));
    res.json({
      success: true,
      count: products.length,
      ...searchResults.pagination,
      products,
    });
  } catch (error) {
    console.error('[ProductController] Error in getAdminProducts:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined,
    });
  }
};

// GET /products/facets — per-brand and per-category counts for the filter sidebar.
export const getProductFacets = async (req, res) => {
  // Canonical, pagination-independent key — see utils/facetCacheKey.js. The old
  // `JSON.stringify(req.query)` folded `page`/`sort` into the key and depended on
  // parameter order, so nearly every request minted a fresh entry and recomputed
  // two MongoDB aggregations that an existing entry already answered.
  const cacheKey = buildFacetCacheKey(req.query);
  try {
    const cached = await cacheService.get(cacheKey);
    if (cached) return res.json(cached);
  } catch (cacheError) {
    console.warn('[ProductController] Facet cache read failed:', cacheError.message);
  }

  try {
    // Public route: never lifts the active filter. Admin listings take the Mongo
    // path inside getFacets, which is the one that can see inactive products.
    const facets = await SearchService.getFacets(req.query);
    const responseData = { success: true, facets };
    try {
      await cacheService.set(cacheKey, responseData, TTL.PRODUCT_LIST, ['products']);
    } catch (cacheError) {
      console.warn('[ProductController] Facet cache write failed:', cacheError.message);
    }
    res.json(responseData);
  } catch (error) {
    console.error('[ProductController] Error in getProductFacets:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
};

export const getSearchSuggestions = async (req, res) => {
  const { q, limit = 10 } = req.query;
  
  // Query length guard: Prevent empty/short queries
  if (!q || q.trim().length < 2) {
    return res.json({
      success: true,
      suggestions: [],
      corrections: [],
      history: []
    });
  }
  
  const result = await SearchService.getSearchSuggestions(q, parseInt(limit));
  
  console.log('[ProductController] Search suggestions result:', JSON.stringify(result.suggestions?.slice(0, 2), null, 2));
  
  const history = []; // Placeholder
  
  res.json({
    success: true,
    suggestions: result.suggestions || [],
    corrections: result.corrections || [],
    total: result.total ?? 0,
    history
  });
};

export const getSearchAnalytics = async (req, res) => {
  const { startDate, endDate } = req.query;
  
  const end = endDate ? new Date(endDate) : new Date();
  const start = startDate ? new Date(startDate) : new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
  
  const analytics = await SearchService.getSearchAnalytics(start, end);
  
  res.json({
    success: true,
    analytics
  });
};

export const getSearchHistory = async (req, res) => {
  const { limit = 10 } = req.query;
  const history = await SearchService.getSearchHistory(null, parseInt(limit));
  
  res.json({
    success: true,
    history
  });
};

export const clearSearchHistory = async (req, res) => {
  await SearchService.clearSearchHistory();
  
  res.json({
    success: true,
    message: 'Search history cleared successfully'
  });
};

export const removeSearchHistoryTerm = async (req, res) => {
  // In a more advanced implementation, we would remove the specific term
  res.json({
    success: true,
    message: 'Term removed from search history'
  });
};

export const getFeaturedProducts = async (req, res, next) => {
  try {
    const { limit = 6 } = req.query;

    const products = await productService.getFeaturedProducts(Number(limit));

    res.json({
      success: true,
      count: products.length,
      products
    });
  } catch (error) {
    next(error);
  }
};

export const getOfferProducts = async (req, res, next) => {
  try {
    const { page = 1 } = req.query;
    // Capped: this is the first pagination this route has had, and skip+limit on an
    // uncapped client-supplied limit is an easy way to force a large, uncached scan.
    const limit = Math.min(Number(req.query.limit) || 24, 100);
    const currentPage = Math.max(1, Number(page) || 1);

    const { products, total } = await productService.getOfferProducts({ page: currentPage, limit });
    const pages = Math.ceil(total / limit);

    res.json({
      success: true,
      count: products.length,
      total,
      pages,
      currentPage,
      hasNext: currentPage < pages,
      hasPrev: currentPage > 1,
      products
    });
  } catch (error) {
    next(error);
  }
};

export const getProductsByVehicle = async (req, res, next) => {
  try {
    const { vehicleId } = req.params;

    const result = await productService.getProductsByVehicle(vehicleId, req.query);

    if (!result) {
      return res.status(404).json({
        success: false,
        message: 'Vehicle not found'
      });
    }

    res.json({
      success: true,
      vehicle: result.vehicle,
      count: result.products.length,
      ...result.pagination,
      products: result.products,
      facets: result.facets
    });
  } catch (error) {
    next(error);
  }
};

export const getBrands = async (req, res, next) => {
  try {
    const brands = await productService.getBrandsWithCounts();

    res.json({
      success: true,
      brands
    });
  } catch (error) {
    next(error);
  }
};

// Recommendation rails (similar / frequently-bought-together) ask for this many
// cards. Clamped because `limit` is caller-supplied and fans out into both the
// Mongo candidate window (`limit * 3`) and the Redis cache key — unbounded, it
// is a cheap way to make the DB scan the catalog and to flood the cache with
// one entry per distinct value.
const RECO_LIMIT_DEFAULT = 9;
const RECO_LIMIT_MAX = 24;

const parseRecoLimit = (raw) => {
  if (raw === undefined) return RECO_LIMIT_DEFAULT;
  const n = Number.parseInt(raw, 10);
  if (!Number.isInteger(n) || n < 1) return RECO_LIMIT_DEFAULT;
  return Math.min(n, RECO_LIMIT_MAX);
};

export const getSimilarProducts = async (req, res) => {
  try {
    const { id } = req.params;
    const limit = parseRecoLimit(req.query.limit);

    // Key off the CLAMPED limit so out-of-range values collapse onto one entry.
    const cacheKey = `${CACHE_VERSION}:products:similar:${id}:${limit}`;
    
    try {
      // Try cache first
      const cached = await cacheService.get(cacheKey);
      if (cached) {
        return res.json(cached);
      }
    } catch (cacheError) {
      console.warn('[ProductController] Similar products cache read failed:', cacheError.message);
      // Continue to DB query if cache fails
    }
    
    // Get similar products from service
    const similarProducts = await SearchService.getSimilarProducts(id, limit);
    
    // Ensure products have all required fields for frontend display
    const formattedProducts = similarProducts.map(product => {
      // Normalize brand name - remove "India" suffix to avoid duplication
      let brandName = product.brand || 'Autobacs';
      if (brandName && brandName.includes('India')) {
        brandName = brandName.replace(/\s*India\s*$/i, '').trim();
      }
      
      return {
        _id: product._id,
        name: product.name || 'Product Name',
        slug: product.slug || product._id.toString(),
        price: product.price || 0,
        originalPrice: product.originalPrice || null,
        images: product.images || [],
        averageRating: product.averageRating || 0,
        totalReviews: product.totalReviews || 0,
        brand: brandName,
        categories: product.categories || [],
        shortDescription: product.shortDescription || '',
        description: product.description || '',
        stock: product.stock || 0,
        isActive: product.isActive !== false,
        // Variable-product context so the card can offer quick-add (simple) vs
        // a "Select options" link to the PDP (variable — a model must be chosen).
        productType: product.productType || 'simple',
        priceMin: product.priceMin ?? null,
        priceMax: product.priceMax ?? null
      };
    });
    
    const responseData = {
      success: true,
      count: formattedProducts.length,
      products: formattedProducts
    };
    
    // Cache for 5 minutes
    try {
      await cacheService.set(cacheKey, responseData, TTL.PRODUCT_LIST, ['products']);
    } catch (cacheError) {
      console.warn('[ProductController] Similar products cache write failed:', cacheError.message);
      // Don't fail request if cache write fails
    }
    
    res.json(responseData);
  } catch (error) {
    console.error('[ProductController] Error in getSimilarProducts:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

export const getComplementaryProducts = async (req, res) => {
  try {
    const { id } = req.params;
    const limit = parseRecoLimit(req.query.limit);

    // Key off the CLAMPED limit so out-of-range values collapse onto one entry.
    const cacheKey = `${CACHE_VERSION}:products:complementary:${id}:${limit}`;
    
    try {
      // Try cache first
      const cached = await cacheService.get(cacheKey);
      if (cached) {
        return res.json(cached);
      }
    } catch (cacheError) {
      console.warn('[ProductController] Complementary products cache read failed:', cacheError.message);
      // Continue to DB query if cache fails
    }
    
    // Get complementary products from service
    const complementaryProducts = await SearchService.getComplementaryProducts(id, limit);
    
    // Ensure products have all required fields for frontend display
    const formattedProducts = complementaryProducts.map(product => {
      // Normalize brand name - remove "India" suffix to avoid duplication
      let brandName = product.brand || 'Autobacs';
      if (brandName && brandName.includes('India')) {
        brandName = brandName.replace(/\s*India\s*$/i, '').trim();
      }
      
      return {
        _id: product._id,
        name: product.name || 'Product Name',
        slug: product.slug || product._id.toString(),
        price: product.price || 0,
        originalPrice: product.originalPrice || null,
        images: product.images || [],
        averageRating: product.averageRating || 0,
        totalReviews: product.totalReviews || 0,
        brand: brandName,
        categories: product.categories || [],
        shortDescription: product.shortDescription || '',
        description: product.description || '',
        stock: product.stock || 0,
        isActive: product.isActive !== false,
        // Variable-product context so the card can offer quick-add (simple) vs
        // a "Select options" link to the PDP (variable — a model must be chosen).
        productType: product.productType || 'simple',
        priceMin: product.priceMin ?? null,
        priceMax: product.priceMax ?? null
      };
    });
    
    const responseData = {
      success: true,
      count: formattedProducts.length,
      products: formattedProducts
    };
    
    // Cache for 5 minutes
    try {
      await cacheService.set(cacheKey, responseData, TTL.PRODUCT_LIST, ['products']);
    } catch (cacheError) {
      console.warn('[ProductController] Complementary products cache write failed:', cacheError.message);
      // Don't fail request if cache write fails
    }
    
    res.json(responseData);
  } catch (error) {
    console.error('[ProductController] Error in getComplementaryProducts:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};
