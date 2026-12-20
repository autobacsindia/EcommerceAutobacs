import express from "express";
import { ADMIN_COMMENT_MAX, CUSTOMER_COMMENT_MAX } from '../config/reviewLimits.js';
import reviewRepository from "../repositories/reviewRepository.js";
import Product from "../models/Product.js";
import Order from "../models/Order.js";
import { asyncHandler } from "../middleware/errorMiddleware.js";
import { protect, admin } from "../middleware/authMiddleware.js";
import { 
  validateReviewSubmission, 
  validateReviewUpdate, 
  validateReviewIdParam,
  validateRouteProductId,
  validateAdminReviewQuery
} from "../middleware/validationMiddleware.js";
import { cleanHTML } from "../utils/htmlSanitizer.js";
import { reviewSubmitRateLimit } from "../middleware/rateLimitMiddleware.js";
import { enqueueNotification } from "../queue/queues.js";
import { httpCache } from "../middleware/httpCache.js";
import { invalidateCache } from "../middleware/cacheMiddleware.js";
import { revalidateFrontendTags } from "../services/frontendRevalidator.js";
import { mintReviewToken, readReviewToken, reviewLinkUrl, LINK_TTL_DAYS } from "../services/reviewLinkService.js";
import { getGoogleReviewUrl } from "../config/googleReview.js";

const router = express.Router();

// Helper function to calculate product rating stats.
// Central hook for review-cache invalidation: every rating-affecting write
// (submit / approve / reject / delete / admin-create) funnels through here, so
// clearing caches in one place keeps them consistent. Also revalidates the
// storefront (the PDP embeds the rating in its JSON-LD; testimonials feed home).
const updateProductRatingStats = async (productId) => {
  const reviews = await reviewRepository.find({ product: productId, isApproved: true });

  const stats = reviews.length === 0
    ? { averageRating: 0, totalReviews: 0 }
    : {
        averageRating: parseFloat((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length).toFixed(1)),
        totalReviews: reviews.length,
      };

  const product = await Product.findByIdAndUpdate(productId, stats, { new: true }).select('slug');

  // 'reviews' clears review lists/summaries; 'products' clears product caches
  // whose payload carries the (now-changed) averageRating.
  invalidateCache('reviews', 'products');
  revalidateFrontendTags(['home:testimonials', ...(product?.slug ? [`product:${product.slug}`] : [])]);
};

// @route   GET /reviews/products/:productId
// @desc    Get all approved reviews for a product with filtering and sorting
// @access  Public
router.get("/products/:productId", validateRouteProductId, httpCache('REVIEWS_PRODUCT'), asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, sortBy = "createdAt", order = "desc", minRating, maxRating, hasImages } = req.query;
  const productId = req.params.productId;

  // Build filter
  const filter = { product: productId, isApproved: true };
  
  if (minRating) {
    filter.rating = { ...filter.rating, $gte: parseInt(minRating) };
  }
  
  if (maxRating) {
    filter.rating = { ...filter.rating, $lte: parseInt(maxRating) };
  }
  
  if (hasImages === "true") {
    filter["images.0"] = { $exists: true };
  }

  // Build sort
  const sort = {};
  sort[sortBy] = order === "asc" ? 1 : -1;

  // Execute query with pagination
  const reviews = await reviewRepository.find(filter)
    .populate("user", "name")
    .sort(sort)
    .limit(limit * 1)
    .skip((page - 1) * limit)
    .lean();

  // Get total count for pagination
  const totalReviews = await reviewRepository.countDocuments(filter);

  // Format response
  const formattedReviews = reviews.map(review => ({
    id: review._id,
    // Imported (WooCommerce) and manual reviews have no linked user — fall back to guestName.
    user: {
      id: review.user?._id || null,
      name: review.user?.name || review.guestName || "Anonymous"
    },
    rating: review.rating,
    title: review.title,
    comment: review.comment,
    images: review.images,
    isVerifiedPurchase: review.isVerifiedPurchase,
    helpfulCount: review.helpfulCount,
    createdAt: review.createdAt
  }));

  res.json({
    success: true,
    count: formattedReviews.length,
    pagination: {
      currentPage: parseInt(page),
      totalPages: Math.ceil(totalReviews / limit),
      totalReviews,
      hasNext: page * limit < totalReviews,
      hasPrev: page > 1
    },
    reviews: formattedReviews
  });
}));

