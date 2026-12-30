// Application constants

export const APP_NAME = 'Autobacs India';
export const APP_DESCRIPTION = 'Premium automotive accessories and performance parts';

// API Endpoints
export const API_ENDPOINTS = {
  // Auth
  LOGIN: '/auth/login',
  REGISTER: '/auth/register',
  GET_ME: '/auth/me',
  
  // Products
  PRODUCTS: '/products',
  // Admin-only list: includes inactive products, uncached (see backend getAdminProducts).
  ADMIN_PRODUCTS: '/products/admin/list',
  PRODUCT_DETAIL: (id: string) => `/products/${id}`,
  FEATURED_PRODUCTS: '/products/featured',

  // Back-in-stock ("Notify me") + on-backorder ("Join the waiting list").
  // Both are StockNotificationRequest rows, distinguished by `kind` on the query.
  NOTIFY_ME: (id: string) => `/products/${id}/notify-me`,
  JOIN_WAITLIST: (id: string) => `/products/${id}/join-waitlist`,
  PRE_ORDERS: '/pre-orders',
  PRE_ORDER_QUOTE: '/pre-orders/quote',
  PRE_ORDER_CANCEL: (orderId: string) => `/pre-orders/${encodeURIComponent(orderId)}/cancel`,
  ON_ORDER: (key: string) => `/pre-orders/on-order/${encodeURIComponent(key)}`,
  ON_ORDER_CANCEL: (key: string) => `/pre-orders/on-order/${encodeURIComponent(key)}/cancel`,
  STOCK_NOTIFICATIONS_MINE: '/stock-notifications/mine',
  STOCK_NOTIFICATION_CANCEL: (id: string) => `/stock-notifications/${id}`,
  ADMIN_STOCK_REQUESTS: '/stock-notifications/admin',
  ADMIN_STOCK_REQUESTERS: '/stock-notifications/admin/requesters',
  
  // Categories
  CATEGORIES: '/categories',
  CATEGORY_DETAIL: (id: string) => `/categories/${id}`,
  CATEGORY_BY_SLUG: (slug: string) => `/categories/slug/${slug}`,
  
  // Vehicles
  VEHICLES: '/vehicles',
  VEHICLE_DETAIL: (id: string) => `/vehicles/${id}`,
  VEHICLE_MAKES: '/vehicles/makes',
  VEHICLE_MODELS: (make: string) => `/vehicles/models/${make}`,
  VEHICLES_ADMIN: '/vehicles/admin/all',
  // Lean, UNCACHED vehicle list for admin pickers. Must not be swapped for the
  // public '/vehicles': that response carries `public, max-age=...`, and since
  // cookies are not part of the browser HTTP cache key an admin's authenticated
  // fetch is served the storefront's stale copy from disk — a vehicle added
  // moments ago simply would not appear in the fitment picker.
  VEHICLES_ADMIN_LIST: '/vehicles/admin/list',
  VEHICLE_CREATE: '/vehicles',
  VEHICLE_UPDATE: (id: string) => `/vehicles/${id}`,
  VEHICLE_DELETE: (id: string) => `/vehicles/${id}`,
  VEHICLE_TOGGLE_STATUS: (id: string) => `/vehicles/${id}/toggle-status`,
  VEHICLE_PRODUCTS: (id: string) => `/vehicles/${id}/products`,
  VEHICLE_MAP_PRODUCTS: (id: string) => `/vehicles/${id}/products/map`,
  VEHICLE_UNMAP_PRODUCT: (vehicleId: string, productId: string) => `/vehicles/${vehicleId}/products/${productId}`,
  
  // Cart
  CART: '/cart',
  CART_ADD: '/cart/add',
  CART_UPDATE: (productId: string) => `/cart/update/${productId}`,
  CART_REMOVE: (productId: string) => `/cart/remove/${productId}`,
  CART_CLEAR: '/cart/clear',
  CART_MERGE: '/cart/merge',
  CART_COUPON: '/cart/coupon',
  CART_VALIDATE: '/cart/validate',
  CART_VALIDATE_CHECKOUT: '/cart/validate-checkout',
  
  // Wishlist
  WISHLIST: '/wishlist',
  WISHLIST_ADD_ITEM: (wishlistId: string) => `/wishlist/${wishlistId}/items`,
  WISHLIST_REMOVE_ITEM: (wishlistId: string, productId: string) => `/wishlist/${wishlistId}/items/${productId}`,
  WISHLIST_CLEAR: (wishlistId: string) => `/wishlist/${wishlistId}/clear`,
  
  // Orders
  ORDERS: '/orders',
  ORDER_DETAIL: (id: string) => `/orders/${id}`,
  ORDER_CANCEL: (id: string) => `/orders/${id}/cancel`,
  ORDER_RETURN: (id: string) => `/orders/${id}/return`,
  ADMIN_ORDERS: '/orders/admin/all',
  ORDER_UPDATE_STATUS: (id: string) => `/orders/${id}/status`,
  ORDER_BULK_STATUS: '/orders/bulk/status',
  ORDER_BULK_DELETE: '/orders/bulk/delete',
  ORDER_ANALYTICS: '/orders/analytics/summary',
  ORDER_STATUS_HISTORY: (id: string) => `/orders/${id}/status-history`,
  // Split shipments — an order can leave in several parcels, each with its own
  // courier, AWB and delivery date. See Back-end/server/utils/orderFulfilment.js.
  ORDER_SHIPMENTS: (id: string) => `/orders/${id}/shipments`,
  ORDER_SHIPMENT_DISPATCH: (id: string, shipmentId: string) =>
    `/orders/${id}/shipments/${shipmentId}/dispatch`,
  ORDER_SHIPMENT_DELIVERED: (id: string, shipmentId: string) =>
    `/orders/${id}/shipments/${shipmentId}/delivered`,
  ORDER_SHIPMENT_LOST: (id: string, shipmentId: string) =>
    `/orders/${id}/shipments/${shipmentId}/lost`,

  // Partial cancellation — individual lines can die before delivery, each with its own
  // refund. See Back-end/server/services/cancellationService.js. Admin-only writes;
  // the GET is readable by the order's owner too.
  ORDER_CANCELLATIONS: (id: string) => `/orders/${id}/cancellations`,
  ORDER_CANCELLATION_REFUND: (id: string, cancellationId: string) =>
    `/orders/${id}/cancellations/${cancellationId}/refund`,
  ORDER_CANCELLATION_REFUND_REVERT: (id: string, cancellationId: string) =>
    `/orders/${id}/cancellations/${cancellationId}/refund/revert`,
  
  // Returns — customer
  RETURN_CREATE: '/returns',
  RETURN_UPLOAD_SIGNATURE: '/returns/upload-signature',
  RETURN_ESTIMATE: '/returns/estimate',
  MY_RETURNS: '/returns/my-returns',
  RETURN_CANCEL: (id: string) => `/returns/${id}/cancel`,
  // Returns — admin
  ADMIN_RETURNS: '/returns/admin/all',
  /** Record a return handled off-platform (walk-in / phone / sales rep). */
  RETURN_OFFLINE_CREATE: '/returns/admin',
  ADMIN_RETURN_DETAIL: (id: string) => `/returns/admin/${id}`,
  RETURN_REVIEW: (id: string) => `/returns/admin/${id}/review`,
  RETURN_COURIER: (id: string) => `/returns/admin/${id}/courier`,
  RETURN_RECEIVED: (id: string) => `/returns/admin/${id}/received`,
  /** Received WITHOUT the courier + inspection steps — for a return settled in person. */
  RETURN_OFFLINE_RECEIVED: (id: string) => `/returns/admin/${id}/offline-received`,
  RETURN_INSPECTION: (id: string) => `/returns/admin/${id}/inspection`,
  RETURN_REFUND_PREVIEW: (id: string) => `/returns/admin/${id}/refund-preview`,
  RETURN_REFUND: (id: string) => `/returns/admin/${id}/refund`,
  // Withdraw an OFFLINE refund record. Refuses for one that went through Razorpay.
  RETURN_REFUND_REVERT: (id: string) => `/returns/admin/${id}/refund/revert`,

  // Refunds
  REFUNDS_LIST: '/orders/refunds',
  REFUND_PROCESS: (orderId: string) => `/orders/${orderId}/refund`,
  // The order page's single Refund button: everything still owed, whole-order or per line.
  REFUND_ALL: (orderId: string) => `/orders/${orderId}/refund-all`,
  // "Transfer to another order": move refund-due money to another unpaid order of the
  // same customer instead of refunding it (admin only; never calls Razorpay).
  ORDER_TRANSFERS: (orderId: string) => `/orders/${orderId}/transfers`,
  ORDER_TRANSFER_OPTIONS: (orderId: string) => `/orders/${orderId}/transfer-options`,
  ORDER_TRANSFER: (orderId: string) => `/orders/${orderId}/transfer`,
  ORDER_TRANSFER_UNDO: (orderId: string, transferId: string) => `/orders/${orderId}/transfers/${transferId}/undo`,
  // "Check Razorpay": record refunds Razorpay holds that this order has no record of
  // (e.g. refunded by hand in the dashboard). Reads Razorpay only — never sends money.
  REFUND_CHECK_RAZORPAY: (orderId: string) => `/orders/${orderId}/refunds/check-razorpay`,
  // Withdraw an OFFLINE refund record that was a mistake. Refuses for a refund that
  // actually went through Razorpay — that money cannot be un-refunded by a field write.
  REFUND_REVERT: (orderId: string) => `/orders/${orderId}/refund/revert`,
  
  // Reviews
  REVIEWS: '/reviews',
  PRODUCT_REVIEWS: (productId: string) => `/products/${productId}/reviews`,
  CREATE_REVIEW: '/reviews',
  
  // Brands
  BRANDS: '/brands',
  BRAND_DETAIL: (id: string) => `/brands/${id}`,
  BRAND_CREATE: '/brands',
  BRAND_UPDATE: (id: string) => `/brands/${id}`,
  BRAND_DELETE: (id: string) => `/brands/${id}`,
  BRAND_PRODUCTS: (id: string) => `/brands/${id}/products`,
  BRAND_MAP_PRODUCTS: (id: string) => `/brands/${id}/products`,
  BRAND_UNMAP_PRODUCT: (brandId: string, productId: string) => `/brands/${brandId}/products/${productId}`,
  BRAND_TOGGLE_STATUS: (id: string) => `/brands/${id}/toggle-status`,
  
  // Checkout pricing (coupon + karma preview)
  CHECKOUT_QUOTE: '/checkout/quote',

  // Coupons
  COUPONS_AVAILABLE: '/coupons/available',
  COUPONS: '/coupons',                                   // admin list + create
  COUPON_DETAIL: (id: string) => `/coupons/${id}`,       // admin get/update/delete

  // Affiliate program. /apply is public; /me* is the affiliate's own portal;
  // /admin/* requires an admin session.
  AFFILIATE_APPLY: '/affiliates/apply',                                 // public sign-up
  AFFILIATE_ME: '/affiliates/me',                                       // own profile + balance
  AFFILIATE_ME_COMMISSIONS: '/affiliates/me/commissions',               // own ledger
  // A SIGNAL, not a money action — sets a flag an admin sees. The payout is still
  // built by an admin and settled by a human bank transfer.
  AFFILIATE_ME_PAYOUT_REQUEST: '/affiliates/me/payout-request',
  AFFILIATES_ADMIN: '/affiliates/admin',                                // admin list
  AFFILIATE_ADMIN_STALE: '/affiliates/admin/stale-pending',             // never-maturing rows
  AFFILIATE_ADMIN_DETAIL: (id: string) => `/affiliates/admin/${id}`,
  AFFILIATE_ADMIN_COMMISSIONS: (id: string) => `/affiliates/admin/${id}/commissions`,
  AFFILIATE_ADMIN_APPROVE: (id: string) => `/affiliates/admin/${id}/approve`,
  AFFILIATE_ADMIN_REJECT: (id: string) => `/affiliates/admin/${id}/reject`,
  AFFILIATE_ADMIN_SUSPEND: (id: string) => `/affiliates/admin/${id}/suspend`,
  AFFILIATE_ADMIN_REINSTATE: (id: string) => `/affiliates/admin/${id}/reinstate`,
  AFFILIATE_ADMIN_TERMS: (id: string) => `/affiliates/admin/${id}/terms`,
  AFFILIATE_ADMIN_PAYOUT_DETAILS: (id: string) => `/affiliates/admin/${id}/payout-details`,
  AFFILIATE_PAYOUTS_ADMIN: '/affiliates/admin/payouts',                 // batch list + build
  AFFILIATE_PAYOUT_QUEUE: '/affiliates/admin/payout-queue',             // who is owed money now
  AFFILIATE_PAYOUT_DETAIL: (id: string) => `/affiliates/admin/payouts/${id}`,
  AFFILIATE_PAYOUT_MARK_PAID: (id: string) => `/affiliates/admin/payouts/${id}/paid`,
  AFFILIATE_PAYOUT_MARK_FAILED: (id: string) => `/affiliates/admin/payouts/${id}/failed`,

  // Promotional campaigns (festival cards, sitewide sales)
  CAMPAIGNS: '/campaigns',                                              // admin list + create
  MAGIC_LINK_REQUEST: '/auth/magic-link/request',                       // emails a set-password link
  CAMPAIGN_ME: (slug: string) => `/campaigns/${slug}/me`,               // public eligibility
  // Identity-free, so unlike CAMPAIGN_ME this one is safe to cache and share.
  CAMPAIGN_PRODUCT_RATES: (slug: string) => `/campaigns/${slug}/product-rates`,
  CAMPAIGN_CHECK_EMAIL: (slug: string) => `/campaigns/${slug}/check-email`,
  // The signed-in customer claiming the offer off the printed card. Reachable only from
  // the campaign's landing page, which is unlinked and noindex — that is what makes an
  // offer public but unadvertised. Returns the same payload as CAMPAIGN_ME.
  CAMPAIGN_ACTIVATE: (slug: string) => `/campaigns/${slug}/activate`,
  CAMPAIGN_ADMIN: (slug: string) => `/campaigns/${slug}/admin`,
  CAMPAIGN_REPORT: (slug: string) => `/campaigns/${slug}/report`,
  // Who actually redeemed — the complete record for BOTH audiences, unlike the member
  // roster, which a public campaign never writes to.
  CAMPAIGN_REDEMPTIONS: (slug: string) => `/campaigns/${slug}/redemptions`,
  CAMPAIGN_DETAIL: (id: string) => `/campaigns/${id}`,                  // admin update
  CAMPAIGN_STATUS: (id: string) => `/campaigns/${id}/status`,           // the kill switch
  CAMPAIGN_MEMBERS: (id: string) => `/campaigns/${id}/members`,
  CAMPAIGN_SIMULATE: (id: string) => `/campaigns/${id}/simulate`,
  // Per-product discount tiers: authored from a search query, then materialized.
  CAMPAIGN_PRODUCT_TIERS: (id: string) => `/campaigns/${id}/product-tiers`,
  CAMPAIGN_PRODUCT_TIER_PREVIEW: (id: string) => `/campaigns/${id}/product-tiers/preview`,
  CAMPAIGN_PRODUCT_TIER_SIMULATE: (id: string) => `/campaigns/${id}/product-tiers/simulate`,
  CAMPAIGN_PRODUCT_TIER_DRIFT: (id: string) => `/campaigns/${id}/product-tiers/drift`,
  CAMPAIGN_PRODUCT_TIER_ITEM: (id: string, tierCode: string) =>
    `/campaigns/${id}/product-tiers/${tierCode}`,

  // Loyalty / Karma points
  LOYALTY_ME: '/loyalty/me',
  LOYALTY_HISTORY: '/loyalty/history',
  LOYALTY_CONFIG: '/loyalty/config',                     // admin get/update
  LOYALTY_ADJUST: (userId: string) => `/loyalty/users/${userId}/adjust`,

  // Promo banners (site-wide occasion strip)
  FESTIVAL_THEME_ACTIVE: '/festival-theme/active',        // public: festive decoration switch
  FESTIVAL_THEME_ADMIN: '/festival-theme/admin',          // admin read/update
  FESTIVAL_OFFER_ACTIVE: '/festival-offer/active',        // public: Diwali price-offer switch (display only)
  PRODUCT_FESTIVAL_OFFER_SETTING: '/products/festival-offer-setting',
  PRODUCT_SHIPPING_CLASS: '/products/shipping-class',                     // PATCH bulk set
  PRODUCT_SHIPPING_CLASS_LIST: '/products/admin/shipping-class',          // GET ?class=…&cursor=
  PRODUCT_SHIPPING_CLASS_BOXES: '/products/admin/shipping-class-boxes',   // GET/PUT standard boxes
  /** PUT /products/:id/festival-offer — product + per-model Diwali choices together. */
  PRODUCT_FESTIVAL_OFFER: (id: string) => `/products/${id}/festival-offer`,
  /** GET|PUT /products/:id/trade-price — Carkart trade price + quantity prices. Admin only. */
  PRODUCT_TRADE_PRICE: (id: string) => `/products/${id}/trade-price`,
  PRODUCT_FESTIVAL_OFFER_EXCEPTIONS: '/products/admin/festival-offer-exceptions',
  DELIVERY_FEES_PUBLIC: '/delivery-fees/public',          // public: fees on? + Black Friday offer (display only)
  DELIVERY_FEES_CARD_WAIVERS: '/delivery-fees/card-waivers',  // public: per-product fees the Black Friday offer waives (cards, display only)
  DELIVERY_ESTIMATES: '/delivery-fees/estimates',  // public: delivery window per product (PDP + cards, display only)
  DELIVERY_FEES_ADMIN: '/delivery-fees/admin',            // admin rate card
  DELIVERY_FEES_REMOTE_PINS: '/delivery-fees/admin/remote-pins',
  DELIVERY_FEES_REMOTE_PINS_REMOVE: '/delivery-fees/admin/remote-pins/remove',
  STAFF_DELIVERY_FEES: '/staff/delivery-fees',             // procurement: rate card, rates only (no switches)
  FESTIVAL_OFFER_ADMIN: '/festival-offer/admin',          // admin read/update
  INSTALLERS_ADMIN: '/installers/admin',                  // staff list/create (Installer Finder)
  INSTALLER_ADMIN_BY_ID: (id: string) => `/installers/admin/${id}`,
  INSTALLER_LOOKUP: '/installers/admin/lookup',            // pasted Google link/address → pin + address
  INSTALLER_AREA: '/installers/area',                      // public map "Enter area" box
  PROMO_BANNER_ACTIVE: '/promo-banners/active',           // public: the live banner
  PROMO_BANNERS_ADMIN: '/promo-banners/admin',            // admin list/create
  PROMO_BANNER_ADMIN_BY_ID: (id: string) => `/promo-banners/admin/${id}`,
  PROMO_BANNER_TOGGLE: (id: string) => `/promo-banners/admin/${id}/toggle`,

  // ── Spin-to-Win (post-purchase reward wheel) ──────────────────────────────
  // Customer: per-order, authenticated. Never edge-cached.
  SPIN_ORDER_STATUS: (orderId: string) => `/spin/orders/${orderId}`,
  SPIN_ORDER_SPIN: (orderId: string) => `/spin/orders/${orderId}`,
  SPIN_ORDER_REVIEW_CLICKED: (orderId: string) => `/spin/orders/${orderId}/review-clicked`,
  // Admin: campaigns
  SPIN_CAMPAIGNS_ADMIN: '/spin/admin/campaigns',
  SPIN_CAMPAIGN_BY_ID: (id: string) => `/spin/admin/campaigns/${id}`,
  SPIN_CAMPAIGN_PUBLISH: (id: string) => `/spin/admin/campaigns/${id}/publish`,
  SPIN_CAMPAIGN_STATUS: (id: string) => `/spin/admin/campaigns/${id}/status`,
  SPIN_CAMPAIGN_CLONE: (id: string) => `/spin/admin/campaigns/${id}/clone`,
  SPIN_CAMPAIGN_ODDS: (id: string) => `/spin/admin/campaigns/${id}/odds`,
  // Admin: prizes
  SPIN_CAMPAIGN_PRIZES: (id: string) => `/spin/admin/campaigns/${id}/prizes`,
  SPIN_PRIZE_BY_ID: (prizeId: string) => `/spin/admin/prizes/${prizeId}`,
  // Admin: the fulfilment queue
  SPIN_WINNERS: '/spin/admin/winners',
  SPIN_WINNER_FULFIL: (id: string) => `/spin/admin/winners/${id}/fulfil`,

  // Contact
  CONTACT: '/contact',

  // Media & News
  MEDIA_ARTICLES: '/media/articles',
  MEDIA_ARTICLE_BY_SLUG: (slug: string) => `/media/articles/${slug}`,
  MEDIA_ARTICLE_CATEGORIES: '/media/articles-categories',
  MEDIA_GALLERY: '/media/gallery',
  MEDIA_VIDEOS: '/media/videos',
  MEDIA_PRESS: '/media/press',
  // Admin
  ADMIN_MEDIA_ARTICLES: '/media/admin/articles',
  ADMIN_MEDIA_ARTICLE: (id: string) => `/media/admin/articles/${id}`,
  ADMIN_MEDIA_ITEMS: '/media/admin/media-items',
  ADMIN_MEDIA_ITEM: (id: string) => `/media/admin/media-items/${id}`,
  ADMIN_MEDIA_PRESS: '/media/admin/press',
  ADMIN_MEDIA_PRESS_ITEM: (id: string) => `/media/admin/press/${id}`,
  ADMIN_MEDIA_COMMENTS: '/media/admin/comments',
  ADMIN_MEDIA_COMMENT_APPROVE: (id: string) => `/media/admin/comments/${id}/approve`,
  ADMIN_MEDIA_COMMENT: (id: string) => `/media/admin/comments/${id}`,
  MEDIA_STATS: '/media/stats',
  MEDIA_TRENDING: '/media/trending',

  // Consultation
  CONSULTATION_SUBMIT: '/consultation',
  ADMIN_CONSULTATIONS: '/consultation/admin',
  ADMIN_CONSULTATION: (id: string) => `/consultation/admin/${id}`,
  ADMIN_CONSULTATION_STATUS: (id: string) => `/consultation/admin/${id}/status`,

  // Careers — public open roles (read) + admin CRUD
  CAREERS_POSTINGS: '/careers/postings',
  CAREERS_POSTING: (slug: string) => `/careers/postings/${slug}`,
  ADMIN_CAREERS_POSTINGS: '/careers/admin/postings',
  ADMIN_CAREERS_POSTING: (id: string) => `/careers/admin/postings/${id}`,
  // Careers — managed section categories (admin CRUD)
  ADMIN_CAREERS_CATEGORIES: '/careers/admin/categories',
  ADMIN_CAREERS_CATEGORIES_REORDER: '/careers/admin/categories/reorder',
  ADMIN_CAREERS_CATEGORY: (id: string) => `/careers/admin/categories/${id}`,
  // Careers — public application submission + admin review inbox
  CAREERS_UPLOAD_SIGNATURE: '/careers/applications/upload-signature',
  CAREERS_APPLICATIONS: '/careers/applications',
  ADMIN_CAREERS_APPLICATIONS: '/careers/admin/applications',
  ADMIN_CAREERS_APPLICATION: (id: string) => `/careers/admin/applications/${id}`,
  ADMIN_CAREERS_APPLICATION_REPLY: (id: string) => `/careers/admin/applications/${id}/reply`,
};

