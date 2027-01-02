/**
 * API Router - Domain-Driven Route Aggregation
 * 
 * Groups all routes by domain and applies domain-level middleware.
 * This is the single entry point for all /api/v1/* routes.
 * 
 * Architecture:
 * - Auth Domain: authentication, social auth, token introspection
 * - Product Domain: products, categories, brands, vehicles, questions
 * - User Domain: users, profile, cart, wishlist, reviews
 * - Order Domain: orders, returns, payments, razorpay
 * - Admin Domain: dashboard, warehouses, delivery zones, wordpress, media
 * - Contact Domain: contact forms, consultations
 * - Monitoring Domain: rate limits, redis, adaptive throttling, scheduled tasks
 */

import express from 'express';
import { 
  publicBrowsingRateLimit,
  authenticatedUserRateLimit,
  checkoutRateLimit,
  adminRouteRateLimit,
  contactFormRateLimit,
  consultationRateLimit,
  partnershipRateLimit,
  returnsRateLimit
} from '../middleware/rateLimitMiddleware.js';
import { setRequestTimeout } from '../app.js';
import { optionalAuth } from '../middleware/authMiddleware.js';

// Import domain route modules
import authRoutes from './auth.js';
import tokenIntrospectionRoutes from './tokenIntrospection.js';

import productRoutes from './products.js';
import categoryRoutes from './categories.js';
import brandRoutes from './brands.js';
import vehicleRoutes from './vehicles.js';
import productQuestionRoutes from './productQuestions.js';
import feedRoutes from './feeds.js';

import userRoutes from './users.js';
import profileRoutes from './profile.js';
import cartRoutes from './cart.js';
import wishlistRoutes from './wishlist.js';
import reviewRoutes from './reviews.js';
import orderRatingRoutes from './orderRatings.js';
import stockNotificationRoutes from './stockNotifications.js';
import appPushRoutes from './appPush.js';
import appInboxRoutes from './appInbox.js';

import orderRoutes from './orders.js';
import preOrderRoutes from './preOrders.js';
import returnRoutes from './returnRoutes.js';
import razorpayRoutes from './razorpay.js';
import paymentMethodRoutes from './paymentMethods.js';
import paymentConfigRoutes from './paymentConfig.js';
import checkoutRoutes from './checkout.js';
import couponRoutes from './coupons.js';
import loyaltyRoutes from './loyalty.js';
import campaignRoutes from './campaigns.js';
import affiliateRoutes from './affiliates.js';

import dashboardRoutes from './dashboard.js';
import analyticsRoutes from './analytics.js';
import leadRoutes from './leads.js';
import salesRepRoutes from './salesReps.js';
import staffRoutes from './staff.js';
import followUpRoutes from './followUps.js';
import hotSoupRoutes from './hotSoup.js';
import sprocketRoutes from './sprocket.js';
import rexaWebRoutes from './rexaWeb.js';
import whatsappChatsRoutes from './whatsappChats.js';
import instagramChatsRoutes from './instagramChats.js';
import callsRoutes from './calls.js';
import salesCouponRoutes from './salesCoupons.js';
import qrOfferRoutes from './qrOffers.js';
import qrCampaignRoutes from './qrCampaigns.js';
import hrRoutes from './hr/index.js';
import chatRoutes from './chat.js';
import warehouseRoutes from './warehouses.js';
import deliveryZoneRoutes from './deliveryZones.js';
import mediaRoutes from './media.js';
import uploadRoutes from './uploads.js';
import pageSeoRoutes from './pageSeo.js';
import promoBannerRoutes from './promoBanners.js';
import festivalThemeRoutes from './festivalTheme.js';
import festivalOfferRoutes from './festivalOffer.js';
import deliveryFeeRoutes from './deliveryFees.js';
import spinRoutes from './spin.js';
import scheduledTasksRoutes from './scheduledTasks.js';

import contactRoutes from './contact.js';
import consultationRoutes from './consultation.js';
import partnershipRoutes from './partnership.js';
import supportRoutes from './support.js';
import careersRoutes from './careers.js';
import clientErrorRoutes from './clientErrors.js';
import journeyRoutes from './journey.js';
import helpfulRoutes from './helpful.js';
import featureRoutes from './features.js';
import googleConnectionRoutes from './googleConnections.js';
import customerMessageRoutes from './customerMessages.js';
import instagramAutoDmRoutes from './instagramAutoDm.js';

