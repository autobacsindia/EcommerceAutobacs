import mongoose from 'mongoose';

/**
 * A GTM quotation — what the customer is offered BEFORE anything is an order.
 *
 * Quotation-first selling (services/salesQuotationService.js):
 *   open      → shared with the customer as a PDF; editable (each edit bumps
 *               `version` and keeps the previous lines in `revisions`)
 *   accepted  → the customer agreed: an Order was created from these exact lines
 *               (`order`), and payment is requested on that order. Still editable
 *               while nothing is paid: the edit cancels the unpaid order and its
 *               links and re-opens the quotation for the customer to accept again
 *               (salesQuotationService.updateQuotation)
 *   cancelled → withdrawn; kept for the record
 *
 * Nothing here is money owed: a quotation never appears in Orders, reports,
 * revenue or the team work lists. Lines are priced by the same server code that
 * prices a sales order (catalogue lines from the catalogue, offer ≤ list; custom
 * lines named and priced by the seller), so accepting one cannot change a price.
 */
const LineSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: undefined },
    variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
    variantLabel: { type: String, default: null },
    custom: { type: Boolean, default: undefined },
    name: { type: String, required: true },
    image: { type: String, default: '' },
    quantity: { type: Number, required: true, min: 1 },
    price: { type: Number, required: true }, // what the customer pays per unit
    listPrice: { type: Number, default: null }, // catalogue price, only when marked down
  },
  { _id: true }
);

/**
 * A percentage off the whole quotation (utils/quoteDiscount.js). The seller sets
 * `percent` + `reason`; `amount` is computed on the server from the lines and is
 * what `totalAmount` is net of. `by`/`byName`/`at` = who set it — staff-only.
 */
const DiscountSchema = new mongoose.Schema(
  {
    percent: { type: Number, required: true },
    amount: { type: Number, required: true }, // rupees, whole
    reason: { type: String, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    byName: { type: String, default: '' },
    at: { type: Date, required: true },
  },
  { _id: false }
);

/**
 * "Above 10%: prior approval mandatory" (utils/discountApproval.js). Holds only for
 * the prices it was given on: `priceKey` fingerprints the lines, discount and total
 * at request time; a price change makes the key differ and a fresh approval due.
 * `percent` is the deeper of the line / total discount vs the website price.
 * Copied onto the order at accept (Order.discountApproval) for the incentive engine.
 */
const DiscountApprovalSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ['pending', 'approved', 'rejected'], required: true },
    priceKey: { type: String, required: true },
    version: { type: Number, required: true }, // the quotation version asked about
    percent: { type: Number, required: true },
    maxLinePercent: { type: Number, default: 0 },
    totalPercent: { type: Number, default: 0 },
    totalAmount: { type: Number, required: true },
    reason: { type: String, required: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    requestedByName: { type: String, default: '' },
    requestedAt: { type: Date, required: true },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: undefined },
    decidedByName: { type: String, default: undefined },
    decidedRole: { type: String, enum: ['admin', 'head'], default: undefined },
    decidedAt: { type: Date, default: undefined },
    note: { type: String, default: undefined },
  },
  { _id: false }
);

const AddressSchema = new mongoose.Schema(
  {
    fullName: String,
    phone: String,
    houseNumber: String, // optional: quotations made before the rule have none
    landmark: String,
    addressLine1: String,
    addressLine2: String,
    city: String,
    state: String,
    postalCode: String,
    country: { type: String, default: 'India' },
  },
  { _id: false }
);

/**
 * B2B / B2C (utils/salesType.js). Same shape as Order.buyer: `enterprise` = B2B,
 * with the company's legal name, GSTIN and bill-to (validated by
 * services/buyerService.js resolveBuyer). Absent on older quotations = B2C.
 */
const BuyerSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ['individual', 'enterprise'], required: true },
    legalName: String,
    gstin: String,
    stateCode: String,
    billingAddress: {
      addressLine1: String,
      addressLine2: String,
      city: String,
      state: String,
      stateCode: String,
      postalCode: String,
      country: String,
      phone: String,
    },
  },
  { _id: false }
);

/**
 * "On-order": an item that is coming later, sold as a pre-order (services/onOrderService.js).
 * Procurement and then Accounts approve THIS version; any edit removes the whole block, so
 * an approval can never cover other prices. `token` is the secret in the customer's link and
 * exists only once both have approved.
 */
const OnOrderStepSchema = new mongoose.Schema(
  {
    decision: { type: String, enum: ['approved', 'rejected'], required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    byName: { type: String, default: '' },
    at: { type: Date, required: true },
    note: { type: String, default: '' },
  },
  { _id: false }
);
const OnOrderSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ['procurement', 'accounts', 'approved', 'rejected'], required: true },
    version: { type: Number, required: true },
    expectedBy: { type: Date, required: true },
    note: { type: String, default: '' },
    sentAt: { type: Date, required: true },
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    sentByName: { type: String, default: '' },
    procurement: { type: OnOrderStepSchema, default: undefined },
    accounts: { type: OnOrderStepSchema, default: undefined },
    token: { type: String, default: undefined },
  },
  { _id: false }
);

