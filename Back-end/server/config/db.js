import mongoose from "mongoose";
import { exec } from 'child_process';
import { promisify } from 'util';
import { IN_FLIGHT_RETURN_STATUSES } from './returnPolicy.js';

const execPromise = promisify(exec);

// Per-query-type timeout budgets. Apply these at the call site with
// .maxTimeMS(QUERY_TIMEOUTS.listing) or .option({ maxTimeMS: QUERY_TIMEOUTS.aggregation }).
// A global mongoose.set('maxTimeMS') is intentionally NOT used — it kills analytics
// aggregations and import jobs that legitimately need more than 5 s.
export const QUERY_TIMEOUTS = {
  listing:     parseInt(process.env.MONGO_TIMEOUT_LISTING_MS)     || 3000,
  aggregation: parseInt(process.env.MONGO_TIMEOUT_AGGREGATION_MS) || 15000,
  import:      parseInt(process.env.MONGO_TIMEOUT_IMPORT_MS)      || 30000,
};

/**
 * Wire compression between the app and Atlas.
 *
 * Atlas bills Data Transfer per byte leaving the cluster, and Railway is outside
 * AWS, so every reply is internet egress. Measured on prod (2026-12-13): the same
 * read of 2,180 documents was 5,127 KB on the wire uncompressed and 558 KB with
 * zlib (-89%), and finished faster. Atlas supports zlib/snappy/zstd; the driver
 * has zlib built in, while snappy and zstd need optional native modules. Listing
 * one that is not installed does NOT fall back — it clears the connection pool on
 * the first command — so only zlib is allowed here.
 *
 * MONGO_COMPRESSORS: unset → zlib; "none"/"off" → no compression (escape hatch).
 */
const SUPPORTED_COMPRESSORS = new Set(['zlib']);
export function wireCompressors(raw = process.env.MONGO_COMPRESSORS) {
  const value = String(raw ?? 'zlib').trim().toLowerCase();
  if (!value || value === 'none' || value === 'off') return [];
  const wanted = value.split(',').map((c) => c.trim()).filter(Boolean);
  const unsupported = wanted.filter((c) => !SUPPORTED_COMPRESSORS.has(c));
  if (unsupported.length) console.warn(`[MongoDB] MONGO_COMPRESSORS: ignoring ${unsupported.join(', ')} (only zlib is installed)`);
  return wanted.filter((c) => SUPPORTED_COMPRESSORS.has(c));
}
const compressors = wireCompressors();

// Mongoose connection options with enhanced SSL/TLS support
const mongooseOptions = {
  ...(compressors.length ? { compressors } : {}),
  serverSelectionTimeoutMS: 5000,  // 5s — fail fast if Atlas nodes are unreachable; connectWithRetry handles startup retries
  socketTimeoutMS: 45000,
  connectTimeoutMS: 30000,
  // Do NOT force family:4 — Atlas SRV needs flexible DNS resolution
  
  // Do NOT set tls:false — mongodb+srv handles TLS automatically
  // Only override if explicitly set in env
  ...(process.env.MONGO_TLS === 'true' ? { tls: true } : {}),
  ...(process.env.MONGO_TLS_ALLOW_INVALID_CERTIFICATES === 'true' ? { tlsAllowInvalidCertificates: true } : {}),
  ...(process.env.MONGO_TLS_ALLOW_INVALID_HOSTNAMES === 'true' ? { tlsAllowInvalidHostnames: true } : {}),
  ...(process.env.MONGO_TLS_CA_FILE ? { tlsCAFile: process.env.MONGO_TLS_CA_FILE } : {}),
  ...(process.env.MONGO_TLS_CERTIFICATE_KEY_FILE ? { tlsCertificateKeyFile: process.env.MONGO_TLS_CERTIFICATE_KEY_FILE } : {}),
  
  retryWrites: true,
  // Pool size is a THROUGHPUT CEILING, not just a resource cap: an in-flight
  // request holds a connection for the whole query round-trip, so the pool caps
  // us at (maxPoolSize / round-trip time) queries per second and everything past
  // that queues — with CPU sitting near idle, which makes it look like the app is
  // fine while requests time out. The app runs in Singapore and Atlas is in
  // Mumbai (~55 ms RTT), so 10 connections meant ~180 queries/s ≈ 35 req/s at ~5
  // queries per render. 50 is comfortably within Atlas M10's connection budget
  // (~1500) even across several replicas.
  maxPoolSize: parseInt(process.env.MONGO_MAX_POOL_SIZE) || 50,
  minPoolSize: parseInt(process.env.MONGO_MIN_POOL_SIZE) || 5,
  heartbeatFrequencyMS: 10000,
  // autoIndex builds every schema index at connect. In prod that risks a FOREGROUND
  // index build (latency/lock spike) the first time a NEW index is deployed on a large
  // collection. Default OFF in prod — existing indexes are already built and critical
  // ones are re-ensured by the explicit createIndex safety-net below. NEW prod indexes
  // must be built via a background migration, not autoIndex. Override with
  // MONGO_AUTOINDEX=true if you knowingly want connect-time syncing. (DB-2)
  autoIndex:
    process.env.MONGO_AUTOINDEX != null
      ? process.env.MONGO_AUTOINDEX === 'true'
      : process.env.NODE_ENV !== 'production',
};