import rateLimitDashboardRoutes from './rateLimitDashboard.js';
import adaptiveThrottlingRoutes from './adaptiveThrottling.js';
import redisMonitorRoutes from './redisMonitor.js';
import securityRoutes from './security.js';
import csrfTokenRoutes from './csrfToken.js';
import surveyRoutes from './surveys.js';
import adminStatsRoutes from './adminStats.js';
import adminRevenueRoutes from './adminRevenue.js';
import adminMarginRoutes from './adminMargins.js';
import adminTeamActivityRoutes from './adminTeamActivity.js';
import adminOverviewRoutes from './adminOverview.js';
import adminToPayRoutes from './adminToPay.js';
import adminSlipTemplateRoutes from './adminSlipTemplates.js';
import adminLookupRoutes from './adminLookup.js';
import paymentRequestRoutes from './paymentRequests.js';
import customerMoneyRoutes from './customerMoney.js';
import importShipmentRoutes from './importShipments.js';
import slipReaderRoutes from './slipReader.js';
import subscriptionDueRoutes from './subscriptionDues.js';
import supplierBillRoutes from './supplierBills.js';
import gstInvoiceRoutes from './gstInvoices.js';
import whatsappRoutes from './whatsapp.js';
import incentiveRoutes from './incentives.js';
import googleReviewRoutes from './googleReviews.js';
import orderClaimRoutes from './orderClaims.js';
import supplierRoutes from './suppliers.js';
import supplierFeedbackRoutes from './supplierFeedback.js';
import courierPartnerRoutes from './courierPartners.js';
import supplierEnquiryRoutes from './supplierEnquiries.js';
import procurementPartnerRoutes from './procurementPartners.js';
import partnerRoutes from './partner.js';
import pushRoutes from './push.js';
import notificationRoutes from './notifications.js';
import approvalsRoutes from './approvals.js';
import redirectRoutes from './redirects.js';
import reelRoutes from './reels.js';
import adminReelRoutes from './adminReels.js';
import installerRoutes from './installers.js';

const apiRouter = express.Router();

// ============================================================================
// AUTH DOMAIN
// Routes: /auth/*, /admin/token/*
// Rate Limit: 5 req/min (strict for security)
// ============================================================================
apiRouter.use('/auth', authRoutes);
// DISABLED: socialAuthRoutes conflicts with auth.js Google OAuth implementation
// The auth.js version uses secure one-time code exchange (PKCE-lite) with Redis
// apiRouter.use('/auth', socialAuthRoutes);
apiRouter.use('/admin/token', tokenIntrospectionRoutes);

// ============================================================================
// PRODUCT DOMAIN
// Routes: /products/*, /categories/*, /brands/*, /vehicles/*, /product-questions/*
// Rate Limit: 300 req/min (public browsing)
// Timeout: 60s for search (complex queries)
// ============================================================================
apiRouter.use('/products/search', setRequestTimeout(60000), publicBrowsingRateLimit, productRoutes);
apiRouter.use('/products', publicBrowsingRateLimit, productRoutes);
// Marketing catalogue feeds (Meta Commerce, etc.) — pulled by external platforms.
apiRouter.use('/feeds', feedRoutes);
apiRouter.use('/categories', publicBrowsingRateLimit, categoryRoutes);
apiRouter.use('/brands', publicBrowsingRateLimit, brandRoutes);
apiRouter.use('/vehicles', publicBrowsingRateLimit, vehicleRoutes);
apiRouter.use('/product-questions', publicBrowsingRateLimit, productQuestionRoutes);
// Old-slug → new-slug map for renamed pages (frontend middleware 301s old URLs).
apiRouter.use('/redirects', publicBrowsingRateLimit, redirectRoutes);
// Installer Finder: public map list + detail; staff CRUD guarded in-route (routes/installers.js).
apiRouter.use('/installers', publicBrowsingRateLimit, installerRoutes);

// ============================================================================
// USER DOMAIN
// Routes: /users/*, /profile/*, /cart/*, /wishlist/*, /reviews/*
// Rate Limit: 600 req/min (authenticated users)
// ============================================================================
apiRouter.use('/users', authenticatedUserRateLimit, userRoutes);
apiRouter.use('/profile', authenticatedUserRateLimit, profileRoutes);
apiRouter.use('/cart', publicBrowsingRateLimit, optionalAuth, cartRoutes);  // Cart supports guest and authenticated users
apiRouter.use('/wishlist', authenticatedUserRateLimit, wishlistRoutes);
apiRouter.use('/reviews', publicBrowsingRateLimit, reviewRoutes);  // Reviews can be browsed publicly
// Customer rating of the sale/service on a delivered order (sales incentives).
apiRouter.use('/order-ratings', publicBrowsingRateLimit, orderRatingRoutes);
// Back-in-stock ("Notify me") — self endpoints (auth) + admin demand list (guarded in-route)
apiRouter.use('/stock-notifications', authenticatedUserRateLimit, stockNotificationRoutes);
// Customer app phones for notifications (Expo push) — register / sign-out.
apiRouter.use('/app-push', authenticatedUserRateLimit, appPushRoutes);
apiRouter.use('/app-inbox', authenticatedUserRateLimit, appInboxRoutes);