const SalesQuotationSchema = new mongoose.Schema(
  {
    number: { type: String, required: true },
    version: { type: Number, default: 1 },
    status: { type: String, enum: ['open', 'accepted', 'cancelled'], default: 'open' },

    customer: {
      name: { type: String, required: true },
      email: { type: String, default: '' }, // optional — a phone-only customer has none
      phone: { type: String, required: true },
      // Optional second number to call. Contact only — never a lookup key.
      alternatePhone: { type: String, default: '' },
      // Customer agreed to order updates on WhatsApp (asked by staff). Absent on
      // quotations made before the box existed → their orders get no WhatsApp.
      whatsappOptIn: { type: Boolean, default: undefined },
    },
    shippingAddress: { type: AddressSchema, required: true },
    items: { type: [LineSchema], default: [] },
    subtotal: { type: Number, required: true }, // Σ lines, before the discount
    discount: { type: DiscountSchema, default: undefined },
    totalAmount: { type: Number, required: true }, // subtotal − discount.amount
    // Absent when the discount is 10% or less (nothing to approve) or never asked.
    discountApproval: { type: DiscountApprovalSchema, default: undefined },
    onOrder: { type: OnOrderSchema, default: undefined },
    buyer: { type: BuyerSchema, default: undefined },
    notes: { type: String, default: '' },

    // Null only on a Carkart request nobody has taken yet (`partner` below).
    salesUser: {
      type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null,
      required: [function needsSeller() { return !this.partner?.account; }, 'A quotation needs a seller'],
    },
    salesRep: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesRep', default: null },
    validUntil: { type: Date, required: true },
    // Stamped by the nightly expiry job (salesQuotationService.expireStaleQuotations)
    // once an OPEN quotation passes validUntil; cleared by an edit, which restarts
    // validity. Never set on accepted / cancelled ones. Status stays 'open' on
    // purpose so the quotation remains editable.
    expiredAt: { type: Date, default: undefined },

    // Previous versions, oldest first — what the customer was shown before an edit.
    // `order` is set when that version had been accepted: the unpaid order the edit
    // cancelled.
    revisions: [{
      _id: false,
      version: Number,
      items: [LineSchema],
      subtotal: Number,
      discount: { type: DiscountSchema, default: undefined },
      totalAmount: Number,
      savedAt: Date,
      savedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      savedByName: String,
      order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: undefined },
    }],

    // "On hold — customer thinking" (utils/salesHold.js): still open, just parked
    // until the follow-up date. Absent when not on hold.
    hold: {
      type: new mongoose.Schema({
        since: Date,
        until: { type: Date, required: true },
        note: { type: String, default: '' },
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        byName: String,
      }, { _id: false }),
      default: undefined,
    },

    // Made from a lead (services/leadQuoteService.js): which one, set once at create.
    // `kind` 'lead' = models/Lead.js (website / GTM leads), 'meta' = models/MetaLead.js.
    // `name` = the lead's name then, for "From lead: …" without a read. Absent = no lead.
    lead: {
      type: new mongoose.Schema({
        kind: { type: String, enum: ['lead', 'meta'], required: true },
        id: { type: mongoose.Schema.Types.ObjectId, required: true },
        name: { type: String, default: '' },
      }, { _id: false }),
      default: undefined,
    },

    // Sent by a bulk buyer from the Partner app's Carkart shop
    // (services/partnerQuotationService.js). The buyer sees a version only once a
    // seller has shared it: `sharedVersion`. Absent on every other quotation.
    partner: {
      type: new mongoose.Schema({
        account: { type: mongoose.Schema.Types.ObjectId, ref: 'SupplierAccount', required: true },
        // The app's own id for this "send order" tap: the same key is one quotation.
        clientKey: { type: String, required: true, maxlength: 64 },
        companyName: { type: String, default: '', maxlength: 120 },
        note: { type: String, default: '', maxlength: 1000 }, // the buyer's own words, never edited
        cartRev: { type: Number, default: null },
        requestedAt: { type: Date, required: true },
        sharedVersion: { type: Number, default: null },
        sharedAt: { type: Date, default: null },
        sharedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        sharedByName: { type: String, default: '' },
      }, { _id: false }),
      default: undefined,
    },

    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
    acceptedAt: { type: Date, default: null },
    acceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

SalesQuotationSchema.index({ number: 1 }, { unique: true, name: 'quotation_number' });
// "My quotations" (newest first, keyset on _id) and the head's team view.
SalesQuotationSchema.index({ salesUser: 1, _id: -1 }, { name: 'quotation_seller_recent' });
SalesQuotationSchema.index({ status: 1, _id: -1 }, { name: 'quotation_status_recent' });
// A lead's quotations (leadQuoteService.quotesForLead). Only quotations made from a
// lead are in it. autoIndex is off in prod: build it after deploy (audit-index-drift).
SalesQuotationSchema.index(
  { 'lead.id': 1, _id: -1 },
  { name: 'quotation_lead', partialFilterExpression: { 'lead.id': { $type: 'objectId' } } }
);
// One quotation ↔ one order, found from the order side.
SalesQuotationSchema.index(
  { order: 1 },
  { unique: true, name: 'quotation_order', partialFilterExpression: { order: { $type: 'objectId' } } }
);

// One quotation per "send order" tap, and a buyer's own list. Also built by
// config/db.js ensureCriticalIndexes, because the double-send guard depends on it.
SalesQuotationSchema.index(
  { 'partner.account': 1, 'partner.clientKey': 1 },
  { unique: true, name: 'quotation_partner_key', partialFilterExpression: { 'partner.account': { $type: 'objectId' } } }
);

export default mongoose.models.SalesQuotation || mongoose.model('SalesQuotation', SalesQuotationSchema);