// @route   GET /reviews/products/:productId/summary
// @desc    Get review summary for a product
// @access  Public
router.get("/products/:productId/summary", validateRouteProductId, httpCache('REVIEWS_SUMMARY'), asyncHandler(async (req, res) => {
  const productId = req.params.productId;

  // Get all approved reviews for this product
  const reviews = await reviewRepository.find({ product: productId, isApproved: true });

  if (reviews.length === 0) {
    return res.json({
      success: true,
      summary: {
        averageRating: 0,
        totalReviews: 0,
        ratingDistribution: {
          "5": 0,
          "4": 0,
          "3": 0,
          "2": 0,
          "1": 0
        }
      }
    });
  }

  // Calculate average rating
  const totalRating = reviews.reduce((sum, review) => sum + review.rating, 0);
  const averageRating = totalRating / reviews.length;

  // Calculate rating distribution
  const ratingDistribution = {
    "5": 0,
    "4": 0,
    "3": 0,
    "2": 0,
    "1": 0
  };

  reviews.forEach(review => {
    ratingDistribution[review.rating.toString()]++;
  });

  res.json({
    success: true,
    summary: {
      averageRating: parseFloat(averageRating.toFixed(1)),
      totalReviews: reviews.length,
      ratingDistribution
    }
  });
}));

/**
 * The site-wide "4.8 out of 5, from N reviews" figure for the home-page header.
 *
 * Read from the per-product stats that updateProductRatingStats keeps (one row
 * per product), NOT by grouping the reviews collection: that is a scan over
 * every review ever written, while this reads one small row per product.
 * Weighted by each product's review count, so one product with a single 5-star
 * review cannot outweigh one with two hundred. Soft-deleted products are left
 * out; a product that is only out of stock keeps its reviews, they are still
 * real customers' words. Returns null when there is
 * nothing to show, and the caller decides whether a small count is worth
 * showing at all. A failure here must never take the testimonials down with it.
 */
async function siteRatingSummary() {
  try {
    const [row] = await Product.aggregate([
      { $match: { deletedAt: null, totalReviews: { $gt: 0 } } },
      { $group: {
        _id: null,
        count: { $sum: '$totalReviews' },
        weighted: { $sum: { $multiply: ['$averageRating', '$totalReviews'] } },
      } },
    ]);
    if (!row || !row.count) return null;
    return { average: Math.round((row.weighted / row.count) * 10) / 10, count: row.count };
  } catch (err) {
    console.warn('[reviews] site rating summary failed:', err.message);
    return null;
  }
}

// @route   GET /reviews/testimonials
// @desc    Approved reviews flagged as testimonials, for the homepage (across all products)
// @access  Public
router.get("/testimonials", httpCache('TESTIMONIALS'), asyncHandler(async (req, res) => {
  // The home page shows every testimonial in a slider now, so the default is
  // what an admin can reasonably flag rather than what fitted in a 3-up grid.
  // Still bounded: this is a public, edge-cached endpoint, and the callers pass
  // no query string so that Cloudflare can purge it by exact url.
  const limit = Math.min(parseInt(req.query.limit) || 24, 50);

  const reviews = await reviewRepository.find({ isTestimonial: true, isApproved: true })
    .populate("user", "name")
    .populate("product", "name slug images")
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  const testimonials = reviews.map(r => ({
    id: r._id,
    name: r.user?.name || r.guestName || "Anonymous",
    rating: r.rating,
    title: r.title,
    comment: r.comment,
    isVerifiedPurchase: r.isVerifiedPurchase,
    createdAt: r.createdAt,
    product: r.product ? {
      id: r.product._id,
      name: r.product.name,
      slug: r.product.slug,
      image: r.product.images?.[0]?.url || null
    } : null
  }));

  res.json({
    success: true, count: testimonials.length, testimonials, summary: await siteRatingSummary(),
    // The home page's "Review us on Google" button (config/googleReview.js); null hides it.
    googleReviewUrl: getGoogleReviewUrl(),
  });
}));

