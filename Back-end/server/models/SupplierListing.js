import mongoose from 'mongoose';
import {
  SUPPLIER_AVAILABILITY, GST_RATES, MAX_LISTING_IMAGES, MAX_COST_PAISE, MAX_STOCK_QTY, MAX_VARIANTS, MAX_FITMENT_ROWS,
} from '../config/supplierPortal.js';

/**
 * One product as a SUPPLIER offers it — their own words, photos, cost and stock.
 *
 * THE SAFETY LINE: this record is never read by any public/customer code path.
 * It reaches the storefront only through procurement approval, which creates or
 * updates a `Product` (services/... procurement side). The supplier's cost lives
 * ONLY here and in SupplierPriceReview — never on `Product` — so no product API,
 * cache entry or Atlas Search index can ever carry it.
 *
 * Status
 *   draft             → being written by the supplier; procurement does not see it.
 *   submitted         → waiting for procurement.
 *   changes_requested → procurement asked for a fix (reviewNote); supplier edits + resubmits.
 *   live              → approved; `productId` is the live product.
 *   rejected          → final.
 *   withdrawn         → supplier stopped selling it (a live product's stock goes 'out').
 *
 * `rev` is bumped on EVERY supplier edit. Procurement approval must name the rev
 * it reviewed (compare-and-set), so a supplier edit made while procurement was
 * looking can never be approved unseen.
 */
export const LISTING_STATUS = Object.freeze({
  DRAFT: 'draft',
  SUBMITTED: 'submitted',
  CHANGES_REQUESTED: 'changes_requested',
  LIVE: 'live',
  REJECTED: 'rejected',
  WITHDRAWN: 'withdrawn',
});
export const LISTING_STATUS_VALUES = Object.freeze(Object.values(LISTING_STATUS));

const ImageSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, maxlength: 300 }, // private storage key
    // Which store holds it (see SupplierAccount DocFileSchema). Missing = cloudinary.
    provider: { type: String, enum: ['r2', 'cloudinary'] },
    contentType: { type: String, default: '', maxlength: 80 },
  },
  { _id: false }
);

const SpecSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true, maxlength: 60 },
    value: { type: String, required: true, trim: true, maxlength: 200 },
  },
  { _id: false }
);

const intField = (max, extra = {}) => ({ type: Number, default: null, min: 0, max, validate: (v) => v === null || Number.isInteger(v), ...extra });

// "Fits Hyundai Creta 2020–2024". Free-text `fits` stays for anything this cannot say.
const FitmentSchema = new mongoose.Schema(
  {
    make: { type: String, required: true, trim: true, maxlength: 40 },
    model: { type: String, default: '', trim: true, maxlength: 60 },
    yearFrom: intField(2100),
    yearTo: intField(2100),
  },
  { _id: false }
);

// A size / colour / pack of the same product, each with its own code and stock.
// `qty` changes ONLY through a stock move (SupplierStockMove), never a content edit.
const VariantSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  sku: { type: String, default: '', trim: true, maxlength: 60 },
  barcode: { type: String, default: '', trim: true, maxlength: 20 },
  // null = same as the product's cost.
  costPaise: { type: Number, default: null, min: 1, max: MAX_COST_PAISE, validate: (v) => v === null || Number.isInteger(v) },
  qty: { type: Number, default: 0, min: 0, max: MAX_STOCK_QTY, validate: Number.isInteger },
});

