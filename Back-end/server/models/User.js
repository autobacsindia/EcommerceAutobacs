import mongoose from "mongoose";
import { STAFF_TEAM_VALUES } from "../config/staff.js";
import { BUYER_TYPE_VALUES } from "../config/buyer.js";

const AddressSchema = new mongoose.Schema({
  fullName: { type: String, required: true },
  phone: { type: String, required: true },
  // House / flat / building no. and landmark (utils/deliveryAddress.js).
  // Optional in the schema: addresses saved before the rule have neither, and
  // checkout asks the customer to complete them before they are used.
  houseNumber: String,
  landmark: String,
  addressLine1: { type: String, required: true }, // Street / Area
  addressLine2: String,
  city: { type: String, required: true },
  state: { type: String, required: true },
  postalCode: { type: String, required: true },
  country: { type: String, default: "India" },
  isDefault: { type: Boolean, default: false },
  coordinates: {
    type: {
      type: String,
      enum: ["Point"]
    },
    coordinates: {
      type: [Number],
      validate: {
        validator: function(v) {
          // Allow empty array or undefined (optional coordinates)
          if (!v || v.length === 0) return true;
          // If provided, must be valid [longitude, latitude]
          return v.length === 2 && 
                 v[0] >= -180 && v[0] <= 180 && // longitude
                 v[1] >= -90 && v[1] <= 90;      // latitude
        },
        message: "Coordinates must be [longitude, latitude] with valid ranges"
      }
    }
  },
  placeId: { type: String },
  deliveryZone: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: "DeliveryZone" 
  }
}, { _id: false });

/**
 * Enterprise buyer details saved on an account for reuse at checkout.
 *
 * `state`/`stateCode` are DERIVED from the GSTIN (GST registration is per state)
 * and written by services/buyerService.js — they are never typed by the user, so
 * they cannot disagree with the GSTIN they sit beside.
 */
const BusinessProfileSchema = new mongoose.Schema({
  legalName: { type: String, required: true },
  gstin: { type: String, required: true },
  // Optional "doing business as" name (owner 2026-11-30). Display only — the
  // receipt uses legalName.
  tradeName: String,
  stateCode: String,
  billingAddress: {
    addressLine1: String,
    addressLine2: String,
    city: String,
    state: String,
    stateCode: String,
    postalCode: String,
    country: String,
    phone: String
  },
  updatedAt: Date
}, { _id: false });