// Order Status
// FULFILLMENT status only (the "where is the parcel?" axis). Payment lives in
// PAYMENT_STATUS_* below. `awaiting_payment` is the pre-payment state (shown as
// "—" in the orders list). Mirrors backend Order.status (Phase 2 two-axis split).
export const ORDER_STATUS = {
  AWAITING_PAYMENT: 'awaiting_payment',
  PROCESSING: 'processing',
  SHIPPED: 'shipped',
  DELIVERED: 'delivered',
  RETURNED: 'returned',
  CANCELLED: 'cancelled',
} as const;

export const ORDER_STATUS_LABELS: Record<string, string> = {
  [ORDER_STATUS.AWAITING_PAYMENT]: 'Awaiting payment',
  [ORDER_STATUS.PROCESSING]: 'Processing',
  [ORDER_STATUS.SHIPPED]: 'Shipped',
  [ORDER_STATUS.DELIVERED]: 'Delivered',
  [ORDER_STATUS.RETURNED]: 'Returned',
  [ORDER_STATUS.CANCELLED]: 'Cancelled',
};

// Statuses whose change emails the customer (mirrors backend
// CUSTOMER_NOTIFIED_STATUSES in orderStatusService.js). `processing` is excluded —
// the invoice email covers the payment moment.
export const CUSTOMER_NOTIFIED_STATUSES = ['shipped', 'delivered', 'cancelled', 'returned'];