// ============================================================================
// ORDER DOMAIN
// Routes: /orders/*, /returns/*, /razorpay/*, /payment-methods/*
// Rate Limit: 60 req/min (checkout)
// Timeout: 120s for orders/payments (external API calls)
// ============================================================================
apiRouter.use('/orders', setRequestTimeout(120000), checkoutRateLimit, orderRoutes);
apiRouter.use('/pre-orders', setRequestTimeout(120000), checkoutRateLimit, preOrderRoutes);
apiRouter.use('/returns', setRequestTimeout(60000), returnsRateLimit, returnRoutes);
apiRouter.use('/razorpay', setRequestTimeout(120000), checkoutRateLimit, razorpayRoutes);
apiRouter.use('/payment-methods', checkoutRateLimit, paymentMethodRoutes);
// Public, non-secret payment config read by the PDP (EMI widget key). Carries its own
// cf-connecting-ip limiter in-route — not checkoutRateLimit, which is sized for checkout.
apiRouter.use('/payment-config', paymentConfigRoutes);
// Checkout pricing preview (coupon + karma). optionalAuth personalises eligibility for guests/users.
apiRouter.use('/checkout', checkoutRateLimit, optionalAuth, checkoutRoutes);
// Coupons: /available is public; admin CRUD is guarded in-route.
apiRouter.use('/coupons', publicBrowsingRateLimit, optionalAuth, couponRoutes);
// Loyalty/karma: storefront balance + admin config (guarded in-route).
apiRouter.use('/loyalty', authenticatedUserRateLimit, loyaltyRoutes);
// QR coupon offers: the page a scanned QR opens. Registration has its own limiter.
apiRouter.use('/qr-offers', publicBrowsingRateLimit, optionalAuth, qrOfferRoutes);
// Promotional campaigns: /:slug/me + /:slug/check-email are public (the printed QR
// lands here); admin CRUD is guarded in-route. optionalAuth so eligibility can be
// personalised for a signed-in customer while a logged-out visitor still gets told
// which email to sign in with.
apiRouter.use('/campaigns', publicBrowsingRateLimit, optionalAuth, campaignRoutes);
// Affiliate program: /apply is public (the sign-up form on /affiliates), /me* is the
// affiliate's own self-serve portal, and /admin/* is guarded in-route. optionalAuth so
// a signed-in applicant is linked to their account automatically — which is what makes
// the self-referral check possible later — while a logged-out visitor can still apply.
apiRouter.use('/affiliates', publicBrowsingRateLimit, optionalAuth, affiliateRoutes);
// Shoppable reels: the feed is public (optionalAuth personalises `viewerLiked`);
// upload/like/report need an account and carry their own limiters in-route.
apiRouter.use('/reels', publicBrowsingRateLimit, optionalAuth, reelRoutes);
// Rexa, the customer chat on the website (guests + shoppers): own limiters and optionalAuth inside.
apiRouter.use('/rexa', rexaWebRoutes);