// Enhanced connection retry logic with SSL error handling
// SECURITY: No TLS fallback in production - connection fails if TLS cannot be established
const connectWithRetry = async (retries = 4, interval = 2000) => {
  for (let i = 0; i < retries; i++) {
    try {
      await mongoose.connect(process.env.MONGO_URI, mongooseOptions);
      console.log("✓ MongoDB connected successfully");
      return mongoose.connection;
    } catch (err) {
      console.error(`✗ MongoDB connection attempt ${i + 1} failed:`, err.message);
      
      // Enhanced error categorization and handling
      const errorCategory = categorizeSSLError(err);
      
      // Log detailed diagnostic information
      logConnectionDiagnostics(err, mongooseOptions, i + 1);
      
      // Specific error handling for common issues
      if (err.message.includes('ECONNREFUSED')) {
        console.error('Connection Refused:');
        console.error('- Make sure MongoDB is running on the specified IP and port.');
        console.error('- Check firewall settings to ensure port 27017 is accessible.');
        console.error('- Verify the IP address and port are correct.');
      } else if (err.message.includes('authentication') || err.message.includes('Auth')) {
        console.error('Authentication Issue Detected:');
        console.error('- Verify MongoDB URI credentials are correct');
        console.error('- Check if the user exists and has proper permissions');
      } else if (errorCategory === 'INTERNAL_SSL_ERROR') {
        console.error('SSL/TLS Internal Error Detected:');
        console.error('- This may indicate server-side SSL configuration issues');
        console.error('- Check MongoDB server SSL certificate validity');
        console.error('- Verify network connectivity during SSL handshake');
        console.error('[SECURITY] TLS connection failed - will NOT fallback to unencrypted connection');
      } else if (errorCategory === 'CERTIFICATE_VALIDATION') {
        console.error('Certificate Validation Error:');
        console.error('- SSL certificate may be expired or invalid');
        console.error('- Contact MongoDB Atlas support or check certificate configuration');
        console.error('[SECURITY] TLS certificate validation failed - connection rejected');
      } else if (errorCategory === 'HOSTNAME_MISMATCH') {
        console.error('Hostname Mismatch Error:');
        console.error('- SSL certificate hostname does not match server hostname');
        console.error('- This may indicate a DNS or certificate configuration issue');
        console.error('[SECURITY] TLS hostname validation failed - connection rejected');
      }
      
      if (i === retries - 1) {
        console.error("✗ MongoDB connection failed after max retries");
        
        // In production, NEVER start without database connection
        if (process.env.NODE_ENV === 'production') {
          console.error('[FATAL] Production environment requires MongoDB connection. Exiting.');
          process.exit(1);
        }
        
        console.warn("⚠ Warning: Starting server without database connection in development mode. Some features may not work properly.");
        return null; // Return null only in development
      }
      // Exponential backoff
      const delay = interval * Math.pow(2, i);
      console.log(`Retrying in ${delay / 1000} seconds...`);
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
};

/**
 * Where the in-flight ensureCriticalIndexes() pass is parked on the connection.
 *
 * The pass is fire-and-forget in the server (it must never block or crash startup), but
 * it is ~150 serial createIndex/dropIndex calls. The test harness (tests/setup.js) awaits
 * it so a suite's first transaction does not collide with it ("Unable to write to
 * collection … due to catalog changes") — the setup reads this key off the connection
 * rather than importing this module, so suites that never load the app don't pay for it.
 * Symbol.for, so both sides resolve the same key without sharing an import.
 */
export const CRITICAL_INDEXES_READY = Symbol.for('autobacs.criticalIndexesReady');

// Enhanced connection event listeners with SSL error handling
mongoose.connection.on('connected', () => {
  console.log('✓ Mongoose connected to MongoDB');
  // Log successful connection details for monitoring
  logSuccessfulConnection(mongooseOptions);
  // Verify critical indexes exist (idempotent — createIndex is a no-op if already present).
  // ensureCriticalIndexes never rejects (it returns { ok: false } on error).
  mongoose.connection[CRITICAL_INDEXES_READY] = ensureCriticalIndexes();
});

mongoose.connection.on('disconnected', () => {
  console.log('⚠ Mongoose disconnected from MongoDB');
});

mongoose.connection.on('error', (err) => {
  console.error('✗ Mongoose connection error:', err);
  
  // Enhanced error handling with categorization
  const errorCategory = categorizeSSLError(err);
  
  // Specific handling for common errors
  if (err.name === 'MongoNetworkError' && err.message.includes('ECONNREFUSED')) {
    console.error('Connection Refused: Make sure MongoDB is running on the specified IP and port.');
    console.error('Check firewall settings to ensure port 27017 is accessible.');
  } else if (err.message.includes('authentication') || err.message.includes('Auth')) {
    console.error('Authentication Issue: Verify MongoDB URI credentials are correct.');
  } else if (errorCategory === 'INTERNAL_SSL_ERROR') {
    console.error('SSL/TLS Internal Error: Check server SSL configuration and certificates.');
  } else if (errorCategory === 'CERTIFICATE_VALIDATION') {
    console.error('Certificate Validation Error: SSL certificate may be expired or invalid.');
  } else if (errorCategory === 'HOSTNAME_MISMATCH') {
    console.error('Hostname Mismatch Error: SSL certificate hostname does not match server.');
  }
});

// Pre-flight IP check is not needed for direct IP connections
async function preFlightIPCheck() {
  // For direct IP connections, we don't need to check Atlas IP whitelisting
  console.log('Direct IP connection - skipping Atlas IP whitelist check');
  return true;
}

// Helper function to categorize SSL errors
const categorizeSSLError = (error) => {
  if (!error || !error.message) return 'UNKNOWN_ERROR';
  
  // Certificate validation errors
  if (error.message.includes('CERTIFICATE_VERIFY_FAILED') || 
      error.message.includes('certificate verify failed') ||
      error.message.includes('self signed certificate') ||
      error.message.includes('unable to get local issuer certificate')) {
    return 'CERTIFICATE_VALIDATION';
  } 
  // Internal SSL errors (the specific error from the issue)
  else if (error.message.includes('TLSV1_ALERT_INTERNAL_ERROR') ||
           error.message.includes('SSL routines:OPENSSL_internal')) {
    return 'INTERNAL_SSL_ERROR';
  }
  // Hostname mismatch errors
  else if (error.message.includes('hostname/IP doesn\'t match certificate') ||
           error.message.includes('IP address mismatch') ||
           error.message.includes('hostname mismatch')) {
    return 'HOSTNAME_MISMATCH';
  }
  // Protocol mismatch errors
  else if (error.message.includes('unknown protocol') ||
           error.message.includes('unsupported protocol') ||
           error.message.includes('wrong version number')) {
    return 'PROTOCOL_MISMATCH';
  }
  // Connection reset during SSL handshake
  else if (error.message.includes('socket hang up') ||
           error.message.includes('Connection reset') ||
           error.message.includes('ECONNRESET')) {
    return 'CONNECTION_RESET';
  }
  
  return 'UNKNOWN_SSL_ERROR';
};

// Helper function to log connection diagnostics
const logConnectionDiagnostics = (error, options, attemptNumber) => {
  console.log(`\n=== SSL Connection Diagnostics (Attempt ${attemptNumber}) ===`);
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log(`Error Category: ${categorizeSSLError(error)}`);
  console.log(`Error Message: ${error.message}`);
  console.log(`TLS Enabled: ${options.tls}`);
  console.log(`Allow Invalid Certificates: ${options.tlsAllowInvalidCertificates}`);
  console.log(`Allow Invalid Hostnames: ${options.tlsAllowInvalidHostnames}`);
  
  // Log stack trace for debugging
  if (error.stack) {
    console.log(`Stack Trace: ${error.stack.substring(0, 500)}${error.stack.length > 500 ? '...' : ''}`);
  }
  console.log('=====================================\n');
};

// Helper function to log successful connections
const logSuccessfulConnection = (options) => {
  console.log('\n=== Successful MongoDB Connection ===');
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log(`TLS Enabled: ${options.tls}`);
  console.log(`Allow Invalid Certificates: ${options.tlsAllowInvalidCertificates}`);
  console.log(`Allow Invalid Hostnames: ${options.tlsAllowInvalidHostnames}`);
  console.log('=====================================\n');
};

// Graceful shutdown handling
process.on('SIGINT', async () => {
  await mongoose.connection.close();
  console.log('✓ Mongoose connection closed through app termination');
  process.exit(0);
});

/**
 * Verify that critical MongoDB indexes exist and create them if missing.
 * Uses native driver createIndex() which is idempotent — safe to run on every startup.
 * Mongoose autoIndex covers schema-declared indexes, but this provides an explicit
 * safety net for production environments where autoIndex may be bypassed.
 */
export async function ensureCriticalIndexes() {
  try {
    const db = mongoose.connection.db;

    // Sign in with Apple lookup (models/User.js). Partial on a string: only Apple-linked accounts.
    await db.collection('users').createIndex(
      { appleSub: 1 },
      { name: 'apple_sub_unique', unique: true, partialFilterExpression: { appleSub: { $type: 'string' } }, background: true }
    );

    // MONEY-CRITICAL: a Carkart "send order" retried by the app is ONE quotation
    // (models/SalesQuotation.js partner.clientKey).
    await db.collection('salesquotations').createIndex(
      { 'partner.account': 1, 'partner.clientKey': 1 },
      { name: 'quotation_partner_key', unique: true, partialFilterExpression: { 'partner.account': { $type: 'objectId' } }, background: true }
    );

    // Product slug — prevents duplicate-content SEO disasters
    await db.collection('products').createIndex(
      { slug: 1 },
      { unique: true, background: true }
    );
    console.log('✓ Product slug unique index confirmed');

    // WarehouseInventory (warehouse, product) unique — the hot path for order fulfillment
    // selectWarehouseForOrder does a findOneAndUpdate on this pair per item per warehouse
    await db.collection('warehouseinventories').createIndex(
      { warehouse: 1, product: 1 },
      { unique: true, background: true }
    );
    // Supporting index for per-warehouse listing queries
    await db.collection('warehouseinventories').createIndex(
      { warehouse: 1, isActive: 1 },
      { background: true }
    );
    console.log('✓ WarehouseInventory indexes confirmed');

    // Warehouse operational query index — used by selectWarehouseForOrder
    await db.collection('warehouses').createIndex(
      { operationalStatus: 1, isActive: 1 },
      { background: true }
    );
    console.log('✓ Warehouse operational index confirmed');

    // MONEY-CRITICAL: Payment gatewayPaymentId unique — the serialization point that
    // makes payment processing idempotent under concurrent/duplicate Razorpay webhooks.
    // Partial on $type:string so legacy/null gatewayPaymentId docs are excluded.
    // NOTE: if pre-existing duplicates exist this build fails — run
    // scripts/fix-payment-gateway-index.js first to dedupe, then this confirms it.
    await db.collection('payments').createIndex(
      { gatewayPaymentId: 1 },
      {
        unique: true,
        partialFilterExpression: { gatewayPaymentId: { $type: 'string' } },
        background: true
      }
    );
    console.log('✓ Payment gatewayPaymentId unique index confirmed');

    // MONEY-CRITICAL: CouponUserUsage (coupon, user) unique — the ONLY thing enforcing
    // a coupon's per-user usage limit. couponUserUsageRepository.incrementGuarded relies
    // on this index throwing E11000 when an at-cap doc already exists; without it the
    // guarded upsert silently inserts a second counter doc and the per-user cap can be
    // redeemed an unbounded number of times. autoIndex is off in production, so this
    // safety net is what actually creates it there.
    // NOTE: if pre-existing duplicate {coupon,user} docs exist this build fails —
    // dedupe (keep the max count) before this can succeed.
    await db.collection('couponuserusages').createIndex(
      { coupon: 1, user: 1 },
      { unique: true, background: true }
    );
    console.log('✓ CouponUserUsage per-user unique index confirmed');

    // MONEY-ADJACENT: CampaignMember (campaign, email) unique — one invite per email
    // per campaign. Guarantees a re-imported allowlist upserts instead of creating a
    // second invite row for the same person (which would show as two people in the
    // funnel and let one card be tracked twice). Also the index that every eligibility
    // check reads, so it is a correctness AND a latency requirement. autoIndex is off
    // in production, so this is what actually creates it there.
    await db.collection('campaignmembers').createIndex(
      { campaign: 1, email: 1 },
      { unique: true, background: true }
    );
    // Resolving "is this logged-in user invited?" without a second email round-trip.
    await db.collection('campaignmembers').createIndex(
      { campaign: 1, user: 1 },
      { background: true }
    );
    // The pricing-path lookup: campaign that owns a managed coupon code.
    await db.collection('campaigns').createIndex(
      { couponCode: 1 },
      { background: true }
    );
    console.log('✓ Campaign indexes confirmed');

    // Sales-CRM lead worklist sort — serves the default admin leads view (a pool/rep
    // queue ranked by { leadScore, createdAt }). Non-unique perf index; declared on the
    // Lead schema too, but autoIndex is off in prod so this safety net is what actually
    // builds it there. Without it the score sort falls back to a blocking in-memory sort.
    await db.collection('leads').createIndex(
      { assignedRep: 1, leadScore: -1, createdAt: -1 },
      { background: true }
    );
    console.log('✓ Lead worklist score index confirmed');

    // Profile "My reviews": a customer's own reviews newest first. Same spec and
    // options as models/Review.js so the two never disagree on the name.
    await db.collection('reviews').createIndex(
      { user: 1, createdAt: -1, _id: -1 },
      { partialFilterExpression: { user: { $exists: true } }, background: true }
    );
    console.log('✓ Review per-customer index confirmed');

    // Who saved this product (price-drop alerts). Same spec as models/Wishlist.js.
    await db.collection('wishlists').createIndex({ 'items.product': 1 }, { background: true });
    console.log('✓ Wishlist product index confirmed');

    // Questions on the product page (answered, newest first) and the staff queue
    // per status. Same specs as models/ProductQuestion.js.
    await db.collection('productquestions').createIndex(
      { product: 1, status: 1, isPublic: 1, createdAt: -1, _id: -1 },
      { background: true }
    );
    await db.collection('productquestions').createIndex(
      { status: 1, createdAt: -1, _id: -1 },
      { background: true }
    );
    console.log('✓ Product question indexes confirmed');

    // Careers media retention sweep lookup: "rejected, rejected before X, media not
    // yet purged". The daily cron reads this every run; without it the sweep does a
    // full collection scan of jobapplications. Declared on the JobApplication schema
    // too, but autoIndex is off in prod so this safety net is what actually builds it.
    //
    // Non-unique and non-TTL on purpose. A TTL index here would be the wrong tool
    // twice over: it would delete the APPLICATION DOCUMENT (the audit record we
    // deliberately keep) rather than the media, and it cannot express "14 days after
    // rejection, but only while status is still rejected" — an applicant who is
    // reconsidered must fall out of the window, which a TTL cannot do.
    await db.collection('jobapplications').createIndex(
      { status: 1, rejectedAt: 1, mediaPurgedAt: 1 },
      { background: true }
    );
    console.log('✓ Careers retention index confirmed');

    // Courier partner name unique — the ONLY thing refusing a second "Delhivery"
    // (courierPartnerService maps E11000 to "already saved"). Two copies of one courier
    // would split what we owe them across two rows and break paying them together.
    // A new, small collection: instant. Same name/spec as models/CourierPartner.js.
    await db.collection('courierpartners').createIndex(
      { nameKey: 1 },
      { unique: true, name: 'courier_partner_name', background: true }
    );
    console.log('✓ Courier partner name unique index confirmed');

    // Back-in-stock dedup — the ONLY thing enforcing "one pending request per
    // (product, variant, user)". stockNotificationRequestRepository.upsertPending
    // relies on this partial-unique index throwing E11000 on a concurrent double
    // sign-up; without it a shopper can accumulate duplicate pending rows and get
    // duplicate back-in-stock emails. Partial on status:'pending' so notified/
    // cancelled rows don't block a fresh sign-up on the next out-of-stock cycle.
    // autoIndex is off in prod, so this safety net is what actually builds it there.
    //
    // Backfill `kind` FIRST. The field was added with a schema default of
    // 'restock', but a default only applies to new inserts — rows written before
    // this deploy have no `kind` at all. Every kind-scoped read ({kind:'restock'})
    // silently skips a document whose `kind` is absent, which would orphan every
    // in-flight back-in-stock signup (never emailed, gone from the admin list). So
    // stamp the legacy rows before the kind-scoped indexes/reads take effect.
    // Idempotent: once stamped, {kind:{$exists:false}} matches nothing.
    const kindBackfill = await db.collection('stocknotificationrequests')
      .updateMany({ kind: { $exists: false } }, { $set: { kind: 'restock' } });
    if (kindBackfill.modifiedCount > 0) {
      console.log(`✓ Backfilled kind:'restock' on ${kindBackfill.modifiedCount} legacy stock-request rows`);
    }

    // The unique key now includes `kind` so a shopper can be on BOTH the restock
    // and backorder waiting lists for the same target. The pre-`kind` unique index
    // (product_1_variantId_1_user_1) would otherwise block that second signup, so
    // drop it before creating the widened one (both no-ops once settled).
    try {
      await db.collection('stocknotificationrequests').dropIndex('product_1_variantId_1_user_1');
      console.log('✓ Dropped legacy pre-kind StockNotificationRequest unique index');
    } catch (e) {
      // IndexNotFound (27) is expected on fresh envs / after the first run.
      // NamespaceNotFound (26) is expected on a database where this collection has
      // never been written to at all. Both MUST be swallowed: this try/catch sits
      // inside the ONE try/catch wrapping the whole pass, so a rethrow here does not
      // just skip a drop — it aborts every remaining createIndex call, silently. That
      // is how the Spin-to-Win indexes went missing, and the money-critical affiliate
      // guards are declared below this line.
      if (!['IndexNotFound', 'NamespaceNotFound'].includes(e.codeName)
        && ![26, 27].includes(e.code)) throw e;
    }
    await db.collection('stocknotificationrequests').createIndex(
      { product: 1, variantId: 1, user: 1, kind: 1 },
      { unique: true, partialFilterExpression: { status: 'pending' }, background: true }
    );
    // Fan-out + admin-list read path: pending rows for a product/variant of a kind.
    await db.collection('stocknotificationrequests').createIndex(
      { product: 1, variantId: 1, kind: 1, status: 1 },
      { background: true }
    );
    // Drop the pre-`kind` read index — every read path now includes `kind`, so
    // {product,variantId,status} is dead weight (write amplification only).
    try {
      await db.collection('stocknotificationrequests').dropIndex('product_1_variantId_1_status_1');
      console.log('✓ Dropped legacy pre-kind StockNotificationRequest read index');
    } catch (e) {
      // See the note on the drop above: 26/27 are both expected, and rethrowing
      // either one would abort every index declared after this point.
      if (!['IndexNotFound', 'NamespaceNotFound'].includes(e.codeName)
        && ![26, 27].includes(e.code)) throw e;
    }
    console.log('✓ StockNotificationRequest indexes confirmed');

    // CareerCategory — managed section vocabulary for /careers. autoIndex is off
    // in prod, so this safety net is what actually builds the uniqueness guards
    // that keep two categories from colliding (by slug or case-insensitive name).
    await db.collection('careercategories').createIndex(
      { slug: 1 },
      { unique: true, background: true }
    );
    await db.collection('careercategories').createIndex(
      { name: 1 },
      { unique: true, collation: { locale: 'en', strength: 2 }, background: true }
    );
    console.log('✓ CareerCategory indexes confirmed');

    // PromoBanner — the site-wide occasion strip. Backs resolveActiveBanner()'s
    // "which banner is live right now" query, which runs on a cache miss for
    // every storefront page render. autoIndex is off in prod, so this safety net
    // is what actually builds it there.
    //
    // NOT a TTL index, and endsAt must never be given one: expiry has to stop the
    // banner RENDERING, not delete the record. A TTL here would destroy last
    // year's Diwali artwork and its settings the moment the campaign ended.
    await db.collection('promobanners').createIndex(
      { isActive: 1, startsAt: 1, endsAt: 1, priority: -1, createdAt: -1 },
      { background: true }
    );
    console.log('✓ PromoBanner indexes confirmed');

    // MONEY: the festival (Diwali) price-offer switch is a singleton keyed by
    // `key: 'default'`. The unique index is what makes the admin's upsert
    // race-safe — without it two concurrent first saves could create two switch
    // documents and the pricing read would pick one arbitrarily. Tiny collection
    // (one row), so building it is instant.
    await db.collection('festivaloffers').createIndex(
      { key: 1 },
      { unique: true, background: true, name: 'key_1' }
    );
    console.log('✓ FestivalOffer singleton index confirmed');

    // Admin "Diwali offer exceptions" list. Partial, so it holds only the few products
    // with a non-Automatic setting and builds instantly. autoIndex is off in prod, so
    // this is what actually creates it. Must match Product.js.
    await db.collection('products').createIndex(
      { 'festivalOfferSetting.mode': 1, _id: 1 },
      {
        background: true,
        name: 'festival_offer_exceptions',
        partialFilterExpression: { 'festivalOfferSetting.mode': { $type: 'string' } },
      }
    );
    console.log('✓ Product festival-offer exceptions index confirmed');

    // Admin "Show products by size class" list (keyset on _id). Full index: the
    // "Not set yet" filter matches null/missing, which a partial index can't serve.
    // autoIndex is off in prod, so this is what actually creates it. Must match Product.js.
    await db.collection('products').createIndex(
      { shippingClass: 1, _id: 1 },
      { background: true, name: 'shipping_class_list' }
    );
    console.log('✓ Product shipping-class list index confirmed');

    // Standard boxes per size class: one config document.
    await db.collection('shippingclassconfigs').createIndex(
      { key: 1 },
      { unique: true, background: true, name: 'key_1' }
    );
    console.log('✓ ShippingClassConfig singleton index confirmed');

    // MONEY: the delivery-fee rate card is a singleton; the unique key makes the
    // admin's first-save upsert race-safe (same reason as FestivalOffer above).
    await db.collection('deliveryfeeconfigs').createIndex(
      { key: 1 },
      { unique: true, background: true, name: 'key_1' }
    );
    // Remote (ODA) PINs: unique, and the index every checkout quote looks up.
    await db.collection('remotepins').createIndex(
      { pin: 1 },
      { unique: true, background: true, name: 'pin_1' }
    );
    // PIN → lat/long for the delivery-fee distance band; one findOne per quote.
    await db.collection('pinlocations').createIndex(
      { pin: 1 },
      { unique: true, background: true, name: 'pin_1' }
    );
    console.log('✓ DeliveryFeeConfig + RemotePin + PinLocation indexes confirmed');

    // MONEY-ADJACENT: one ACTIVE (non-cancelled) return per (order, product). This
    // is the DB race-safe backstop returnController.createReturnRequest relies on —
    // its findOne pre-check can be beaten by two concurrent submissions, and only
    // this unique index stops the second create() from booking a duplicate return
    // (which would let the same line be refunded twice). autoIndex is off in prod,
    // so this is what actually builds it there. Partial filter uses $in (NOT $ne,
    // which is unsupported in partial indexes) over the shared active-status set.
    // NOTE: if pre-existing duplicate active returns exist this build fails — dedupe
    // (cancel/refund the extras) before it can succeed.
    /*
      The unique return index is scoped to IN-FLIGHT statuses, not every non-cancelled
      one. The old form also covered the terminal `refunded`/`rejected`, which made a
      return one-shot per product for the life of an order — a customer who sent back
      1 of 3 faulty items could never claim the other 2. Quantity now bounds a repeat
      (returnController); this index bounds CONCURRENCY.

      ⚠️ The old index must be DROPPED first. MongoDB refuses to recreate an existing
      index NAME with different options, and that failure aborts the whole verification
      pass — which is exactly how AuditLog's TTL silently never got created in this repo.
      Hence a new name plus an explicit drop of the old one.

      Narrowing is safe on live data: the new filter indexes a strict SUBSET of the
      documents the old one did, so it cannot fail on a duplicate the old index allowed.
    */
    await db.collection('returnrequests')
      .dropIndex('unique_active_return_per_order_product')
      .then(() => console.log('✓ Dropped superseded unique_active_return_per_order_product'))
      // IndexNotFound (27) — already gone. NamespaceNotFound (26) — a fresh database
      // where returnrequests has never been written. Both are nothing to do, and both
      // MUST be swallowed: a rethrow escapes to the pass-wide try/catch and silently
      // skips every index declared after this point.
      .catch((err) => {
        const benign = [26, 27].includes(err?.code)
          || /index not found|ns not found/i.test(err?.message || '');
        if (!benign) throw err;
      });

    await db.collection('returnrequests').createIndex(
      { order: 1, 'items.product': 1 },
      {
        name: 'unique_inflight_return_per_order_product',
        unique: true,
        partialFilterExpression: { status: { $in: IN_FLIGHT_RETURN_STATUSES } },
        background: true
      }
    );
    console.log('✓ ReturnRequest unique in-flight-return index confirmed');

    // MONEY: one refund per installation (service) line across all returns — the
    // race-safe backstop for returnRequestRepository.claimForRefund. Declared in
    // models/ReturnRequest.js with the reasoning; mirrored here because autoIndex is
    // off in prod. A new name on a field no earlier index used, so nothing to drop.
    await db.collection('returnrequests').createIndex(
      { 'refund.serviceLines.orderItemId': 1 },
      {
        name: 'unique_refunded_service_line',
        unique: true,
        partialFilterExpression: {
          'refund.status': { $in: ['processing', 'completed'] },
          'refund.serviceLines.orderItemId': { $exists: true },
        },
        background: true
      }
    );
    console.log('✓ ReturnRequest unique refunded-service-line index confirmed');

    // Team-panel queues and bells — reasoning and measurements in models/ReturnRequest.js.
    // New names on new key patterns, so nothing to drop first.
    for (const [key, name] of [
      [{ 'supplierClaims.status': 1 }, 'supplier_claim_status'],
      [{ raisedBy: 1, createdAt: -1, _id: -1 }, 'raised_by_newest'],
      [{ seller: 1, createdAt: -1, _id: -1 }, 'seller_newest'],
      [{ createdAt: -1, _id: -1 }, 'newest'],
      [{ customerPhone: 1, createdAt: -1 }, 'customer_phone_recent'],
    ]) {
      await db.collection('returnrequests').createIndex(key, { name, background: true });
    }
    console.log('✓ ReturnRequest team-queue indexes confirmed');

    // ── Spin-to-Win ────────────────────────────────────────────────────────────
    // THE idempotency guarantee for the reward wheel: one spin per order, forever.
    // spinService pre-checks with a findOne, but under snapshot isolation two
    // concurrent first-spins cannot see each other's uncommitted insert — this unique
    // index is the actual serialization point, exactly as payments.gatewayPaymentId is
    // for duplicate webhook deliveries. autoIndex is off in prod, so a schema-declared
    // index would NEVER reach the live cluster; this is what builds it.
    // NOTE: if pre-existing duplicate spins exist this build fails — dedupe first.
    await db.collection('spinresults').createIndex(
      { order: 1 },
      { name: 'unique_spin_per_order', unique: true, background: true }
    );
    // The admin fulfilment queue (granted, unpacked goodies, newest first) and the
    // per-user campaign cap check.
    await db.collection('spinresults').createIndex(
      { campaign: 1, status: 1, fulfilledAt: 1, spunAt: -1 },
      { background: true }
    );
    await db.collection('spinresults').createIndex(
      { user: 1, campaign: 1 },
      { background: true }
    );
    // The draw's candidate-pool query, run inside the spin transaction.
    await db.collection('spinprizes').createIndex(
      { campaign: 1, active: 1, stockRemaining: 1 },
      { background: true }
    );
    await db.collection('spinprizes').createIndex(
      { campaign: 1, isFloorPrize: 1 },
      { background: true }
    );
    // "Which campaign is live right now" — runs on every eligible order-success render
    // that misses the cache. NOT a TTL on endsAt, and it must never become one: expiry
    // has to stop the wheel RENDERING, not delete the campaign and orphan every winner
    // attached to it.
    await db.collection('spincampaigns').createIndex(
      { status: 1, startsAt: 1, endsAt: 1 },
      { background: true }
    );
    // The admin orders-list "has an unpacked reward" filter, on the ORDERS collection.
    // Declared on OrderSchema too, but a schema declaration alone never reaches prod
    // (autoIndex is off) — without this line the filter would silently COLLSCAN a
    // growing orders collection. Partial, so it indexes only the small minority of
    // orders that actually won something. $exists is valid in a partialFilterExpression
    // (unlike $ne, which MongoDB rejects outright and never tells you about).
    await db.collection('orders').createIndex(
      { 'spinReward.fulfilledAt': 1, createdAt: -1 },
      {
        name: 'spin_reward_fulfilment',
        partialFilterExpression: { 'spinReward.result': { $exists: true } },
        background: true
      }
    );
    console.log('✓ Spin-to-Win indexes confirmed');

    // "Ship before payment" orders (models/Order.js payLater): accounts list, limit sum,
    // hourly chase. Partial on a $type (never $ne), so only those few orders are indexed.
    await db.collection('orders').createIndex(
      { paymentStatus: 1, 'payLater.approvedAt': -1, _id: -1 },
      { name: 'order_pay_later', partialFilterExpression: { 'payLater.approvedAt': { $type: 'date' } }, background: true }
    );
    // Accounts' B2B / B2C check lists (models/Order.js buyerTypeCheck). Partial on $exists (never $ne), so only checked orders are indexed.
    await db.collection('orders').createIndex(
      { 'buyerTypeCheck.status': 1, createdAt: -1, _id: -1 },
      { name: 'order_sales_type_check', partialFilterExpression: { 'buyerTypeCheck.status': { $exists: true } }, background: true }
    );
    // Price corrections on live orders (models/Order.js priceCorrections): the Accounts
    // queue of corrections waiting for approval or payout. Partial on $exists (never
    // $ne), so only the few orders that ever had a correction are indexed.
    await db.collection('orders').createIndex(
      { 'priceCorrections.status': 1, _id: -1 },
      { name: 'price_correction_status', partialFilterExpression: { 'priceCorrections.status': { $exists: true } }, background: true }
    );

    // Extra charges on paid orders (models/OrderExtraCharge.js has the reasons).
    const extraCharges = db.collection('order_extra_charges');
    await extraCharges.createIndex({ order: 1, sequence: 1 }, { unique: true, name: 'extra_charge_order_sequence', background: true });
    await extraCharges.createIndex({ order: 1, clientKey: 1 }, { unique: true, name: 'extra_charge_order_client_key', background: true });
    await extraCharges.createIndex({ status: 1, createdAt: -1, _id: -1 }, { name: 'extra_charge_status_recent', background: true });
    await extraCharges.createIndex({ salesUser: 1, createdAt: -1, _id: -1 }, { name: 'extra_charge_seller_recent', background: true });
    await extraCharges.createIndex({ status: 1, paidAt: -1 }, { name: 'extra_charge_status_paid_at', background: true });
    await extraCharges.createIndex({ 'links.id': 1 }, { name: 'extra_charge_link_id', partialFilterExpression: { 'links.id': { $type: 'string' } }, background: true });
    await extraCharges.createIndex({ 'links.status': 1, _id: 1 }, { name: 'extra_charge_link_pending', partialFilterExpression: { 'links.status': 'pending' }, background: true });
    await extraCharges.createIndex({ 'refund.status': 1, createdAt: -1, _id: -1 }, { name: 'extra_charge_refund_status', partialFilterExpression: { 'refund.status': { $type: 'string' } }, background: true });
    await extraCharges.createIndex({ paidVia: 1, createdAt: -1, _id: -1 }, { name: 'extra_charge_received_recent', partialFilterExpression: { paidVia: 'received_outside' }, background: true });
    // One UTR, one "money already received" entry (cleared when an entry is voided).
    await extraCharges.createIndex({ 'received.referenceKey': 1 }, { unique: true, name: 'extra_charge_received_reference', partialFilterExpression: { 'received.referenceKey': { $type: 'string' } }, background: true });

    // MONEY-CRITICAL: one real bank-transfer UTR pays one order (models/BankTransfer.js).
    // bankTransferService also checks before inserting; this unique index is what
    // decides when two people record the same UTR at the same moment. Partial on
    // `active: true` (an equality, which a partialFilterExpression accepts) so a
    // REJECTED transfer does not block the corrected one.
    await db.collection('banktransfers').createIndex(
      { referenceKey: 1 },
      { unique: true, partialFilterExpression: { active: true }, name: 'bank_transfer_utr_active', background: true }
    );
    // Every UTR of a transfer paid in several pieces (payments[]): same rule, same reason.
    await db.collection('banktransfers').createIndex(
      { 'payments.referenceKey': 1 },
      { unique: true, partialFilterExpression: { active: true, 'payments.referenceKey': { $type: 'string' } }, name: 'bank_transfer_payment_utr_active', background: true }
    );
    await db.collection('banktransfers').createIndex(
      { status: 1, createdAt: -1, _id: -1 },
      { name: 'bank_transfer_status_recent', background: true }
    );
    await db.collection('banktransfers').createIndex(
      { order: 1, createdAt: -1 },
      { name: 'bank_transfer_order', background: true }
    );
    // The list's amount / paid-date sorts (models/BankTransfer.js has the measurement).
    await db.collection('banktransfers').createIndex(
      { status: 1, amount: -1, _id: -1 },
      { name: 'bank_transfer_status_amount', background: true }
    );
    await db.collection('banktransfers').createIndex(
      { status: 1, paidOn: -1, _id: -1 },
      { name: 'bank_transfer_status_paid_on', background: true }
    );
    console.log('✓ BankTransfer indexes confirmed');

    // Past (offline) sales (models/PastSale.js) — same names and options as the
    // schema. The two unique indexes are what stop one bill being entered twice
    // when two uploads or two clicks race; both are scoped to active rows so a
    // deleted sale can be entered again.
    await db.collection('pastsales').createIndex(
      { invoiceKey: 1 },
      { unique: true, partialFilterExpression: { active: true, invoiceKey: { $type: 'string' } }, name: 'past_sale_invoice_active', background: true }
    );
    await db.collection('pastsales').createIndex(
      { fingerprint: 1 },
      { unique: true, partialFilterExpression: { active: true }, name: 'past_sale_fingerprint_active', background: true }
    );
    await db.collection('pastsales').createIndex({ active: 1, saleDate: -1, _id: -1 }, { name: 'past_sale_recent', background: true });
    await db.collection('pastsales').createIndex({ active: 1, salesUser: 1, saleDate: -1, _id: -1 }, { name: 'past_sale_by_seller', background: true });
    await db.collection('pastsales').createIndex({ active: 1, totalAmount: -1, _id: -1 }, { name: 'past_sale_amount', background: true });
    await db.collection('pastsales').createIndex(
      { 'customer.phoneKey': 1, saleDate: -1 },
      { partialFilterExpression: { 'customer.phoneKey': { $type: 'string' } }, name: 'past_sale_customer_phone', background: true }
    );
    await db.collection('pastsales').createIndex(
      { batchId: 1 },
      { partialFilterExpression: { batchId: { $type: 'string' } }, name: 'past_sale_batch', background: true }
    );
    console.log('✓ PastSale indexes confirmed');

    // Zoho Books invoices (models/ZohoInvoice.js) — same names as the schema.
    // The unique id is what makes re-importing the same export a no-op.
    await db.collection('zohoinvoices').createIndex({ zohoInvoiceId: 1 }, { unique: true, name: 'zoho_invoice_id', background: true });
    await db.collection('zohoinvoices').createIndex({ invoiceDate: 1, 'match.state': 1 }, { name: 'zoho_invoice_date_state', background: true });
    await db.collection('zohoinvoices').createIndex({ 'match.state': 1, invoiceDate: -1, _id: -1 }, { name: 'zoho_invoice_state_recent', background: true });
    await db.collection('zohoinvoices').createIndex({ invoiceNumber: 1 }, { name: 'zoho_invoice_number', background: true });
    await db.collection('zohocreditnotes').createIndex({ zohoCreditNoteId: 1 }, { unique: true, name: 'zoho_credit_note_id', background: true });
    await db.collection('zohocreditnotes').createIndex({ invoiceNumber: 1 }, { name: 'zoho_credit_note_invoice', background: true });
    console.log('✓ ZohoInvoice / ZohoCreditNote indexes confirmed');

    // "Paid, no sale bill yet" (models/UnbilledReceipt.js) — same names as the schema.
    await db.collection('unbilledreceipts').createIndex(
      { zohoPaymentId: 1 },
      { unique: true, partialFilterExpression: { zohoPaymentId: { $type: 'string' } }, name: 'unbilled_zoho_payment_id', background: true }
    );
    await db.collection('unbilledreceipts').createIndex(
      { saleRef: 1 },
      { unique: true, partialFilterExpression: { saleRef: { $type: 'string' } }, name: 'unbilled_sale_ref', background: true }
    );
    await db.collection('unbilledreceipts').createIndex({ state: 1, receivedAt: -1, _id: -1 }, { name: 'unbilled_state_recent', background: true });
    await db.collection('unbilledreceipts').createIndex({ receivedAt: 1 }, { name: 'unbilled_received', background: true });
    console.log('✓ UnbilledReceipt indexes confirmed');

    // Personal order pins (models/OrderPin.js) — same names as the schema.
    await db.collection('orderpins').createIndex({ user: 1, order: 1 }, { unique: true, name: 'order_pin_user_order', background: true });
    await db.collection('orderpins').createIndex({ user: 1, pinnedAt: -1 }, { name: 'order_pin_user_recent', background: true });
    console.log('✓ OrderPin indexes confirmed');

    // Shoppable reels (models/Reel.js, ReelLike.js, ReelReport.js) — same names as the
    // schemas. reel_feed serves the public keyset feed; reel_public_id is what makes
    // POST /reels idempotent; the two unique pairs are what make like/report idempotent.
    await db.collection('reels').createIndex({ status: 1, approvedAt: -1, _id: -1 }, { name: 'reel_feed', background: true });
    await db.collection('reels').createIndex({ status: 1, createdAt: -1, _id: -1 }, { name: 'reel_status_queue', background: true });
    await db.collection('reels').createIndex({ creator: 1, createdAt: -1, _id: -1 }, { name: 'reel_creator_recent', background: true });
    await db.collection('reels').createIndex({ 'media.publicId': 1 }, { unique: true, name: 'reel_public_id', background: true });
    await db.collection('reellikes').createIndex({ reel: 1, user: 1 }, { unique: true, name: 'reel_like_reel_user', background: true });
    await db.collection('reelreports').createIndex({ reel: 1, user: 1 }, { unique: true, name: 'reel_report_reel_user', background: true });
    await db.collection('reelsaves').createIndex({ user: 1, reel: 1 }, { unique: true, name: 'reel_save_user_reel', background: true });
    await db.collection('reelsaves').createIndex({ user: 1, createdAt: -1, _id: -1 }, { name: 'reel_save_user_recent', background: true });
    console.log('✓ Reel indexes confirmed');

    // Supplier deals (models/SupplierDeal.js) and their part payments — same names
    // as the schemas. supplier_deal_open_item is what stops two open deals sharing
    // an item when two people set one up at once; payment_request_deal serves the
    // deal's paid / waiting / balance sums on every order panel load.
    await db.collection('supplierdeals').createIndex({ order: 1, createdAt: -1 }, { name: 'supplier_deal_order', background: true });
    await db.collection('supplierdeals').createIndex(
      { order: 1, itemIds: 1 },
      { unique: true, partialFilterExpression: { status: 'open' }, name: 'supplier_deal_open_item', background: true }
    );
    await db.collection('paymentrequests').createIndex(
      { deal: 1, createdAt: 1 },
      { partialFilterExpression: { deal: { $type: 'objectId' } }, name: 'payment_request_deal', background: true }
    );
    // Payments linked to a project / carrying another ID (the admin's lookup), and the
    // double-submit guard (one request per requester + clientId) — same names as the schema.
    // Not partial: see models/PaymentRequest.js for why.
    await db.collection('paymentrequests').createIndex({ project: 1, createdAt: -1, _id: -1 }, { name: 'payment_request_project', background: true });
    // A task's linked payments, and the monthly reimbursement report (services/reimbursement.js).
    await db.collection('paymentrequests').createIndex({ task: 1, createdAt: -1, _id: -1 }, { name: 'payment_request_task', background: true });
    await db.collection('paymentrequests').createIndex(
      { 'reimbursement.on': 1 },
      { partialFilterExpression: { 'reimbursement.on': { $type: 'string' } }, name: 'payment_request_reimbursement_on', background: true }
    );
    // The expense form's last-UPI prefill (lastOwnPayee): without it, a full scan per form open.
    await db.collection('paymentrequests').createIndex({ requestedBy: 1, category: 1, createdAt: -1 }, { name: 'payment_request_requester_category', background: true });
    await db.collection('paymentrequests').createIndex(
      { reference: 1, createdAt: -1 },
      { partialFilterExpression: { reference: { $gt: '' } }, name: 'payment_request_reference', background: true }
    );
    // The slip reader's duplicate-UTR check (services/slipReader) — only rows with a reference.
    await db.collection('paymentrequests').createIndex(
      { 'payment.reference': 1 },
      { partialFilterExpression: { 'payment.reference': { $gt: '' } }, name: 'payment_request_paid_reference', background: true }
    );
    await db.collection('paymentrequests').createIndex(
      { requestedBy: 1, clientId: 1 },
      { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'payment_request_client_id', background: true }
    );
    // Subscriptions & dues "Mark paid" (services/subscriptionDueService.js): one expense per
    // cycle — the guard must exist before the first write, so it is built here.
    await db.collection('paymentrequests').createIndex(
      { 'subscription.cycle': 1 },
      { unique: true, partialFilterExpression: { 'subscription.cycle': { $type: 'objectId' } }, name: 'payment_request_subscription_cycle', background: true }
    );
    console.log('✓ SupplierDeal indexes confirmed');

    // Supplier credit (models/SupplierLedgerEntry.js) — same names as the schema.
    // supplier_ledger_key is the idempotency guard (one row per cause: a double-click
    // or retry saves once); it must exist before the first write, so it is built here.
    await db.collection('supplier_ledger').createIndex({ key: 1 }, { unique: true, name: 'supplier_ledger_key', background: true });
    await db.collection('supplier_ledger').createIndex({ supplier: 1, createdAt: -1, _id: -1 }, { name: 'supplier_ledger_supplier', background: true });
    await db.collection('supplier_ledger').createIndex({ status: 1, createdAt: -1, _id: -1 }, { name: 'supplier_ledger_status', background: true });
    await db.collection('supplier_ledger').createIndex(
      { paymentRequest: 1, kind: 1 },
      { partialFilterExpression: { paymentRequest: { $type: 'objectId' } }, name: 'supplier_ledger_request', background: true }
    );
    await db.collection('supplier_ledger').createIndex(
      { reference: 1 },
      { partialFilterExpression: { reference: { $gt: '' } }, name: 'supplier_ledger_reference', background: true }
    );
    // An order's / a product's credit (order and product pages, 2026-12-02): keyset pages.
    await db.collection('supplier_ledger').createIndex(
      { order: 1, createdAt: -1, _id: -1 },
      { partialFilterExpression: { order: { $type: 'objectId' } }, name: 'supplier_ledger_order', background: true }
    );
    await db.collection('supplier_ledger').createIndex(
      { 'link.order': 1, createdAt: -1, _id: -1 },
      { partialFilterExpression: { 'link.order': { $type: 'objectId' } }, name: 'supplier_ledger_link_order', background: true }
    );
    await db.collection('supplier_ledger').createIndex(
      { 'link.products.product': 1, createdAt: -1, _id: -1 },
      { partialFilterExpression: { 'link.products.product': { $type: 'objectId' } }, name: 'supplier_ledger_link_product', background: true }
    );
    console.log('✓ SupplierLedger indexes confirmed');

    // Staff tasks (models/StaffTask.js, StaffTaskComment.js) — same names as the
    // schemas. Every list and the bell count is one range on one of these; the
    // clientId indexes are what make a double-clicked create or comment land once.
    await db.collection('stafftasks').createIndex({ number: 1 }, { unique: true, name: 'staff_task_number', background: true });
    await db.collection('stafftasks').createIndex({ assignee: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_assignee', background: true });
    await db.collection('stafftasks').createIndex({ team: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_team', background: true });
    await db.collection('stafftasks').createIndex({ createdBy: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_creator', background: true });
    await db.collection('stafftasks').createIndex({ bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_all', background: true });
    // Tasks with several people (phase 4): multikey twins of staff_task_assignee / staff_task_team.
    await db.collection('stafftasks').createIndex({ 'assignees.user': 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_assignees', background: true });
    await db.collection('stafftasks').createIndex({ teams: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_teams', background: true });
    await db.collection('stafftasks').createIndex({ 'followers.user': 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_followers', background: true });
    await db.collection('stafftasks').createIndex({ createdBy: 1, bucket: 1, rank: 1, _id: 1 }, { partialFilterExpression: { personal: true }, name: 'staff_task_personal', background: true });
    // One list of a space, or its "Other tasks" (list: null) — models/StaffTaskList.js.
    await db.collection('stafftasks').createIndex({ teams: 1, list: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_team_list', background: true });
    // One project's tasks (models/StaffProject.js). Not partial: see the schema for why.
    await db.collection('stafftasks').createIndex({ project: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_project', background: true });
    // The tasks linked to one order (the admin's lookup). Partial: most tasks have no order.
    await db.collection('stafftasks').createIndex(
      { 'order.target': 1, _id: -1 },
      { partialFilterExpression: { 'order.target': { $type: 'objectId' } }, name: 'staff_task_order', background: true }
    );
    await db.collection('staffprojects').createIndex({ archivedAt: 1, rank: 1, _id: 1 }, { name: 'staff_project_all', background: true });
    await db.collection('staffprojects').createIndex({ 'people.user': 1, archivedAt: 1, rank: 1, _id: 1 }, { name: 'staff_project_people', background: true });
    await db.collection('staffprojects').createIndex({ teams: 1, archivedAt: 1, rank: 1, _id: 1 }, { name: 'staff_project_teams', background: true });
    // A project's updates, newest first (models/StaffProjectUpdate.js), and one save per double-tap.
    await db.collection('staffprojectupdates').createIndex({ project: 1, _id: -1 }, { name: 'staff_project_update_project', background: true });
    await db.collection('staffprojectupdates').createIndex(
      { by: 1, clientId: 1 },
      { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'staff_project_update_client_id', background: true }
    );
    // Staff problems (models/StaffProblem.js): one index per visibility branch, the
    // "recently updated" sort, and one save per double-tapped report.
    await db.collection('staffproblems').createIndex({ by: 1, _id: -1 }, { name: 'staff_problem_by', background: true });
    await db.collection('staffproblems').createIndex({ status: 1, _id: -1 }, { name: 'staff_problem_status', background: true });
    await db.collection('staffproblems').createIndex({ team: 1, _id: -1 }, { name: 'staff_problem_team', background: true });
    await db.collection('staffproblems').createIndex({ updatedAt: -1, _id: -1 }, { name: 'staff_problem_updated', background: true });
    await db.collection('staffproblems').createIndex(
      { by: 1, clientId: 1 },
      { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'staff_problem_client_id', background: true }
    );
    await db.collection('staffprojects').createIndex(
      { createdBy: 1, clientId: 1 },
      { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'staff_project_client_id', background: true }
    );
    // Printable slip templates (models/SlipTemplate.js): one per key.
    await db.collection('sliptemplates').createIndex({ key: 1 }, { unique: true, name: 'slip_template_key', background: true });
    // The daily project-owner reminder (models/StaffProjectReminder.js): once per person per day.
    await db.collection('staffprojectreminders').createIndex({ user: 1, day: 1 }, { unique: true, name: 'staff_project_reminder_user_day', background: true });
    await db.collection('staffprojectreminders').createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: 'date' } }, name: 'staff_project_reminder_ttl', background: true }
    );
    // PRJ-0007: one project per number (models/StaffProject.js). Partial, so the
    // projects not yet backfilled (no number) do not collide on null.
    await db.collection('staffprojects').createIndex(
      { number: 1 },
      { unique: true, partialFilterExpression: { number: { $type: 'number' } }, name: 'staff_project_number', background: true }
    );
    // Imported rows (scripts/import-clickup.js): one per source item, so a re-run never duplicates.
    await db.collection('stafftasks').createIndex(
      { importKey: 1 },
      { unique: true, partialFilterExpression: { importKey: { $type: 'string' } }, name: 'staff_task_import_key', background: true }
    );
    await db.collection('staffprojects').createIndex(
      { importKey: 1 },
      { unique: true, partialFilterExpression: { importKey: { $type: 'string' } }, name: 'staff_project_import_key', background: true }
    );
    // Job templates: one per name (services/staffJobTemplateService.js).
    await db.collection('staffjobtemplates').createIndex({ nameKey: 1 }, { unique: true, name: 'staff_job_template_name', background: true });
    await db.collection('stafftasklinks').createIndex({ pair: 1 }, { unique: true, name: 'staff_task_link_pair', background: true });
    await db.collection('stafftasklinks').createIndex({ from: 1, kind: 1 }, { name: 'staff_task_link_from', background: true });
    await db.collection('stafftasklinks').createIndex({ to: 1, kind: 1 }, { name: 'staff_task_link_to', background: true });
    await db.collection('stafflessons').createIndex({ archivedAt: 1, audience: 1, _id: -1 }, { name: 'staff_lesson_audience', background: true });
    await db.collection('stafflessons').createIndex({ owner: 1, archivedAt: 1, _id: 1 }, { name: 'staff_lesson_owner', background: true });
    await db.collection('stafflessons').createIndex({ createdBy: 1, archivedAt: 1, _id: -1 }, { name: 'staff_lesson_creator', background: true });
    await db.collection('staffpastmembernotes').createIndex({ member: 1, _id: -1 }, { name: 'staff_past_note_member', background: true });
    // Past members: one team's former staff. Partial, so shoppers add no entries.
    await db.collection('users').createIndex(
      { 'staff.team': 1, 'staff.deactivatedAt': -1, _id: -1 },
      { name: 'staff_past_members', partialFilterExpression: { 'staff.active': false }, background: true }
    );
    await db.collection('stafflessons').createIndex({ archivedAt: 1, _id: -1 }, { name: 'staff_lesson_all', background: true });
    await db.collection('stafftrainingassignments').createIndex({ path: 1, user: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'staff_training_one_live', background: true });
    await db.collection('stafftrainingassignments').createIndex({ user: 1, _id: -1 }, { name: 'staff_training_mine', background: true });
    await db.collection('stafftrainingassignments').createIndex({ buddy: 1, _id: -1 }, { name: 'staff_training_buddy', background: true });
    await db.collection('stafftrainingassignments').createIndex({ team: 1, _id: -1 }, { name: 'staff_training_team', background: true });
    await db.collection('stafftrainingassignments').createIndex({ active: 1, status: 1, team: 1 }, { name: 'staff_training_waiting', background: true });
    await db.collection('stafftrainingpaths').createIndex({ archivedAt: 1, team: 1, _id: -1 }, { name: 'staff_training_path_team', background: true });
    await db.collection('staffdepartures').createIndex({ user: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'staff_departure_one_open', background: true });
    await db.collection('staffdepartures').createIndex({ team: 1, wasHead: 1, _id: -1 }, { name: 'staff_departure_team', background: true });
    await db.collection('staffdepartures').createIndex({ active: 1, lastDay: 1, team: 1 }, { name: 'staff_departure_due', background: true });
    await db.collection('staffdepartures').createIndex({ active: 1, successor: 1 }, { name: 'staff_departure_successor', background: true });
    await db.collection('staffdepartures').createIndex({ active: 1, user: 1 }, { name: 'staff_departure_person', background: true });
    await db.collection('staffhandovermoves').createIndex({ departure: 1, kind: 1, ref: 1 }, { unique: true, name: 'staff_handover_move_one', background: true });
    await db.collection('stafftrainingattempts').createIndex({ assignment: 1, number: 1 }, { unique: true, name: 'staff_training_attempt_number', background: true });
    await db.collection('stafflessonprogress').createIndex({ lesson: 1, user: 1 }, { unique: true, name: 'staff_lesson_progress_person', background: true });
    await db.collection('stafftasklists').createIndex({ team: 1, archivedAt: 1, order: 1 }, { name: 'staff_task_list_team', background: true });
    await db.collection('stafftasklists').createIndex({ team: 1, folder: 1, kind: 1, nameKey: 1 }, { unique: true, name: 'staff_task_list_name', background: true });
    await db.collection('stafftasks').createIndex(
      { createdBy: 1, clientId: 1 },
      { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'staff_task_client_id', background: true }
    );
    // Redirect table (models/Redirect.js): one row per old URL.
    await db.collection('redirects').createIndex(
      { fromPath: 1 },
      { unique: true, name: 'redirect_from_path', background: true }
    );
    // One next copy per repeating task (models/StaffTask.js repeatOf): done twice makes one copy.
    await db.collection('stafftasks').createIndex(
      { repeatOf: 1 },
      { unique: true, partialFilterExpression: { repeatOf: { $type: 'objectId' } }, name: 'staff_task_repeat_of', background: true }
    );
    // The copies of one task given to several people (partial: most tasks have no group).
    await db.collection('stafftasks').createIndex(
      { group: 1 },
      { partialFilterExpression: { group: { $type: 'objectId' } }, name: 'staff_task_group', background: true }
    );
    // The sub-tasks of one task (partial: most tasks are not sub-tasks).
    await db.collection('stafftasks').createIndex(
      { 'parent.task': 1, bucket: 1, rank: 1, _id: 1 },
      { partialFilterExpression: { 'parent.task': { $type: 'objectId' } }, name: 'staff_task_parent', background: true }
    );
    // Tasks waiting for a manager to approve their due date (partial: only those).
    await db.collection('stafftasks').createIndex(
      { 'dueApproval.status': 1, teams: 1, rank: 1, _id: 1 },
      { partialFilterExpression: { 'dueApproval.status': 'pending' }, name: 'staff_task_due_approval', background: true }
    );
    // New dates asked for, waiting for whoever gave the task / a head / the admin (partial: only those).
    await db.collection('stafftasks').createIndex(
      { 'lateRequest.status': 1, createdBy: 1, rank: 1, _id: 1 },
      { partialFilterExpression: { 'lateRequest.status': 'pending' }, name: 'staff_task_new_date_giver', background: true }
    );
    await db.collection('stafftasks').createIndex(
      { 'lateRequest.status': 1, teams: 1, rank: 1, _id: 1 },
      { partialFilterExpression: { 'lateRequest.status': 'pending' }, name: 'staff_task_new_date_team', background: true }
    );
    // The deadline-alert sweep (services/taskAlertService.js): open, dated tasks only.
    await db.collection('stafftasks').createIndex(
      { dueOn: 1, _id: 1 },
      { partialFilterExpression: { bucket: 'open', dueOn: { $type: 'string' } }, name: 'staff_task_due_sweep', background: true }
    );
    await db.collection('stafftaskcomments').createIndex({ task: 1, _id: -1 }, { name: 'staff_task_comment_task', background: true });
    await db.collection('stafftaskcomments').createIndex({ assignedTo: 1, resolvedAt: 1, _id: -1 }, { name: 'staff_task_comment_assigned', background: true });
    await db.collection('stafftaskcomments').createIndex(
      { by: 1, clientId: 1 },
      { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'staff_task_comment_client_id', background: true }
    );
    await db.collection('stafftaskinbox').createIndex({ user: 1, key: 1 }, { unique: true, name: 'staff_task_inbox_key', background: true });
    await db.collection('stafftaskinbox').createIndex({ user: 1, state: 1, _id: -1 }, { name: 'staff_task_inbox_list', background: true });
    await db.collection('stafftaskinbox').createIndex({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60, name: 'staff_task_inbox_ttl', background: true });
    // RV Workspace app (models/WorkspacePushDevice.js, WorkspaceNotification.js, WorkspacePushPref.js).
    // The unique keys are what make a retried event push once.
    await db.collection('workspacepushdevices').createIndex({ token: 1 }, { unique: true, name: 'ws_push_token', background: true });
    await db.collection('workspacepushdevices').createIndex({ user: 1, updatedAt: -1 }, { name: 'ws_push_user', background: true });
    await db.collection('workspacenotifications').createIndex({ user: 1, key: 1 }, { unique: true, name: 'ws_notif_key', background: true });
    await db.collection('workspacenotifications').createIndex({ user: 1, read: 1, _id: -1 }, { name: 'ws_notif_list', background: true });
    await db.collection('workspacenotifications').createIndex({ createdAt: 1 }, { expireAfterSeconds: 60 * 24 * 60 * 60, name: 'ws_notif_ttl', background: true });
    // Sales calendar (models/CalendarEvent.js). calendar_event_client is what makes a double tap one event.
    await db.collection('calendarevents').createIndex({ day: 1, _id: 1 }, { name: 'calendar_event_day', background: true });
    await db.collection('calendarevents').createIndex(
      { createdBy: 1, clientId: 1 },
      { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'calendar_event_client', background: true }
    );
    await db.collection('calendarevents').createIndex(
      { remindAt: 1 },
      { partialFilterExpression: { remindAt: { $type: 'date' } }, name: 'calendar_event_remind', background: true }
    );
    await db.collection('workspacepushprefs').createIndex({ user: 1 }, { unique: true, name: 'ws_push_pref_user', background: true });
    await db.collection('stafftasktime').createIndex(
      { user: 1 },
      { unique: true, partialFilterExpression: { running: { $eq: true } }, name: 'staff_task_time_running', background: true }
    );
    await db.collection('stafftasktime').createIndex({ task: 1, _id: -1 }, { name: 'staff_task_time_task', background: true });
    await db.collection('stafftasktime').createIndex(
      { user: 1, clientId: 1 },
      { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'staff_task_time_client_id', background: true }
    );
    console.log('✓ Staff task indexes confirmed');

    // ── Affiliate program ──────────────────────────────────────────────────────
    // MONEY-CRITICAL: one commission accrual per order, forever.
    //
    // Razorpay retries webhooks and buyers double-click "Pay".
    // razorpayService.processPaymentSuccess gates the accrual on `createdHere`, but
    // under snapshot isolation two concurrent deliveries cannot see each other's
    // uncommitted insert — THIS INDEX is the actual serialization point, exactly as
    // payments.gatewayPaymentId is for the capture itself. Without it a replayed
    // webhook pays an affiliate twice for one sale, and nothing complains.
    //
    // Partial on type:'accrual' so the clawback/adjust rows an order may legitimately
    // accumulate are excluded. `order: { $type: 'objectId' }` mirrors the KarmaLedger
    // earn-once guard. Declared ONLY here (never on the schema): autoIndex is on
    // outside prod, so a schema declaration would build this key under its generated
    // name and the named creation below would then be rejected — aborting the whole
    // pass, exactly as happened to Spin-to-Win.
    await db.collection('affiliatecommissions').createIndex(
      { order: 1, type: 1 },
      {
        name: 'unique_accrual_per_order',
        unique: true,
        partialFilterExpression: { type: 'accrual', order: { $type: 'objectId' } },
        background: true
      }
    );
    // ⚠️ NOT redundant with the guard above, and must not be "cleaned up".
    // The planner will not use a partial index unless it can PROVE the query is
    // contained by the filter, and it does not infer that from an equality predicate
    // against a `$type` clause. So find({ order, type:'accrual' }) — the clawback
    // lookup, run on every refund — would COLLSCAN without this plain index. Same
    // trap that cost 59,638 scanned docs per cart read and an Atlas alert.
    await db.collection('affiliatecommissions').createIndex(
      { order: 1 },
      { background: true }
    );
    // The payout batch's claim predicate and the payable-balance aggregate.
    await db.collection('affiliatecommissions').createIndex(
      { affiliate: 1, status: 1, createdAt: -1 },
      { background: true }
    );
    // The affiliate's own ledger page, which has NO status filter. Measured, not
    // assumed: with only the index above, `status` sits between the equality and the
    // sort key, so the sort cannot be served and Mongo walks every key for that
    // affiliate before sorting — 100 keys examined to return 26, growing linearly and
    // worst for the busiest affiliates.
    await db.collection('affiliatecommissions').createIndex(
      { affiliate: 1, createdAt: -1 },
      { background: true }
    );
    // The nightly maturation sweep: pending rows whose return window has closed.
    // NOT a TTL, and it must never become one — an expired commission has to stop
    // being PAYABLE, not be deleted; deleting it would erase the record of a
    // clawback and unbalance the ledger.
    await db.collection('affiliatecommissions').createIndex(
      { status: 1, maturesAt: 1 },
      { background: true }
    );
    // Payout detail: which rows did this batch pay?
    await db.collection('affiliatecommissions').createIndex(
      { payout: 1 },
      { background: true }
    );
    console.log('✓ AffiliateCommission indexes confirmed');

    // MONEY-CRITICAL: one bank reference, one payout. Catches an admin recording the
    // same UTR against two batches — i.e. booking one transfer as two payments.
    // Partial on $type:'string' so the many drafts with no reference yet do not all
    // collide on null (same construction as payments.gatewayPaymentId). Declared only
    // here, for the same naming reason as the accrual guard above.
    await db.collection('affiliatepayouts').createIndex(
      { reference: 1 },
      {
        name: 'unique_payout_reference',
        unique: true,
        partialFilterExpression: { reference: { $type: 'string' } },
        background: true
      }
    );
    await db.collection('affiliatepayouts').createIndex(
      { affiliate: 1, createdAt: -1 },
      { background: true }
    );
    await db.collection('affiliatepayouts').createIndex(
      { status: 1, createdAt: -1 },
      { background: true }
    );
    // The admin Payouts list's sorts — see models/AffiliatePayout.js.
    await db.collection('affiliatepayouts').createIndex({ createdAt: -1, _id: -1 }, { name: 'payout_newest', background: true });
    await db.collection('affiliatepayouts').createIndex({ netPaise: -1, _id: -1 }, { name: 'payout_amount', background: true });
    await db.collection('affiliatepayouts').createIndex({ status: 1, createdAt: -1, _id: -1 }, { name: 'payout_status_newest', background: true });
    await db.collection('affiliatepayouts').createIndex({ status: 1, netPaise: -1, _id: -1 }, { name: 'payout_status_amount', background: true });
    console.log('✓ AffiliatePayout indexes confirmed');

    // Affiliate: the code is the lookup key for BOTH the coupon path and the `?ref=`
    // link, so it is on the order-creation hot path. Unique because two affiliates
    // sharing a code would make "who gets paid" ambiguous — and the service's
    // findByCode pre-check is a TOCTOU that concurrent approvals can slip past.
    //
    // SPARSE, and that is load-bearing: a code is minted at APPROVAL, so every pending
    // application has no `code` path at all. A non-sparse unique index would index each
    // of those as null and reject the second applicant with a duplicate-key error.
    await db.collection('affiliates').createIndex(
      { code: 1 },
      { unique: true, sparse: true, background: true }
    );
    // One affiliate profile per customer account. Sparse: an application from someone
    // without an account has `user: null`, and many such rows must coexist.
    await db.collection('affiliates').createIndex(
      { user: 1 },
      { unique: true, sparse: true, background: true }
    );
    await db.collection('affiliates').createIndex(
      { status: 1, createdAt: -1 },
      { background: true }
    );
    // The dedup key behind affiliateService.apply's "have you already applied?" lookup,
    // which is a TOCTOU on its own — two simultaneous submissions both read "no row".
    // Unique is what actually stops a duplicate applicant. Always present (required on
    // the schema), so a plain unique index is correct here.
    await db.collection('affiliates').createIndex(
      { email: 1 },
      { unique: true, background: true }
    );
    // Pricing-path lookup: which affiliate owns the coupon that just priced this cart?
    // Sparse — only the small minority of coupons owned by an affiliate carry it.
    await db.collection('coupons').createIndex(
      { affiliate: 1 },
      { sparse: true, background: true }
    );
    /*
      Attribution reporting on the ORDERS collection: this affiliate's orders, newest first.

      ⚠️ PARTIAL, not sparse. A compound SPARSE index omits a document only if it is
      missing EVERY indexed key, and `createdAt` is on every order — so the sparse form
      indexed the whole collection while claiming to index only referred orders. Measured
      on 3,000 orders at 5% referred: 49,152 bytes sparse vs 20,480 partial.

      `$exists` is safe in this partial filter where `$type` would not be: the planner can
      prove an equality on a non-null value is contained by it, so the query still uses
      the index (verified with explain: 1 key examined). Same construction as
      spin_reward_fulfilment above; the trap documented on Order.sessionId is `$type`.

      The earlier sparse index is dropped first — MongoDB refuses to recreate an existing
      index NAME with different options, and that failure would abort this whole pass.
    */
    await db.collection('orders')
      .dropIndex('affiliate.affiliate_1_createdAt_-1')
      .then(() => console.log('✓ Dropped superseded sparse affiliate attribution index'))
      .catch((err) => {
        const benign = [26, 27].includes(err?.code)
          || /index not found|ns not found/i.test(err?.message || '');
        if (!benign) throw err;
      });
    await db.collection('orders').createIndex(
      { 'affiliate.affiliate': 1, createdAt: -1 },
      {
        name: 'affiliate_attribution',
        partialFilterExpression: { 'affiliate.affiliate': { $exists: true } },
        background: true
      }
    );
    console.log('✓ Affiliate indexes confirmed');

    // Roav Points (services/incentives/). Same names and options as the schemas.
    // MONEY-CRITICAL: `incentive_ledger_key` is what makes the ledger idempotent —
    // a retried sweep inserts each earn/reversal row at most once.
    await db.collection('incentiveledgerentries').createIndex({ key: 1 }, { unique: true, name: 'incentive_ledger_key', background: true });
    await db.collection('incentiveledgerentries').createIndex({ month: 1, earnerKey: 1, _id: 1 }, { name: 'incentive_ledger_month_earner', background: true });
    await db.collection('incentiveledgerentries').createIndex({ order: 1, type: 1 }, { name: 'incentive_ledger_order', background: true });
    // All-entries list (services/incentives/entries.js): keyset on eventAt, optionally per person.
    await db.collection('incentiveledgerentries').createIndex({ eventAt: -1, _id: -1 }, { name: 'incentive_ledger_event', background: true });
    await db.collection('incentiveledgerentries').createIndex({ earnerKey: 1, eventAt: -1, _id: -1 }, { name: 'incentive_ledger_earner_event', background: true });
    await db.collection('incentiverulesets').createIndex({ version: 1 }, { unique: true, name: 'incentive_rules_version', background: true });
    await db.collection('incentiverulesets').createIndex({ effectiveFrom: -1, version: -1 }, { name: 'incentive_rules_effective', background: true });
    await db.collection('incentivemonths').createIndex({ month: 1 }, { unique: true, name: 'incentive_month_unique', background: true });
    await db.collection('incentiveorderflags').createIndex({ order: 1 }, { unique: true, name: 'incentive_flag_order', background: true });
    // Google review bonus (models/GoogleReviewSubmission.js). The dup index is what
    // decides when the same screenshot / customer / order is sent twice at once.
    const googleReviews = db.collection('googlereviewsubmissions');
    await googleReviews.createIndex({ dupKeys: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'google_review_dup_active', background: true });
    await googleReviews.createIndex({ submittedBy: 1, submitId: 1 }, { unique: true, name: 'google_review_submit_once', background: true });
    await googleReviews.createIndex({ submittedBy: 1, _id: -1 }, { name: 'google_review_by_person', background: true });
    await googleReviews.createIndex({ status: 1, _id: -1 }, { name: 'google_review_status', background: true });
    console.log('✓ Roav Points indexes confirmed');

    // Anonymous staff survey (models/SurveyResponse.js) — same name and options as the
    // schema. The unique index IS the one-reply-per-phone rule; without it a double
    // submit would store twice.
    await db.collection('surveyresponses').createIndex(
      { survey: 1, deviceHash: 1 },
      { unique: true, name: 'survey_device_unique', background: true }
    );
    console.log('✓ SurveyResponse indexes confirmed');

    return { ok: true, error: null };
  } catch (err) {
    // Log but never crash the server over index verification.
    //
    // ⚠️ This catch is around the WHOLE pass, so the first failure silently skips every
    // index after it. That is how the Spin-to-Win indexes came to be missing entirely:
    // `spinresults.order` was declared both on the schema (`unique: true`, built by
    // autoIndex as `order_1`) and here under a different name, MongoDB rejected the
    // second, and everything below it — including the orders partial index — never ran.
    //
    // tests/indexDrift.test.js now runs this whole function against a real MongoDB with
    // the schema indexes already built, so any new name collision fails CI instead of
    // going quiet. Do NOT declare an index on a schema AND here; pick one place.
    console.error('✗ ensureCriticalIndexes error:', err.message);
    // Returned rather than thrown: the only caller is a fire-and-forget listener on
    // `connected`, so throwing here would surface as an unhandled rejection instead of
    // a crash we could act on. The return value is what the drift guard asserts.
    return { ok: false, error: err };
  }
}

// Export connection function and helper functions
export { connectWithRetry, mongoose, preFlightIPCheck, categorizeSSLError, logConnectionDiagnostics };