export const ORDER_STATUS_COLORS: Record<string, string> = {
  [ORDER_STATUS.AWAITING_PAYMENT]: 'bg-gray-100 text-gray-600',
  [ORDER_STATUS.PROCESSING]: 'bg-blue-100 text-blue-800',
  [ORDER_STATUS.SHIPPED]: 'bg-purple-100 text-purple-800',
  [ORDER_STATUS.DELIVERED]: 'bg-green-100 text-green-800',
  [ORDER_STATUS.RETURNED]: 'bg-orange-100 text-orange-800',
  [ORDER_STATUS.CANCELLED]: 'bg-red-100 text-red-800',
};

// Payment axis (Order.paymentStatus) — the "did we get paid?" dimension, kept
// separate from the fulfillment status above. Drives the admin "Payment" column.
export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  pending: 'Awaiting',
  paid: 'Paid',
  failed: 'Failed',
  cancelled: 'Cancelled', // customer cancelled the payment popup
  refunded: 'Refunded',
  expired: 'Abandoned', // never returned to pay ("left at checkout") — settled by the sweep
};

export const PAYMENT_STATUS_COLORS: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-800',
  paid: 'bg-green-100 text-green-800',
  failed: 'bg-red-100 text-red-800',
  cancelled: 'bg-rose-100 text-rose-800',
  refunded: 'bg-orange-100 text-orange-800',
  expired: 'bg-gray-200 text-gray-600',
};