// ============================================================================
// ADMIN DOMAIN
// Routes: /dashboard/*, /warehouses/*, /delivery-zones/*, /wordpress/*, /media/*, /scheduled-tasks/*
// Rate Limit: 200 req/15min (stricter than global 500 - higher value targets)
// Timeout: 120s for wordpress sync (bulk operations)
// ============================================================================
apiRouter.use('/dashboard', adminRouteRateLimit, dashboardRoutes);
// Historical analytics (admin-only, cached): /analytics/{overview,sales,revenue-breakdown,products,customers,geo,loyalty,returns-payments}
apiRouter.use('/analytics', adminRouteRateLimit, analyticsRoutes);
// Sales CRM / leads (admin-only; guarded in-route with protect+admin)
apiRouter.use('/leads', adminRouteRateLimit, leadRoutes);
// Name-only sales-rep profiles for CRM attribution (admin-only; guarded in-route)
apiRouter.use('/sales-reps', adminRouteRateLimit, salesRepRoutes);
// Staff panel (/team): invite redemption is public; everything else is active staff
// or admin, scoped per team inside staffService. Limiters are applied per route.
// "My delays" (follow-ups): own gate inside; mounted before /staff so its paths win.
apiRouter.use('/staff/delays', followUpRoutes);
apiRouter.use('/staff/hot-soup', hotSoupRoutes);
// Sprocket, the staff AI assistant: its own gate, before the /staff router.
apiRouter.use('/staff/sprocket', sprocketRoutes);
// Customer WhatsApp chats (the assistant's conversations): own gate, GTM + admin only.
apiRouter.use('/staff/whatsapp-chats', whatsappChatsRoutes);
apiRouter.use('/staff/instagram-chats', instagramChatsRoutes);
// Customer phone calls (Exotel): its own gate (GTM team + admin), before the /staff router.
apiRouter.use('/staff/calls', callsRoutes);
// GTM one-time salesman coupons: own gate (canSell) inside, before the /staff router.
apiRouter.use('/staff/sales-coupons', salesCouponRoutes);
// QR coupon campaigns: own gate inside (marketing runs them, sales sees results).
apiRouter.use('/staff/qr-campaigns', qrCampaignRoutes);
apiRouter.use('/staff', staffRoutes);
// HR system (docs/ADR-hr-system.md): employee profiles, attendance, leave, payroll.
// protect + per-user limiter inside; role checks on every route (middleware/hrAuth.js).
apiRouter.use('/hr', hrRoutes);
// Payment-slip reader: suggests UTR / date / amount from an attached slip (staff + admin).
apiRouter.use('/slip-reader', slipReaderRoutes);
// Team chat: admins + active staff only (never customers). Rate limit is applied
// inside the router so the long-lived /chat/stream SSE connection is not counted.
apiRouter.use('/chat', chatRoutes);
apiRouter.use('/warehouses', adminRouteRateLimit, warehouseRoutes);
apiRouter.use('/delivery-zones', adminRouteRateLimit, deliveryZoneRoutes);
apiRouter.use('/media', publicBrowsingRateLimit, mediaRoutes); // Public read access
apiRouter.use('/page-seo', publicBrowsingRateLimit, pageSeoRoutes); // Public read; admin write guarded in-route
// Site-wide promo banner: /active is public (read on every storefront page render);
// admin CRUD guarded in-route.
apiRouter.use('/promo-banners', publicBrowsingRateLimit, promoBannerRoutes);
apiRouter.use('/festival-theme', publicBrowsingRateLimit, festivalThemeRoutes);
apiRouter.use('/festival-offer', publicBrowsingRateLimit, festivalOfferRoutes);
// Delivery fees: /public is the storefront's cached display read; admin guarded in-route.
apiRouter.use('/delivery-fees', publicBrowsingRateLimit, deliveryFeeRoutes);

// Spin-to-Win. Almost every route is authenticated and per-order or per-admin, so the
// router gets no blanket public browsing limit; the spin itself carries its own limiter
// keyed on the real client IP. The one public route — GET /spin/public/live, the home
// hero's campaign teaser — therefore carries publicBrowsingRateLimit in-route rather
// than inheriting it here (see routes/spin.js).
apiRouter.use('/spin', spinRoutes);
apiRouter.use('/scheduled-tasks', adminRouteRateLimit, scheduledTasksRoutes);
apiRouter.use('/uploads', adminRouteRateLimit, uploadRoutes); // Admin-only: direct-to-Cloudinary signatures