// @route   GET /reviews/user
// @desc    Get all reviews submitted by the current user
// @access  Private
router.get("/user", protect, asyncHandler(async (req, res) => {
  // Bounded: `limit` and `page` come from the query string, and `sortBy` used to be
  // any field name the caller chose. A customer has few reviews, so page/skip is
  // kept for the existing callers, but never unbounded.
  const page = Math.max(1, Math.min(1000, parseInt(req.query.page, 10) || 1));
  const limit = Math.max(1, Math.min(50, parseInt(req.query.limit, 10) || 10));
  const sortBy = ["createdAt", "updatedAt", "rating"].includes(req.query.sortBy) ? req.query.sortBy : "createdAt";
  const order = req.query.order === "asc" ? "asc" : "desc";
  const userId = req.user._id;

  // Build filter
  const filter = { user: userId };

  // Build sort (newest-first ties broken by _id so pages are stable)
  const sort = { [sortBy]: order === "asc" ? 1 : -1, _id: order === "asc" ? 1 : -1 };

  // Execute query with pagination
  const reviews = await reviewRepository.find(filter)
    .populate("product", "name images slug")
    .sort(sort)
    .limit(limit)
    .skip((page - 1) * limit)
    .lean();

  // Get total count for pagination
  const totalReviews = await reviewRepository.countDocuments(filter);

  // Format response
  const formattedReviews = reviews.map(review => ({
    id: review._id,
    product: review.product ? {
      id: review.product._id,
      name: review.product.name,
      slug: review.product.slug,
      image: review.product.images && review.product.images.length > 0 ? review.product.images[0] : null
    } : null,
    rating: review.rating,
    title: review.title,
    comment: review.comment,
    images: review.images,
    isVerifiedPurchase: review.isVerifiedPurchase,
    isApproved: review.isApproved,
    helpfulCount: review.helpfulCount,
    createdAt: review.createdAt
  }));

  res.json({
    success: true,
    count: formattedReviews.length,
    pagination: {
      currentPage: parseInt(page),
      totalPages: Math.ceil(totalReviews / limit),
      totalReviews,
      hasNext: page * limit < totalReviews,
      hasPrev: page > 1
    },
    reviews: formattedReviews
  });
}));

// @route   POST /reviews/products/:productId
// @desc    Submit a new review for a product
// @access  Private (authenticated users)
router.post("/products/:productId", protect, reviewSubmitRateLimit, validateReviewSubmission, asyncHandler(async (req, res) => {
  const { rating, title, comment, images } = req.body;
  const productId = req.params.productId;
  const userId = req.user._id;

  // Sanitize rich-text fields before storage
  const safeTitle   = cleanHTML(title);
  const safeComment = cleanHTML(comment);

  // Check if product exists
  const product = await Product.findById(productId);
  if (!product) {
    return res.status(404).json({
      success: false,
      message: "Product not found"
    });
  }

  // Check if user already submitted a review for this product
  const existingReview = await reviewRepository.findOne({ product: productId, user: userId });
  if (existingReview) {
    return res.status(400).json({
      success: false,
      message: "You have already submitted a review for this product"
    });
  }

  // `returned` counts too: an approved return moves the WHOLE order onto that stage,
  // and one returned line must not strip the verified-purchase badge from the other
  // items the customer actually received and kept.
  const isVerifiedPurchase = !!(await Order.exists({
    user: userId,
    "items.product": productId,
    status: { $in: ["delivered", "returned"] }
  }));

  // Create review
  const review = reviewRepository.build({
    product: productId,
    user: userId,
    rating,
    title: safeTitle,
    comment: safeComment,
    images,
    isVerifiedPurchase,
    isApproved: false // Default to pending approval
  });

  const savedReview = await review.save();

  // Populate user info for response
  await savedReview.populate("user", "name");

  // Notify the support inbox of the new (pending) review — best-effort, async.
  enqueueNotification("send-admin-review-alert", { reviewId: savedReview._id.toString() });

  // Open a linked support ticket. The adapter only does so for LOW-rated reviews
  // — a happy customer needs no follow-up, and ticketing every 5★ would bury the
  // queue in work that does not exist.
  enqueueNotification("create-support-ticket", {
    sourceModel: "Review",
    sourceId: savedReview._id.toString(),
  });

  res.status(201).json({
    success: true,
    message: "Review submitted successfully and pending approval",
    review: {
      id: savedReview._id,
      rating: savedReview.rating,
      title: savedReview.title,
      comment: savedReview.comment,
      images: savedReview.images,
      isApproved: savedReview.isApproved,
      createdAt: savedReview.createdAt
    }
  });
}));