// Payment states the "Unpaid / abandoned" filter shows. Failed / cancelled / expired are
// left out of the default admin Orders view (they live in the CRM Leads section), and so
// are orders still waiting for payment or approval (owner, 2026-12-12: those wait in the
// Approvals tab) — `pending` here keeps a customer who left at payment findable.
// Mirrors ORDERS_DEFAULT_* in the backend orderController.
export const UNPAID_PAYMENT_STATUSES = ['pending', 'failed', 'cancelled', 'expired'] as const;

// User Roles
export const USER_ROLES = {
  CUSTOMER: 'customer',
  ADMIN: 'admin',
} as const;

// Pagination
export const DEFAULT_PAGE_SIZE = 20;
export const PRODUCTS_PER_PAGE = 20;

// Sort Options
export const SORT_OPTIONS = [
  { value: 'createdAt_desc', label: 'Newest First' },
  { value: 'createdAt_asc', label: 'Oldest First' },
  { value: 'price_asc', label: 'Price: Low to High' },
  { value: 'price_desc', label: 'Price: High to Low' },
  { value: 'name_asc', label: 'Name: A to Z' },
  { value: 'name_desc', label: 'Name: Z to A' },
  { value: 'rating_desc', label: 'Highest Rated' },
];

// Payment Methods
export const PAYMENT_METHODS = {
  RAZORPAY: 'razorpay',
} as const;

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  // Shown on the order page for the RECORDED method. Razorpay covers every instrument the
  // window offers, EMI included — the old "(Card/UPI/Wallet)" read as if EMI were missing.
  [PAYMENT_METHODS.RAZORPAY]: 'Razorpay (Card/UPI/Netbanking/Wallet/EMI)',
};