const UserSchema = new mongoose.Schema({
  name: { type: String, required: true },
  // lowercase+trim: schema-level safety net so email uniqueness can't be bypassed
  // by case/whitespace variants at any call site (auth, offline order, social, imports). (DB-1)
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  // Not required for users migrated from WooCommerce (phpass hashes can't move to bcrypt);
  // those users are forced through password reset on first login (see mustResetPassword).
  passwordHash: { type: String, required: function () { return !this.migratedFromWp; } },
  // RETIRED 2027-01-02 (owner): a readable copy of a staff password is no longer kept.
  // Nothing writes or reads it; every password change removes it. It stays declared so
  // that removal works, until scripts/remove-staff-password-copies.js has run.
  staffPasswordView: { type: String, select: false },
  role: { type: String, enum: ["customer", "staff", "admin"], default: "customer" },

  // Internal team membership (config/staff.js). Present only on accounts that were
  // ever staff; `active` is the live switch. Deactivation also drops `role` back to
  // 'customer', so a former staff member keeps an ordinary shopping account and
  // nothing more. Kept (not deleted) so past actions stay attributable.
  staff: {
    type: new mongoose.Schema({
      team: { type: String, enum: STAFF_TEAM_VALUES, required: true },
      isHead: { type: Boolean, default: false },
      // GTM only (config/staff.js): 'lead' | 'executive' | 'support'. Unset = lead.
      subRole: { type: String, enum: ['lead', 'executive', 'support'], default: undefined },
      active: { type: Boolean, default: true },
      // GTM only: the Waplify inbox agent this person is (set by the admin / GTM head in
      // the team screen; services/rexa/chatOwnerService.js). Links WhatsApp chat owners
      // across the panel and Waplify. The name is a snapshot for display.
      waplifyAgentId: { type: String, default: undefined, maxlength: 100 },
      waplifyAgentName: { type: String, default: undefined, maxlength: 100 },
      addedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      addedAt: { type: Date, default: Date.now },
      deactivatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      deactivatedAt: { type: Date, default: null },
    }, { _id: false }),
    default: undefined,
  },

  /*
    Company accounts (config/staff.js): a staff login the company owns, created
    by an admin or team head with a username and password. `companyAccount`
    switches off every self-service way back in — forgot-password, Google
    sign-in — and makes removed access block the login itself. Its password
    is managed by the admin (or the team head for members): it is set when the
    account is created and changed only by them, never by the person.
  */
  username: { type: String, lowercase: true, trim: true, default: undefined },
  companyAccount: { type: Boolean, default: false },
  // Access switched off for now by HR or an admin (services/staffLoginAdmin.js): every
  // session ends and nobody signs in with it. Team, tasks and records stay as they are.
  loginPausedAt: { type: Date, default: undefined },

  // WooCommerce migration linkage (ADR-005)
  wpId: { type: Number, index: { unique: true, sparse: true } },
  migratedFromWp: { type: Boolean, default: false },
  mustResetPassword: { type: Boolean, default: false },
  addresses: [AddressSchema],

  /**
   * Saved enterprise (B2B) buyer details, so a repeat trade customer does not
   * retype a 15-character GSTIN on every order — which is where a typo enters
   * the receipt we email them.
   *
   * ⚠️ THIS IS A CONVENIENCE COPY, NOT A RECORD. Every order snapshots its own
   * `buyer` block at creation (see models/Order.js). Editing this profile must
   * never reach a historical order: orders are immutable financial records, and
   * a customer who changes their registered name this year did not change what
   * last year's receipt said.
   *
   * A sub-schema with `_id: false` rather than a nested path, so a leaf value
   * cannot materialise a phantom profile on every user document — the same
   * Mongoose footgun that put a fake return request on 1,521 orders.
   */
  businessProfile: { type: BusinessProfileSchema, default: undefined },

  /**
   * Business (B2B) or personal (B2C) ACCOUNT — owner, 2026-11-30.
   * Same values as Order.buyer.type (config/buyer.js): `enterprise` = B2B.
   * ABSENT = personal: every account created before this field is a personal one,
   * so readers must use services/customerTypeService.js accountTypeOf(), never
   * `user.buyerType === 'individual'`.
   *
   * Server-only: written by customerTypeService (sign-up answer, the customer
   * upgrading themself, accounts/admin switching). Pricing reads it from the
   * database on every quote and order — a client-sent type is never trusted.
   * A business account gets no website offers (coupons, festival offer, karma,
   * ₹0-delivery offer). Catalogue sale prices still apply.
   */
  buyerType: { type: String, enum: BUYER_TYPE_VALUES, default: undefined },
  // True on a NEW Google/Facebook sign-up that has not answered "business or
  // personal?" yet; the website asks once after login, then $unsets it. Never set
  // on existing accounts, so nobody already registered is nagged.
  buyerTypePending: { type: Boolean, default: undefined },
  /**
   * Every change of type or company details: who, when, old → new, why.
   * Kept on the user (not only in AuditLog, which expires after 2 years)
   * because it is the record of why this customer stopped getting offers.
   * Capped at the newest 50 by customerTypeService ($slice).
   */
  buyerTypeChanges: {
    type: [new mongoose.Schema({
      at: { type: Date, required: true },
      by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      byName: String,
      source: { type: String, enum: ["signup", "customer", "accounts"], required: true },
      from: { type: String, enum: BUYER_TYPE_VALUES },
      to: { type: String, enum: BUYER_TYPE_VALUES, required: true },
      reason: String,
      // Company details before/after, when they changed. Copies, never live refs.
      before: { legalName: String, tradeName: String, gstin: String },
      after: { legalName: String, tradeName: String, gstin: String },
    }, { _id: false })],
    default: undefined,
  },
  
  // Email verification fields
  isVerified: { type: Boolean, default: false },
  verificationToken: String,
  verificationTokenExpire: Date,
  verifiedAt: Date,
  // One-time guard: set when the welcome email is sent (on first verification).
  // No default, so `{ $exists: false }` cleanly claims the send exactly once.
  welcomeEmailSentAt: Date,
  
  // Password reset fields
  resetPasswordToken: String,
  resetPasswordExpire: Date,
  resetPasswordUsed: { type: Boolean, default: false },
  
  // Refresh token fields for session management
  refreshTokens: [{
    token: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    deviceInfo: String,
    ipAddress: String,
    createdAt: { type: Date, default: Date.now }
  }],
  
  // Session versioning for instant "logout from all devices"
  // Increment this to invalidate ALL sessions immediately
  sessionVersion: { type: Number, default: 0, index: true },

  // Sign in with Apple (services/auth/appleSignIn.js): Apple's stable account id
  // ("sub"). Unique among accounts that have one (partial index below).
  appleSub: { type: String, default: undefined },
  // Set only on the customer record a Carkart buyer's orders belong to
  // (services/supplierPortal/shop/buyerUser.js). Written once by the server; it is
  // how that record is told apart from a real person's account.
  partnerAccount: { type: mongoose.Schema.Types.ObjectId, ref: "SupplierAccount", default: undefined },
  // Set when the customer deleted their account from the app
  // (services/account/accountDeletionService.js). The row stays, anonymised, so
  // orders keep pointing at something; it can never sign in again.
  deletedAt: { type: Date, default: undefined },
  
  // Fine-grained token invalidation (for incident response)
  // All tokens issued before this timestamp are invalid
  tokenInvalidBefore: { type: Date, default: null },
  
  // Security audit fields
  lastLoginAt: Date,
  lastLoginIp: String,
  loginAttempts: [{
    timestamp: { type: Date, default: Date.now },
    ipAddress: String,
    success: Boolean,
    userAgent: String
  }],
  
  // Admin session context binding (IP + UA hash)
  // Helps detect token theft across different environments
  lastAdminIPHash: String,  // SHA256 hash of last admin request IP
  lastAdminUAHash: String,  // SHA256 hash of last admin request User-Agent

  // Profile avatar
  avatar: {
    url:       { type: String, default: '' },  // Cloudinary secure_url
    public_id: { type: String, default: '' },  // Cloudinary public_id (for deletion)
  },

  // "My profile" details a staff member or admin fills in about themselves
  // (utils/profileUpdate.js is the only writer). Personal data: shown to the
  // person on their own profile page, never in a list or a log.
  profile: {
    type: new mongoose.Schema({
      jobTitle: { type: String, trim: true, maxlength: 60 },
      dateOfBirth: { type: Date },
      emergencyContact: {
        type: new mongoose.Schema({
          name: { type: String, trim: true, maxlength: 60 },
          phone: { type: String, trim: true, maxlength: 20 },
        }, { _id: false }),
        default: undefined,
      },
      bio: { type: String, trim: true, maxlength: 200 },
    }, { _id: false }),
    default: undefined,
  },

  // Karma loyalty points — denormalised running balance (source of truth is KarmaLedger).
  // Separate from `wallet` (refund store credit): karma is earned on delivery and spent at
  // checkout. Mutated only via guarded atomic $inc alongside a KarmaLedger entry.
  karmaPoints: { type: Number, default: 0, min: 0 },

  // Store Credits / Wallet
  wallet: {
    balance: { type: Number, default: 0 },
    transactions: [{
      type: { type: String, enum: ['credit', 'debit'], required: true },
      amount: { type: Number, required: true },
      description: String,
      referenceId: { type: mongoose.Schema.Types.ObjectId }, // ReturnRequest ID or Order ID
      referenceModel: { type: String, enum: ['ReturnRequest', 'Order'] },
      expiryDate: Date,
      createdAt: { type: Date, default: Date.now }
    }]
  },

  // Guest checkout fields
  isGuest: { type: Boolean, default: false, index: true },
  magicLinkToken: String,
  magicLinkExpires: Date,
  claimedOrders: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Order'
  }],
  
  // Phone number field (optional, for OTP/guest checkout)
  phone: String,
  // Optional second number a salesperson recorded (team panel). Contact only:
  // never used for login, OTP, lookup or de-duplication — and not indexed.
  alternatePhone: String,

  // Purchase denormalization (drives the CRM "already a customer" tag + dormant
  // filtering). Updated when an order first reaches a paid status; source of
  // truth remains the Order collection. `paidOrderCount === 0` ⇒ dormant lead.
  hasPurchased: { type: Boolean, default: false, index: true },
  firstPurchaseAt: { type: Date, default: null },
  lastOrderAt: { type: Date, default: null },
  paidOrderCount: { type: Number, default: 0 },

  // Sales CRM staffing. `isSalesRep` = this account can own / be assigned leads
  // and appears in the leaderboard. Reps operate as admins for now (no separate
  // role); this flag is the single seam that a future sales/ops role split
  // widens — always gate assignability via utils/salesReps.js isSalesRep(). See
  // ADR-006. `salesTarget` = monthly conversion target (count) for reporting.
  isSalesRep: { type: Boolean, default: false, index: true },
  salesTarget: { type: Number, default: 0 },
  // Net lifetime value in PAISE (integer — avoids float drift; Order.totalAmount
  // is in rupees, so store Math.round(totalAmount * 100)). Incremented at each
  // first-paid transition; will be DECREMENTED once refunds/returns are wired
  // (net LTV), with a reconcile job to correct drift. See ADR-006.
  totalSpentPaise: { type: Number, default: 0 }
}, { timestamps: true });