// @route   PUT /reviews/:reviewId
// @desc    Update own review
// @access  Private (review owner)
router.put("/:reviewId", protect, validateReviewUpdate, asyncHandler(async (req, res) => {
  const { rating, title, comment, images } = req.body;
  const reviewId = req.params.reviewId;
  const userId = req.user._id;

  // Sanitize rich-text fields before storage
  const safeTitle   = cleanHTML(title);
  const safeComment = cleanHTML(comment);

  // Find review
  const review = await reviewRepository.findById(reviewId);
  if (!review) {
    return res.status(404).json({
      success: false,
      message: "Review not found"
    });
  }

  // Check ownership (imported/manual reviews have no owner and can't be edited by users)
  if (!review.user || review.user.toString() !== userId.toString()) {
    return res.status(403).json({
      success: false,
      message: "Not authorized to update this review"
    });
  }

  // Update review
  review.rating = rating;
  review.title = safeTitle;
  review.comment = safeComment;
  // Only when sent: an edit that leaves the photos alone (the profile "My reviews"
  // form) must not wipe them.
  if (images !== undefined) review.images = images;
  // Reset approval status when updating
  review.isApproved = false;

  const updatedReview = await review.save();

  // Update product rating stats
  await updateProductRatingStats(review.product);

  res.json({
    success: true,
    message: "Review updated successfully",
    review: {
      id: updatedReview._id,
      rating: updatedReview.rating,
      title: updatedReview.title,
      comment: updatedReview.comment,
      isApproved: updatedReview.isApproved,
      updatedAt: updatedReview.updatedAt
    }
  });
}));

// @route   DELETE /reviews/:reviewId
// @desc    Delete own review
// @access  Private (review owner)
router.delete("/:reviewId", protect, validateReviewIdParam, asyncHandler(async (req, res) => {
  const reviewId = req.params.reviewId;
  const userId = req.user._id;

  // Find review
  const review = await reviewRepository.findById(reviewId);
  if (!review) {
    return res.status(404).json({
      success: false,
      message: "Review not found"
    });
  }

  // Check ownership (imported/manual reviews have no owner and can't be edited by users)
  if (!review.user || review.user.toString() !== userId.toString()) {
    return res.status(403).json({
      success: false,
      message: "Not authorized to delete this review"
    });
  }

  // Delete review
  await reviewRepository.findByIdAndDelete(reviewId);

  // Update product rating stats
  await updateProductRatingStats(review.product);

  res.json({
    success: true,
    message: "Review deleted successfully"
  });
}));

// @route   POST /reviews/:reviewId/helpful
// @desc    Mark a review as helpful
// @access  Private (authenticated users)
router.post("/:reviewId/helpful", protect, validateReviewIdParam, asyncHandler(async (req, res) => {
  const reviewId = req.params.reviewId;

  // Find review
  const review = await reviewRepository.findById(reviewId);
  if (!review) {
    return res.status(404).json({
      success: false,
      message: "Review not found"
    });
  }

  // Increment helpful count
  review.helpfulCount += 1;
  const updatedReview = await review.save();

  res.json({
    success: true,
    message: "Review marked as helpful",
    helpfulCount: updatedReview.helpfulCount
  });
}));

// ADMIN ROUTES