// Navigation Links - Bottom Row (Main Navigation)
// The header category nav is now data-driven — see `lib/navCategories.ts`
// (resolveNavCategories / getNavCategories). The previous hardcoded NAV_LINKS
// list used stale slugs (bodykit/audio/lights) that drifted from the real
// category data and required backend slug-translation hacks; it was removed.

// Legal / policy links — the SINGLE source for every route+label pair pointing at
// a policy document.
//
// This exists because the same documents were being called different things in
// different places. `/terms` was labelled "Conditions of Use" on the auth pages
// and "Terms of Service" in the (now deleted) legacy footer, while a FOURTH page
// at `/conditions` rendered a separate, shorter document that contradicted
// `/terms` on whether prices include tax. Two live pages disagreeing on tax
// treatment is the kind of thing that gets quoted back at you in a consumer
// complaint, so `/conditions` was removed (301 → `/terms`, see next.config.ts)
// and every label now resolves through here.
//
// The storefront footer, the login page and the register page all read this.
// Adding a policy page means adding it here, never inlining a label.
/** Registered legal entity, shown on the Terms page (and in JSON-LD `legalName`).
 *  Everything a shopper reads as the brand uses BRAND_NAME instead. */
export const COMPANY_LEGAL_NAME = 'Roavion Automotive Private Limited';