// Always strip sensitive fields from any JSON serialization of a User document.
// This is a defence-in-depth backstop — any route that accidentally calls
// res.json(user) without an explicit .select() will still never expose these values.
UserSchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.passwordHash;
    delete ret.staffPasswordView;
    delete ret.verificationToken;
    delete ret.resetPasswordToken;
    delete ret.refreshTokens;
    return ret;
  }
});

// CRITICAL: Explicit index on email (used on every login, forgot password, auth check)
// unique: true in schema is good, but explicit index ensures it's created
UserSchema.index({ email: 1 }, { unique: true });

// Refresh token lookup — called on every authenticated request that needs token rotation.
// Without this, findUserByRefreshToken() does a full collection scan across all users'
// refreshTokens subdocuments.
// Declared retroactively from $indexStats (2026-08-21): these were hand-built in
// production and existed in NO schema, so `audit-index-drift` reported them as EXTRA
// forever and `--allow-drop` would have deleted indexes that real traffic depends on.
// The ops counts below are measured over a 162h window, not assumed.
UserSchema.index({ role: 1 }); // 741 ops — admin/role filtering
// Company-account logins (config/staff.js). Partial: only company accounts have a username.
UserSchema.index(
  { username: 1 },
  { name: 'username_unique', unique: true, partialFilterExpression: { username: { $type: 'string' } } }
);

// Past members (services/staffPastMemberService.js): one team's former staff, latest
// leaver first. Partial on removed access, so shoppers and current staff add no
// entries. An equality on `false`, not `$ne: true` (a partial filter rejects $ne).
// Also built by config/db.js ensureCriticalIndexes under the same name.
UserSchema.index(
  { 'staff.team': 1, 'staff.deactivatedAt': -1, _id: -1 },
  { name: 'staff_past_members', partialFilterExpression: { 'staff.active': false } }
);

UserSchema.index({ 'refreshTokens.token': 1 });

// Sign in with Apple lookup. Partial on a string, so the many accounts without an
// Apple id add no entries and do not collide. `$type`, never `$ne` (rejected in a
// partial filter). Also built by config/db.js ensureCriticalIndexes.
UserSchema.index(
  { appleSub: 1 },
  { name: 'apple_sub_unique', unique: true, partialFilterExpression: { appleSub: { $type: 'string' } } }
);

export default mongoose.model("User", UserSchema);