// @route   GET /reviews/admin
// @desc    Get all reviews (admin) with filtering
// @access  Private/Admin
router.get("/admin", protect, admin, validateAdminReviewQuery, asyncHandler(async (req, res) => {
  const { page = 1, limit = 10, status, productId, userId, sortBy = "createdAt", order = "desc" } = req.query;
  
  // Build filter
  const filter = {};
  
  if (status === "approved") {
    filter.isApproved = true;
  } else if (status === "pending") {
    filter.isApproved = false;
  }
  
  if (productId) {
    filter.product = productId;
  }
  
  if (userId) {
    filter.user = userId;
  }

  // Build sort
  const sort = {};
  sort[sortBy] = order === "asc" ? 1 : -1;

  // Execute query with pagination
  const reviews = await reviewRepository.find(filter)
    .populate("user", "name email")
    .populate("product", "name")
    .sort(sort)
    .limit(limit * 1)
    .skip((page - 1) * limit)
    .lean();

  // Get total count for pagination
  const totalReviews = await reviewRepository.countDocuments(filter);

  res.json({
    success: true,
    count: reviews.length,
    pagination: {
      currentPage: parseInt(page),
      totalPages: Math.ceil(totalReviews / limit),
      totalReviews,
      hasNext: page * limit < totalReviews,
      hasPrev: page > 1
    },
    reviews
  });
}));

// @route   POST /reviews/admin
// @desc    Create a manual review (admin) — custom reviewer name, auto-approved.
//          Used for seeding reviews and testimonials. Renders identically to a real review.
// @access  Private/Admin
router.post("/admin", protect, admin, asyncHandler(async (req, res) => {
  const { productId, reviewerName, rating, title, comment, isVerifiedPurchase, isTestimonial, date } = req.body;

  const ratingNum = parseInt(rating, 10);
  if (!productId || !reviewerName?.trim() || !comment?.trim() || !(ratingNum >= 1 && ratingNum <= 5)) {
    return res.status(400).json({
      success: false,
      message: "productId, reviewerName, comment and rating (1-5) are required"
    });
  }

  if (comment.trim().length > ADMIN_COMMENT_MAX) {
    // A clear sentence beats a Mongoose validation error surfacing as a 500.
    return res.status(400).json({
      success: false,
      message: `Comment is ${comment.trim().length} characters — the maximum is ${ADMIN_COMMENT_MAX}.`,
    });
  }

  const product = await Product.findById(productId).select("_id");
  if (!product) {
    return res.status(404).json({ success: false, message: "Product not found" });
  }

  const review = reviewRepository.build({
    product: productId,
    guestName: reviewerName.trim(),
    rating: ratingNum,
    title: cleanHTML(title || ""),
    comment: cleanHTML(comment),
    isVerifiedPurchase: !!isVerifiedPurchase,
    isTestimonial: !!isTestimonial,
    isApproved: true // admin-authored → live immediately
  });
  await review.save();

  // Optional backdating so seeded reviews can blend into history.
  if (date && !Number.isNaN(Date.parse(date))) {
    await reviewRepository.collection.updateOne({ _id: review._id }, { $set: { createdAt: new Date(date) } });
  }

  await updateProductRatingStats(productId);

  res.status(201).json({
    success: true,
    message: "Review created",
    review: {
      id: review._id,
      name: review.guestName,
      rating: review.rating,
      title: review.title,
      comment: review.comment,
      isVerifiedPurchase: review.isVerifiedPurchase,
      isTestimonial: review.isTestimonial,
      isApproved: review.isApproved
    }
  });
}));

// @route   PUT /reviews/:reviewId/testimonial
// @desc    Toggle a review's testimonial flag (admin)
// @access  Private/Admin
router.put("/:reviewId/testimonial", protect, admin, validateReviewIdParam, asyncHandler(async (req, res) => {
  const review = await reviewRepository.findByIdAndUpdate(
    req.params.reviewId,
    { isTestimonial: !!req.body.isTestimonial },
    { new: true }
  );

  if (!review) {
    return res.status(404).json({ success: false, message: "Review not found" });
  }

  // Toggling testimonial status doesn't change ratings (so it skips the central
  // hook), but it does change the testimonials list on the home page.
  invalidateCache('reviews');
  revalidateFrontendTags(['home:testimonials']);

  res.json({
    success: true,
    message: review.isTestimonial ? "Marked as testimonial" : "Removed from testimonials",
    review: { id: review._id, isTestimonial: review.isTestimonial }
  });
}));