/** The customer-facing brand: footer and login/register copyright lines. */
export const BRAND_NAME = 'Autobacs India';

/** Footer line naming the company behind the brand (owner's request). */
export const BRAND_OWNERSHIP_LINE = `${BRAND_NAME} is a brand of ${COMPANY_LEGAL_NAME}.`;

/** Official social profiles — the footer and the Organization JSON-LD `sameAs`
 *  both read this, so the visible links and what Google is told cannot drift. */
export const SOCIAL_LINKS = {
  instagram: 'https://www.instagram.com/autobacsindia/',
  youtube: 'https://www.youtube.com/channel/UCsaXH8a2Ci1P85hOZWGDQcw',
  facebook: 'https://www.facebook.com/autobacsindia/',
  linkedin: 'https://www.linkedin.com/company/autobacs-india/',
} as const;

export const LEGAL_LINKS = {
  terms:    { href: '/terms',    label: 'Terms and Conditions' },
  privacy:  { href: '/privacy',  label: 'Privacy Policy' },
  shipping: { href: '/shipping', label: 'Shipping & Delivery' },
  // Not in LEGAL_LINK_LIST — the footer already reaches /returns from its
  // Support column. Present here so /terms §9 cites it by its canonical name.
  returns:  { href: '/returns',  label: 'Returns & Refunds' },
  warranty: { href: '/warranty', label: 'Warranty' },
} as const;

/** Ordered list backing the storefront footer's "Legal" column. */
export const LEGAL_LINK_LIST = [
  LEGAL_LINKS.terms,
  LEGAL_LINKS.privacy,
  LEGAL_LINKS.shipping,
  LEGAL_LINKS.warranty,
] as const;

// Breakpoints (matching Tailwind)
export const BREAKPOINTS = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  '2xl': 1536,
};

// Authentication Error Messages
export const AUTH_ERROR_MESSAGES = {
  RATE_LIMIT_EXCEEDED: (minutes: number) => `Too many attempts. Please try again in ${minutes} minute${minutes !== 1 ? 's' : ''}.`,
  INVALID_CREDENTIALS: 'Invalid email or password',
  ACCOUNT_EXISTS: 'An account with this email already exists',
  GENERIC_AUTH_ERROR: 'Authentication failed. Please try again.',
};