// ============================================================================
// ADMIN MONITORING DOMAIN
// Routes: /admin/rate-limits/dashboard, /admin/adaptive-throttling, /admin/redis, /admin/stats
// Rate Limit: Admin-only (no rate limit applied here, protected by auth middleware in routes)
// ============================================================================
apiRouter.use('/admin/rate-limits/dashboard', rateLimitDashboardRoutes);
apiRouter.use('/admin/adaptive-throttling', adaptiveThrottlingRoutes);
apiRouter.use('/admin/redis', redisMonitorRoutes);
apiRouter.use('/admin/team-activity', adminTeamActivityRoutes);
apiRouter.use('/admin/overview', adminOverviewRoutes);
apiRouter.use('/admin/to-pay', adminToPayRoutes);
apiRouter.use('/admin/slip-templates', adminSlipTemplateRoutes);
apiRouter.use('/admin/lookup', adminLookupRoutes);
// Reels moderation + team upload: admins and active marketing staff (guarded in-route).
apiRouter.use('/admin/reels', adminRouteRateLimit, adminReelRoutes);
apiRouter.use('/payment-requests', paymentRequestRoutes);
apiRouter.use('/customer-money', customerMoneyRoutes);
// Import tracker for overseas purchases (services/importShipmentService.js).
apiRouter.use('/import-shipments', importShipmentRoutes);
apiRouter.use('/subscription-dues', subscriptionDueRoutes);
apiRouter.use('/supplier-bills', supplierBillRoutes);
// The real GST invoice Accounts uploads for a dispatched order (services/gstInvoiceService.js).
apiRouter.use('/gst-invoices', gstInvoiceRoutes);
apiRouter.use('/whatsapp', whatsappRoutes);
apiRouter.use('/incentives', incentiveRoutes);
// Google review bonus (salesperson sends a screenshot, marketing head / admin verifies → Roav Points).
apiRouter.use('/google-reviews', googleReviewRoutes);
// A GTM seller claims a website order they handled by phone (services/orderClaimService.js).
apiRouter.use('/order-claims', orderClaimRoutes);
apiRouter.use('/suppliers', supplierRoutes);
// How suppliers did on past orders: procurement rates, the admin reads (services/supplierFeedbackService.js).
apiRouter.use('/supplier-feedback', supplierFeedbackRoutes);
apiRouter.use('/courier-partners', courierPartnerRoutes);
apiRouter.use('/supplier-enquiries', supplierEnquiryRoutes);
apiRouter.use('/procurement/partners', procurementPartnerRoutes); // RV Partner: procurement review (docs/ADR-supplier-portal.md)
// RV Partner supplier app (Bearer supplier token; docs/ADR-supplier-portal.md).
apiRouter.use('/partner', partnerRoutes);
apiRouter.use('/push', pushRoutes);
apiRouter.use('/notifications', notificationRoutes);
// The Approvals tab: every approval waiting on the caller (services/approvalsHubService.js).
apiRouter.use('/approvals', approvalsRoutes);
apiRouter.use('/admin', adminStatsRoutes);
apiRouter.use('/admin', adminRevenueRoutes);
// Margins on supplier buys (admin only, guarded in-route): /admin/margins/*
apiRouter.use('/admin', adminMarginRoutes);

// ============================================================================
// CONTACT DOMAIN
// Routes: /contact/*, /consultation/*
// Rate Limit: 10 req/hour (contact), 5 req/hour (consultation) - spam prevention
// ============================================================================
apiRouter.use('/contact', contactFormRateLimit, contactRoutes);
apiRouter.use('/consultation', consultationRateLimit, consultationRoutes);
// Partnership applications (garages / dealers) → GTM leads sheet. 5/hour per real client IP.
apiRouter.use('/partnership', partnershipRateLimit, partnershipRoutes);
// Support tickets. Per-route limiters live inside the router because the
// customer and agent halves need different budgets. NOTE: /support/inbound (the
// Postmark webhook) is mounted in app.js AHEAD of CSRF and never reaches here.
apiRouter.use('/support', supportRoutes);
// Careers: public open-roles read + admin CRUD (guarded in-route). Applications
// (Phase 3) attach their own stricter limiter on the submit sub-route.
apiRouter.use('/careers', publicBrowsingRateLimit, careersRoutes);
// Customer-facing website errors: public POST (own per-IP limiter, always 204) and the
// staff/admin reads (protect + access check in-route). See routes/clientErrors.js.
apiRouter.use('/client-errors', clientErrorRoutes);
// Customer behaviour. Batches from browsers come in at /visits (app.js), not here.
apiRouter.use('/journey', journeyRoutes);
// "Was this helpful?" on FAQs and chats: public vote (own per-IP limiter), GTM + admin reads.
apiRouter.use('/helpful', helpfulRoutes);
// Feature switches: each app reads its own (public or staff); only the Developer head
// changes them, admins view. Guards are in-route — see routes/features.js.
apiRouter.use('/features', featureRoutes);
// Department Google accounts (sales@ → Google Calendar): admins manage, staff read their own. Guards in-route.
apiRouter.use('/google-connections', googleConnectionRoutes);
// Every email / WhatsApp message to a customer and whether it went: admin + marketing, read only.
apiRouter.use('/customer-messages', customerMessageRoutes);
apiRouter.use('/instagram-autodm', instagramAutoDmRoutes);

// ============================================================================
// SECURITY DOMAIN
// Routes: /security/* (CSP reports, security headers test)
// Rate Limit: None for CSP reports (browsers send automatically), protected by rate limiting middleware
// ============================================================================
apiRouter.use('/security', securityRoutes);
// CSRF token seed. Public GET, always no-store — lets a client that has only
// touched cached catalogue routes obtain a token before its first mutation.
apiRouter.use('/csrf-token', publicBrowsingRateLimit, csrfTokenRoutes);
// Anonymous staff surveys: public submit (own limiter inside), admin-only results.
apiRouter.use('/surveys', surveyRoutes);

export default apiRouter;