// @route   PUT /reviews/:reviewId/approve
// @desc    Approve a review (admin)
// @access  Private/Admin
router.put("/:reviewId/approve", protect, admin, validateReviewIdParam, asyncHandler(async (req, res) => {
  const reviewId = req.params.reviewId;

  // Find and update review
  const review = await reviewRepository.findByIdAndUpdate(
    reviewId,
    { isApproved: true },
    { new: true }
  );

  if (!review) {
    return res.status(404).json({
      success: false,
      message: "Review not found"
    });
  }

  // Update product rating stats
  await updateProductRatingStats(review.product);

  res.json({
    success: true,
    message: "Review approved successfully",
    review: {
      id: review._id,
      isApproved: review.isApproved,
      updatedAt: review.updatedAt
    }
  });
}));

// @route   PUT /reviews/:reviewId/reject
// @desc    Reject a review (admin)
// @access  Private/Admin
router.put("/:reviewId/reject", protect, admin, validateReviewIdParam, asyncHandler(async (req, res) => {
  const reviewId = req.params.reviewId;

  // Find and update review
  const review = await reviewRepository.findByIdAndUpdate(
    reviewId,
    { isApproved: false },
    { new: true }
  );

  if (!review) {
    return res.status(404).json({
      success: false,
      message: "Review not found"
    });
  }

  // Update product rating stats
  await updateProductRatingStats(review.product);

  res.json({
    success: true,
    message: "Review rejected successfully",
    review: {
      id: review._id,
      isApproved: review.isApproved,
      updatedAt: review.updatedAt
    }
  });
}));

// @route   DELETE /reviews/:reviewId/admin
// @desc    Delete any review (admin)
// @access  Private/Admin
router.delete("/:reviewId/admin", protect, admin, validateReviewIdParam, asyncHandler(async (req, res) => {
  const reviewId = req.params.reviewId;

  // Find review
  const review = await reviewRepository.findById(reviewId);
  if (!review) {
    return res.status(404).json({
      success: false,
      message: "Review not found"
    });
  }

  // Store product ID for updating stats
  const productId = review.product;

  // Delete review
  await reviewRepository.findByIdAndDelete(reviewId);

  // Update product rating stats
  await updateProductRatingStats(productId);

  res.json({
    success: true,
    message: "Review deleted successfully"
  });
}));

// ── Signed review links ──────────────────────────────────────────────────────
/*
  Lets a real buyer review without an account. Most sales here start on a phone
  call or WhatsApp and check out as a guest; posting a review requires a login
  and the request email skips guest orders, so those customers were never asked
  and could not have answered. Admin mints a link for one order + product, the
  salesperson sends it, the customer writes the review.

  The token carries the proof of purchase (see services/reviewLinkService.js),
  so these publish immediately: an admin approving a review whose purchase the
  server already verified adds a delay and no safety.
*/

// @route   POST /reviews/admin/review-link
// @desc    Mint a shareable review link for one product on one order
// @access  Private/Admin
router.post("/admin/review-link", protect, admin, asyncHandler(async (req, res) => {
  const { orderId, productId } = req.body || {};
  if (!orderId || !productId) {
    return res.status(400).json({ success: false, message: "orderId and productId are required" });
  }

  // The order must exist, must contain the product, and must have been
  // delivered — a link minted before delivery would invite a review of
  // something the customer has not received.
  const order = await Order.findById(orderId).select("items status shippingAddress user");
  if (!order) return res.status(404).json({ success: false, message: "Order not found" });

  const onOrder = (order.items || []).some((i) => String(i.product) === String(productId));
  if (!onOrder) {
    return res.status(400).json({ success: false, message: "That product is not on this order" });
  }
  if (!["delivered", "returned"].includes(order.status)) {
    return res.status(400).json({
      success: false,
      message: `Order is ${order.status} — a review link is only issued after delivery`,
    });
  }

  // Already reviewed through a link? Say so rather than minting a token that
  // can only fail at the far end, in front of the customer.
  const existing = await reviewRepository.findOne({ order: orderId, product: productId });
  if (existing) {
    return res.status(409).json({ success: false, message: "This order line already has a review" });
  }

  const { token, expiresAt } = mintReviewToken(orderId, productId, LINK_TTL_DAYS);
  res.json({
    success: true,
    url: reviewLinkUrl(token),
    expiresAt,
    expiresInDays: LINK_TTL_DAYS,
  });
}));