// Cancellation reasons. Mirrors Back-end/server/config/cancellationReasons.js, which
// is also the list the server ACCEPTS — keep both in sync. Every `value` is unique:
// the customer pop-up renders this as a radio group, and options that share a value
// light up together (three used to share `customer_request`, so picking "Changed my
// mind" showed "Other" as selected and the real reason was never recorded).
export const CANCELLATION_REASONS = [
  { value: 'changed_mind', label: 'Changed my mind' },
  { value: 'better_price', label: 'Found a better price elsewhere' },
  { value: 'ordered_by_mistake', label: 'Ordered by mistake' },
  { value: 'payment_issue', label: 'Payment issues' },
  { value: 'other', label: 'Other' },
] as const;

// What staff pick when cancelling (per-line panel on the order page, bulk bar).
export const ADMIN_CANCELLATION_REASONS = [
  { value: 'out_of_stock', label: 'Out of stock' },
  { value: 'customer_request', label: 'Customer asked for it' },
  { value: 'duplicate_order', label: 'Duplicate order' },
  { value: 'fraud_suspected', label: 'Fraud suspected' },
  { value: 'payment_issue', label: 'Payment issue' },
  { value: 'quality_issue', label: 'Quality issue' },
  { value: 'other', label: 'Other' },
] as const;

const CANCELLATION_REASON_LABELS: Record<string, string> = Object.fromEntries(
  [{ value: 'payment_failed', label: 'Payment issues' }, ...ADMIN_CANCELLATION_REASONS, ...CANCELLATION_REASONS]
    .map((r) => [r.value, r.label]),
);