const SupplierListingSchema = new mongoose.Schema(
  {
    supplierAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierAccount', required: true },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', default: null },

    status: { type: String, enum: LISTING_STATUS_VALUES, default: LISTING_STATUS.DRAFT },
    rev: { type: Number, default: 0 },

    // What the supplier wrote.
    title: { type: String, required: true, trim: true, maxlength: 200 },
    brand: { type: String, default: '', trim: true, maxlength: 80 },
    partNumber: { type: String, default: '', trim: true, maxlength: 80 },
    description: { type: String, default: '', trim: true, maxlength: 4000 },
    fits: { type: String, default: '', trim: true, maxlength: 500 }, // "Creta 2020+, Seltos"
    categoryHint: { type: String, default: '', trim: true, maxlength: 80 },
    specs: { type: [SpecSchema], default: [], validate: (v) => v.length <= 30 },
    images: { type: [ImageSchema], default: [], validate: (v) => v.length <= MAX_LISTING_IMAGES },

    // The supplier's own product record (their inventory). None of it reaches a
    // Product except through procurement approval.
    sku: { type: String, default: '', trim: true, maxlength: 60 },
    // Lower-cased sku, set only when there is one: unique per supplier (index below).
    skuKey: { type: String, default: undefined },
    barcode: { type: String, default: '', trim: true, maxlength: 20 },
    hsnCode: { type: String, default: '', trim: true, maxlength: 8 },
    mrpPaise: intField(MAX_COST_PAISE),
    warrantyMonths: intField(120),
    warrantyNote: { type: String, default: '', trim: true, maxlength: 200 },
    weightGrams: intField(1_000_000),
    lengthMm: intField(10_000),
    widthMm: intField(10_000),
    heightMm: intField(10_000),
    fitment: { type: [FitmentSchema], default: [], validate: (v) => v.length <= MAX_FITMENT_ROWS },
    variants: { type: [VariantSchema], default: [], validate: (v) => v.length <= MAX_VARIANTS },

    // Supplier-side stock. With variants, the count lives on each variant.
    // trackStock turns on with the first stock move; qty is meaningless before.
    trackStock: { type: Boolean, default: false },
    qty: { type: Number, default: 0, min: 0, max: MAX_STOCK_QTY, validate: Number.isInteger },
    // Warn at or below this many (0 = no warning).
    lowStockAt: { type: Number, default: 0, min: 0, max: MAX_STOCK_QTY, validate: Number.isInteger },
    // Stock held at the supplier's OTHER godowns, per (godown, variant). The main
    // godown holds the rest (qty − these), so stock from before godowns existed
    // needs no move. Changed ONLY by a stock move, like qty. Zero rows are dropped.
    godownStock: {
      type: [new mongoose.Schema({
        godown: { type: mongoose.Schema.Types.ObjectId, required: true },
        variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
        qty: { type: Number, required: true, min: 1, max: MAX_STOCK_QTY, validate: Number.isInteger },
      }, { _id: false })],
      default: [],
    },
    // Every unit has its own serial number (models/SupplierSerial.js). Turned on
    // only while the product holds no stock, so count and serials always match.
    serialTracked: { type: Boolean, default: false },
    // Bumped by every stock move: a content edit that rewrites `variants` names it,
    // so it can never write back a stale variant qty. (Separate from `rev`, so a
    // stock move never invalidates a pending procurement approval.)
    stockRev: { type: Number, default: 0 },
    // Set when a stock move takes the count to or below lowStockAt (or to 0): the
    // Updates feed shows "running low" once per crossing, not on every edit.
    stockAlertAt: { type: Date, default: null },
    stockAlertState: { type: String, enum: ['low', 'out', null], default: null },

    // The supplier's own price per unit, WITHOUT GST, in whole paise.
    costPaise: { type: Number, required: true, min: 1, max: MAX_COST_PAISE, validate: Number.isInteger },
    gstPct: { type: Number, required: true, enum: GST_RATES },
    availability: { type: String, enum: SUPPLIER_AVAILABILITY, default: 'in' },
    availabilityAt: { type: Date, default: Date.now },
    dispatchDays: { type: Number, default: 2, min: 0, max: 60, validate: Number.isInteger },
    costChangedAt: { type: Date, default: null },

    // Set by procurement.
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    // This listing's availability drives Product.stock (one source per product in v1).
    drivesStock: { type: Boolean, default: false },
    submittedAt: { type: Date, default: null },
    reviewNote: { type: String, default: '', maxlength: 1000 },
    reviewedAt: { type: Date, default: null },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedByName: { type: String, default: '' },
    liveAt: { type: Date, default: null },
    // Supplier edited title/photos/specs after going live — procurement should look.
    editedSinceLive: { type: Boolean, default: false },
  },
  { timestamps: true }
);

// Supplier's own list, newest first — keyset on (updatedAt, _id). Every supplier
// query starts with supplierAccount: that IS the ownership filter.
SupplierListingSchema.index({ supplierAccount: 1, updatedAt: -1, _id: -1 }, { name: 'listing_owner_updated' });
// Procurement queue: by status, oldest submission first.
SupplierListingSchema.index({ status: 1, submittedAt: 1, _id: 1 }, { name: 'listing_status_submitted' });
// One listing per supplier per live product; also "who supplies this product".
SupplierListingSchema.index(
  { productId: 1, supplierAccount: 1 },
  { unique: true, name: 'listing_product_supplier', partialFilterExpression: { productId: { $type: 'objectId' } } }
);

// Procurement's "Supplier stock" list: tracked products only, newest change first.
SupplierListingSchema.index(
  { updatedAt: -1, _id: -1 },
  { name: 'listing_tracked_updated', partialFilterExpression: { trackStock: { $eq: true } } }
);

// A supplier's SKU is unique within their own records.
SupplierListingSchema.index(
  { supplierAccount: 1, skuKey: 1 },
  { unique: true, name: 'listing_owner_sku', partialFilterExpression: { skuKey: { $type: 'string' } } }
);

export default mongoose.models.SupplierListing || mongoose.model('SupplierListing', SupplierListingSchema);