// @route   GET /reviews/link/:token
// @desc    What a review link points at, for the public review page
// @access  Public
router.get("/link/:token", reviewSubmitRateLimit, asyncHandler(async (req, res) => {
  const read = readReviewToken(req.params.token);
  if (!read.ok) {
    return res.status(read.reason === "expired" ? 410 : 400).json({
      success: false,
      code: read.reason,
      message: read.reason === "expired"
        ? "This review link has expired. Ask us for a fresh one."
        : "This review link is not valid.",
    });
  }

  const [product, order, already] = await Promise.all([
    Product.findById(read.productId).select("name slug images"),
    Order.findById(read.orderId).select("shippingAddress user"),
    reviewRepository.findOne({ order: read.orderId, product: read.productId }),
  ]);
  if (!product) return res.status(404).json({ success: false, message: "Product not found" });
  if (already) {
    return res.status(409).json({
      success: false,
      code: "already-used",
      message: "A review has already been submitted using this link. Thank you!",
    });
  }

  res.json({
    success: true,
    product: {
      id: product._id,
      name: product.name,
      slug: product.slug,
      image: product.images?.[0]?.url || product.images?.[0] || "",
    },
    // Prefilled, and editable on the page: the name on the order is usually
    // right, but it is the customer's review and their name to choose.
    suggestedName: order?.shippingAddress?.fullName || order?.shippingAddress?.name || "",
    expiresAt: read.expiresAt,
  });
}));

// @route   POST /reviews/link/:token
// @desc    Submit a review through a signed link, without signing in
// @access  Public (the token is the authorisation)
router.post("/link/:token", reviewSubmitRateLimit, asyncHandler(async (req, res) => {
  const read = readReviewToken(req.params.token);
  if (!read.ok) {
    return res.status(read.reason === "expired" ? 410 : 400).json({
      success: false,
      code: read.reason,
      message: read.reason === "expired"
        ? "This review link has expired. Ask us for a fresh one."
        : "This review link is not valid.",
    });
  }

  const ratingNum = parseInt(req.body?.rating, 10);
  const name = String(req.body?.name || "").trim();
  const comment = String(req.body?.comment || "").trim();
  if (comment.length > CUSTOMER_COMMENT_MAX) {
    return res.status(400).json({
      success: false,
      message: `Your review must be under ${CUSTOMER_COMMENT_MAX} characters.`,
    });
  }
  if (!(ratingNum >= 1 && ratingNum <= 5) || !name || !comment) {
    return res.status(400).json({
      success: false,
      message: "A rating of 1-5, your name and a comment are required",
    });
  }

  const product = await Product.findById(read.productId).select("_id");
  if (!product) return res.status(404).json({ success: false, message: "Product not found" });

  const review = reviewRepository.build({
    product: read.productId,
    order: read.orderId,
    guestName: name.slice(0, 80),
    rating: ratingNum,
    title: cleanHTML(String(req.body?.title || "")),
    comment: cleanHTML(comment),
    // The token names a delivered order holding this product. That IS the
    // verification, and it is stronger than the logged-in path's lookup.
    isVerifiedPurchase: true,
    isApproved: true,
  });

  try {
    await review.save();
  } catch (err) {
    // The unique (order, product) index is what makes a link single-use, and
    // it is the only check that holds when the same link is opened twice at
    // once. 11000 here means the other tap won.
    if (err?.code === 11000) {
      return res.status(409).json({
        success: false,
        code: "already-used",
        message: "A review has already been submitted using this link. Thank you!",
      });
    }
    throw err;
  }

  await updateProductRatingStats(read.productId);

  res.status(201).json({ success: true, message: "Thank you — your review is live." });
}));

export default router;