/** Readable label for a stored cancellation (or other status-change) reason code. */
export const cancellationReasonLabel = (reason?: string | null): string => {
  if (!reason) return '';
  const known = CANCELLATION_REASON_LABELS[reason];
  if (known) return known;
  // Other status codes (`payment_verified`, `admin_update`…) or older free text.
  const words = reason.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

// What a customer can pick on the website: every reason except the staff-only ones,
// each with the fault it claims (which sets the window and what comes back). Mirrors
// config/returnPolicy.js CUSTOMER_REASONS — keep both in sync.
export const RETURN_REASONS = [
  { value: 'wrong_item', label: 'Wrong item shipped', fault: 'ours', description: 'The item received differs from what was ordered' },
  { value: 'transit_damage', label: 'Damaged in transit', fault: 'ours', description: 'It arrived damaged (a video of the parcel and the damage is needed)' },
  { value: 'manufacturing_defect', label: 'Manufacturing defect', fault: 'ours', description: 'A genuine defect in the product as supplied' },
  { value: 'missing_part', label: 'Missing part', fault: 'ours', description: 'Something that should be in the box is not' },
  { value: 'wrong_fitment_info', label: 'Website said it fits, but it does not', fault: 'ours', description: 'Our fitment information for your car was wrong' },
  { value: 'ordered_wrong', label: 'I ordered the wrong model or size', fault: 'customer', description: 'Unused and in its box — the pickup cost is deducted' },
  { value: 'changed_mind', label: 'I changed my mind', fault: 'customer', description: 'Unused and in its box — the pickup cost is deducted' },
] as const;

// Every reason a return line can carry, and the fault it claims — what staff (admin,
// the team panel) choose from. Mirrors config/returnPolicy.js REASON_FAULT and
// RETURN_REASON_LABELS; keep both in sync. `staffOnly` reasons are never offered to a
// customer (they cannot self-certify our installer's damage).
export const RETURN_REASON_OPTIONS = [
  { value: 'wrong_item', label: 'Wrong item shipped', fault: 'ours', staffOnly: false },
  { value: 'transit_damage', label: 'Damaged in transit', fault: 'ours', staffOnly: false },
  { value: 'manufacturing_defect', label: 'Manufacturing defect', fault: 'ours', staffOnly: false },
  { value: 'missing_part', label: 'Missing part', fault: 'ours', staffOnly: false },
  { value: 'wrong_fitment_info', label: 'Website said it fits, but it does not', fault: 'ours', staffOnly: false },
  { value: 'installer_damage', label: 'Damaged by our installer', fault: 'ours', staffOnly: true },
  { value: 'ordered_wrong', label: 'Ordered the wrong model or size', fault: 'customer', staffOnly: false },
  { value: 'changed_mind', label: 'Changed their mind', fault: 'customer', staffOnly: false },
] as const;

export const RETURN_FAULT_LABELS: Record<'ours' | 'customer', string> = {
  ours: 'Our fault',
  customer: "Customer's reason",
};

/** Human label for a return reason code (falls back to the code, spaced). */
export const returnReasonLabel = (reason: string): string =>
  RETURN_REASON_OPTIONS.find((r) => r.value === reason)?.label ?? reason.replace(/_/g, ' ');

// Return windows (days from delivery). Mirrors backend RETURN_WINDOW_DAYS_BY_FAULT:
// 7 days when the fault is ours, 4 for the customer's own reason.
export const RETURN_WINDOW_DAYS = 4;
export const RETURN_WINDOW_DAYS_OURS = 7;

/*
  The unboxing video — required on EVERY return and replacement, whatever the reason
  (owner, 2026-11-02). Mirrors backend config/returnPolicy.js VIDEO_MAX_MB and
  VIDEO_LINK_HOSTS; the server re-checks both, these only shape the form.
  The rule must be visible BEFORE purchase (policy, product and checkout pages), so
  every surface renders UNBOXING_VIDEO_RULE / UNBOXING_VIDEO_NOTE rather than its own copy.
*/
export const RETURN_VIDEO_MAX_MB = 100;
export const RETURN_VIDEO_LINK_HOSTS: readonly string[] = [
  'drive.google.com', 'photos.google.com', 'photos.app.goo.gl',
  'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be',
];

/** Would the server take this as a video link? A form guard only — the API decides. */
export const isAllowedVideoLink = (link: string): boolean => {
  try {
    const url = new URL(link.trim());
    return url.protocol === 'https:' && !url.username && !url.password
      && RETURN_VIDEO_LINK_HOSTS.includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
};

/** The full rule, in the words the owner approved. */
export const UNBOXING_VIDEO_RULE =
  'Please record one continuous, unedited video while opening your package. Start with the sealed package ' +
  'and the shipping label in view, then open it and show every item inside. We need this video for every ' +
  'return or replacement, including damaged, missing or wrong items. Without it, we cannot accept the request.';

/** One line for tight spots (product page, checkout). */
export const UNBOXING_VIDEO_NOTE = 'Returns and replacements need an unboxing video.';

export const RETURN_POLICY_POINTS = [
  `Our fault (wrong, damaged, defective, missing part): raise it within ${RETURN_WINDOW_DAYS_OURS} days of delivery and get everything back`,
  `Your own reason: raise it within ${RETURN_WINDOW_DAYS} days, unused and in its box; the pickup cost is deducted`,
  'Record an unboxing video when you open the parcel — every return and replacement needs it, plus at least one photo',
  'Refund goes to your original payment method after the item passes inspection',
  'Electrical/electronic items once installed, custom-made and non-returnable imported items cannot come back for your own reason',
];

/**
 * Canonical customer-facing answer to "what is your return policy?".
 *
 * Every public surface that states the policy in prose — the /faq page, the
 * /contact and /help FAQ strips, and the FAQPage JSON-LD on /faq —
 * MUST render this string rather than hand-writing its own version. Those five
 * surfaces had drifted to three different windows (30 / 7 / 4 days) and to an
 * any-reason "unused items" promise the backend never honoured, which is both a
 * consumer-protection exposure and a top support-ticket driver. Deriving the
 * copy from the window constants is what stops it re-drifting.
 *
 * The wording tracks Back-end/server/config/returnPolicy.js: who pays depends on
 * whose fault it is (7 days and a full refund when it is ours; 4 days, unused and
 * boxed, minus the real pickup cost for the customer's own reason), refund to the
 * original payment method, no store credit. There is deliberately no exchange path
 * — a different product is a new order.
 */
export const RETURN_POLICY_SUMMARY =
  `If the fault is ours — a wrong item, damage in transit, a manufacturing defect, a missing part, ` +
  `or a product our website said would fit but does not — you can return it within ${RETURN_WINDOW_DAYS_OURS} days ` +
  'of delivery and we refund everything, including its share of delivery and any installation charge. ' +
  `For your own reason (ordered the wrong one, changed your mind) you can return it within ${RETURN_WINDOW_DAYS} days ` +
  'if it is unused, not installed and in its original box; you get the item price back minus the real pickup cost. ' +
  'Every return or replacement needs an unboxing video: one continuous, unedited video of opening the parcel, ' +
  'starting with the sealed package and shipping label in view. Add at least one photo too. ' +
  'Refunds go to your original payment method after inspection; we do not offer store credit. ' +
  'Installed electrical/electronic, custom-made and non-returnable imported items cannot be returned for your own reason.';

/** Shared question wording, so the FAQ strips and the JSON-LD stay identical. */
export const RETURN_POLICY_QUESTION = 'What is your return policy?';

// Image Upload Constants
export const IMAGE_UPLOAD = {
  MAX_FILES: 5,
  MAX_FILE_SIZE: 5 * 1024 * 1024, // 5MB in bytes
  ACCEPTED_FORMATS: ['image/jpeg', 'image/png', 'image/webp'],
  ACCEPTED_EXTENSIONS: ['.jpg', '.jpeg', '.png', '.webp'],
} as const;
/**
 * The campaign the storefront currently surfaces — the landing page at /festive, the
 * site-wide banner, and the cart savings meter all read this one slug.
 *
 * Changing occasions is a one-line edit here; the campaign itself (tiers, dates, who
 * qualifies, on/off) is configured in the admin screen, not in code. When no campaign
 * with this slug is live the eligibility endpoint 404s and every surface hides itself,
 * which is the correct steady state for most of the year.
 */
export const ACTIVE_CAMPAIGN_SLUG = 'festive-2026';

/**
 * Is "continue with Facebook" offered on /login and /register?
 * Off: the live server has no Facebook app (FACEBOOK_CLIENT_ID / _SECRET /
 * _REDIRECT_URI), so the button only ever led to an error (audit 2026-12-21).
 * Turn on after those are set and one sign-in has been tried.
 */
export const FACEBOOK_LOGIN_ENABLED: boolean = false;
