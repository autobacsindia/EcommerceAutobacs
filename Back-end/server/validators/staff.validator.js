/**
 * Staff access validation (express-validator). Pair each chain with `validateRequest`.
 *
 * Shape and bounds only. WHO may invite or remove whom is a capability rule and
 * lives in staffService, which sees the acting user.
 */

import { OFFLINE_METHODS } from '../config/offlineRefund.js';
import { body, param, query } from 'express-validator';
import mongoose from 'mongoose';
import { STAFF_TEAM_VALUES, STAFF_USERNAME_PATTERN, STAFF_USERNAME_HINT, GTM_SUB_ROLE_VALUES } from '../config/staff.js';
import { isCommonPassword, COMMON_PASSWORD_MESSAGE } from '../config/commonPasswords.js';
import { PARCEL_STEP_VALUES, MAX_STEP_NOTE } from '../utils/parcelSteps.js';
import { OVERDUE_REASON_CODES, MAX_OVERDUE_NOTE } from '../utils/parcelEta.js';
import { LIST_ETA } from '../utils/orderListFilters.js';
import { CARRIERS, MAX_CUSTOM_CARRIER_URL } from '../services/orderTrackingService.js';
import { ORDER_PAYMENTS } from '../utils/teamOrderPayment.js';
import { addressFieldRules } from '../utils/deliveryAddress.js';

/**
 * The "Delivery partner" dropdown: a known courier code, and for "Other" an optional
 * tracking page. Shape only here — the service resolves the code and refuses any
 * link that is not http(s) (orderTrackingService.safeHttpUrl), so the rule lives once.
 */
const deliveryPartnerFields = () => [
  body('courierCode').optional({ values: 'falsy' }).isString().trim().isIn(Object.keys(CARRIERS)).withMessage('Choose a delivery partner from the list'),
  body('courierUrl').optional({ values: 'falsy' }).isString().trim().isLength({ max: MAX_CUSTOM_CARRIER_URL }).withMessage('Tracking page link is too long'),
];


const isObjectId = (v) => mongoose.Types.ObjectId.isValid(v);

export const validateTeamQuery = [
  query('team').optional().isIn(STAFF_TEAM_VALUES).withMessage('Unknown team'),
];

export const validateStaffInvite = [
  body('name')
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('Name must be between 2 and 100 characters'),
  body('email')
    .trim()
    .isEmail()
    .withMessage('Enter a valid email address')
    .isLength({ max: 254 })
    .normalizeEmail({ gmail_remove_dots: false, gmail_remove_subaddress: false }),
  // The account is created from the invite, and User.phone is required.
  body('phone')
    .trim()
    .matches(/^(\+91[\s-]?)?[6-9]\d{9}$/)
    .withMessage('Enter a valid 10-digit Indian mobile number'),
  body('team').optional().isIn(STAFF_TEAM_VALUES).withMessage('Unknown team'),
  body('isHead').optional().isBoolean().withMessage('isHead must be true or false').toBoolean(),
];

export const validateInviteIdParam = [
  param('id').custom(isObjectId).withMessage('Invalid invite id'),
];

export const validateMemberIdParam = [
  param('id').custom(isObjectId).withMessage('Invalid member id'),
];

export const validateInviteToken = [
  query('token').isString().isLength({ min: 20, max: 200 }).withMessage('Invalid invite link'),
];

export const validateAcceptInvite = [
  body('token').isString().isLength({ min: 20, max: 200 }).withMessage('Invalid invite link'),
  body('password')
    .isLength({ min: 8, max: 72 })
    .withMessage('Password must be between 8 and 72 characters')
    .custom((value) => !isCommonPassword(value))
    .withMessage(COMMON_PASSWORD_MESSAGE),
];

// ── Company accounts ─────────────────────────────────────────────────────────

const newPassword = (field) => body(field)
  .isString()
  .isLength({ min: 8, max: 72 })
  .withMessage('Password must be between 8 and 72 characters')
  .custom((value) => !isCommonPassword(value))
  .withMessage(COMMON_PASSWORD_MESSAGE);

export const validateCompanyAccount = [
  body('name').trim().isLength({ min: 2, max: 100 }).withMessage('Name must be between 2 and 100 characters'),
  body('username')
    .isString()
    .trim()
    .toLowerCase()
    .matches(STAFF_USERNAME_PATTERN)
    .withMessage(`Username: ${STAFF_USERNAME_HINT}`),
  body('phone')
    .trim()
    .matches(/^(\+91[\s-]?)?[6-9]\d{9}$/)
    .withMessage('Enter a valid 10-digit Indian mobile number'),
  newPassword('password'),
  body('team').optional().isIn(STAFF_TEAM_VALUES).withMessage('Unknown team'),
  body('isHead').optional().isBoolean().withMessage('isHead must be true or false').toBoolean(),
  body('subRole').optional({ values: 'falsy' }).isIn(GTM_SUB_ROLE_VALUES).withMessage('Unknown role'),
];

export const validatePasswordReset = [
  param('id').custom(isObjectId).withMessage('Invalid member'),
  newPassword('password'),
];

export const validateOwnPasswordChange = [
  body('currentPassword').isString().isLength({ min: 1, max: 200 }).withMessage('Enter your current password'),
  newPassword('newPassword'),
];

// ── Sales panel ──────────────────────────────────────────────────────────────

export const validateSalesProductSearch = [
  query('q').isString().trim().isLength({ min: 2, max: 100 }).withMessage('Type at least 2 characters'),
];

export const validateCursorQuery = [
  query('cursor').optional().isString().isLength({ max: 200 }).withMessage('Invalid page cursor'),
];

/**
 * The paid-order list, optionally split by fulfilment stage ("Order processing"
 * vs "Delivered"). Absent means every paid order, which is what the list did
 * before the split — so an older client keeps working unchanged.
 */
// Search / filter / sort on the team order lists (utils/orderListFilters.js).
const listFilterQueries = [
  query('q').optional().isString().isLength({ max: 60 }).withMessage('Search is too long'),
  query('step').optional().isString().isLength({ max: 40 }).withMessage('Invalid stage'),
  query('source').optional().isIn(['website', 'sales']).withMessage('Invalid source'),
  query('sort').optional().isIn(['newest', 'oldest', 'amount_desc', 'amount_asc']).withMessage('Invalid sort'),
  query('eta').optional().isIn(LIST_ETA).withMessage('Invalid delivery date filter'),
  // Dates and amounts: a malformed value is ignored (utils/listQuery.js), so only the length is checked.
  ...['from', 'to', 'min', 'max'].map((n) => query(n).optional().isString().isLength({ max: 12 }).withMessage(`Invalid ${n}`)),
];

export const validatePaidOrdersQuery = [
  query('cursor').optional().isString().isLength({ max: 200 }).withMessage('Invalid page cursor'),
  query('stage').optional().isIn(['processing', 'delivered']).withMessage('Invalid stage'),
  query('payment').optional().isIn(ORDER_PAYMENTS).withMessage('Invalid payment filter'),
  ...listFilterQueries,
];

/** The export: `match=list` takes the paid-order list's own filters; its dates are checked by the service. */
export const validateOrderExport = [
  query('match').optional().isIn(['list']).withMessage('Invalid export'),
  query('stage').optional().isIn(['processing', 'delivered']).withMessage('Invalid stage'),
  query('payment').optional().isIn(ORDER_PAYMENTS).withMessage('Invalid payment filter'),
  query('source').optional().isIn(['website', 'sales']).withMessage('Invalid source'),
  query('q').optional().isString().isLength({ max: 60 }).withMessage('Search is too long'),
  ...['min', 'max'].map((n) => query(n).optional().isString().isLength({ max: 12 }).withMessage(`Invalid ${n}`)),
];

export const validateAttributionList = [
  query('cursor').optional().isString().isLength({ max: 200 }).withMessage('Invalid page cursor'),
];

// salesUserId / expectedSalesUserId: an id, or null for "no one".
// A form upload cannot carry null, so '' also means "no one".
const idOrNull = (v) => v === null || v === '' || (typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v));
export const validateSetSeller = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  body('salesUserId').exists().withMessage('Choose a salesman (or none)').bail().custom(idOrNull).withMessage('Invalid salesman'),
  body('expectedSalesUserId').exists().withMessage('Refresh the page and try again').bail().custom(idOrNull).withMessage('Invalid salesman'),
  body('note').optional().isString().isLength({ max: 1000 }).withMessage('Note is too long (1000 characters at most)'),
  body('changeId').isString().matches(/^[\w-]{8,64}$/).withMessage('Refresh the page and try again'),
];

export const validateCreditProofFile = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  param('fileId').custom(isObjectId).withMessage('Invalid file id'),
];

export const validateBankTransferList = [
  query('cursor').optional().isString().isLength({ max: 200 }).withMessage('Invalid page cursor'),
  query('status').optional().isIn(['pending', 'confirmed', 'rejected', 'withdrawn', 'all']).withMessage('Invalid status'),
  // The rest are read leniently by the service (an unknown sort or a bad date is ignored); only size is checked here.
  query(['q', 'seller', 'dateOf', 'from', 'to', 'min', 'max', 'sort']).optional().isString().isLength({ max: 100 }).withMessage('Invalid filter'),
];

export const validateBankTransferId = [
  param('id').custom(isObjectId).withMessage('Invalid bank transfer id'),
];

export const validateBankTransferFile = [
  param('id').custom(isObjectId).withMessage('Invalid bank transfer id'),
  param('fileId').custom(isObjectId).withMessage('Invalid file id'),
];

export const validateBankTransferReject = [
  param('id').custom(isObjectId).withMessage('Invalid bank transfer id'),
  body('note').isString().trim().isLength({ min: 3, max: 500 }).withMessage('Say why (3–500 characters)'),
];

export const validateExtraChargeId = [
  param('id').custom(isObjectId).withMessage('Invalid extra charge id'),
];

/**
 * Price corrections (services/priceCorrectionService.js). Shape only: the amount is a
 * request — the service computes the ceiling from the order and refuses anything over it.
 */
export const validatePriceCorrectionId = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  param('correctionId').custom(isObjectId).withMessage('Invalid price correction id'),
];
export const validatePriceCorrectionRaise = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  body('amount').isFloat({ gt: 0 }).withMessage('The amount must be greater than ₹0'),
  // A delivery-fee correction has no product line; every other reason needs one.
  body('lineId').if(body('reason').not().equals('delivery_fee')).custom(isObjectId)
    .withMessage('Choose the product this correction is for'),
  body('reason').isString().isLength({ max: 40 }).withMessage('Choose a reason'),
  body('note').isString().isLength({ max: 500 }).withMessage('The note cannot exceed 500 characters'),
  body('clientKey').isString().isLength({ min: 8, max: 64 }).withMessage('The form key is missing'),
];
/** Product changes (services/productChangeService.js). Shape only: the service has the rules. */
export const validateProductChangeLine = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  param('itemId').custom(isObjectId).withMessage('Invalid item id'),
  body('product').custom(isObjectId).withMessage('Choose the new product'),
  body('variantId').optional({ values: 'falsy' }).custom(isObjectId).withMessage('Choose the option of the new product'),
  body('quantity').isInt({ min: 1, max: 100 }).withMessage('The quantity must be a whole number from 1 to 100'),
];
export const validateProductChangeId = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  param('changeId').custom(isObjectId).withMessage('Invalid change id'),
];
export const validateProductChangeFile = [
  ...validateProductChangeId,
  param('fileId').custom(isObjectId).withMessage('Invalid file id'),
];
export const validatePriceCorrectionPay = [
  ...validatePriceCorrectionId,
  body('method').isString().isLength({ max: 40 }).withMessage('Choose how the money was sent'),
  body('reference').isString().trim().isLength({ min: 1, max: 120 }).withMessage('A reference (UTR, cheque or receipt number) is required'),
  body('paidAt').optional({ values: 'falsy' }).isISO8601().withMessage('The payout date is not valid'),
  body('creditNoteNo').optional({ values: 'falsy' }).isString().isLength({ max: 60 }).withMessage('The credit note number cannot exceed 60 characters'),
];
export const validatePriceCorrectionQueue = [
  query('tab').optional().isIn(['approval', 'to_pay']),
  query('cursor').optional().custom(isObjectId).withMessage('Invalid cursor'),
];

export const validateExtraChargeFile = [
  param('id').custom(isObjectId).withMessage('Invalid extra charge id'),
  param('fileId').custom(isObjectId).withMessage('Invalid file id'),
];

export const validateExtraReceivedList = [
  query('cursor').optional().isString().isLength({ max: 500 }),
  query('from').optional().isString().isLength({ max: 10 }),
  query('to').optional().isString().isLength({ max: 10 }),
];

export const validateExtraChargeList = [
  query('tab').optional().isIn(['awaiting_accounts', 'approved', 'paid', 'refund_due', 'closed']),
  query('cursor').optional().isString().isLength({ max: 500 }),
];

export const validatePayLaterList = [
  query('view').optional().isIn(['due', 'paid']),
  query('cursor').optional().isString().isLength({ max: 500 }),
];

export const validatePayLaterApprove = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  body('reason').isString().trim().isLength({ min: 3, max: 300 }).withMessage('Write why (3–300 characters).'),
];

// B2B / B2C check (services/salesTypeService.js)
export const validateSalesTypeList = [
  query('view').optional().isIn(['check', 'b2b_unpaid', 'approved']),
  query('cursor').optional().isString().isLength({ max: 500 }),
];

export const validateSalesTypeApprove = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  body('note').isString().trim().isLength({ min: 3, max: 300 }).withMessage('Write a short note (3–300 characters).'),
];

// Change B2B ↔ B2C after the check (services/salesTypeService.js changeSalesType).
// The buyer block is validated by buyerService.resolveBuyer (GSTIN checksum etc.).
export const validateSalesTypeChange = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  body('to').isIn(['b2b', 'b2c']).withMessage('Choose B2B or B2C.'),
  body('reason').isString().trim().isLength({ min: 3, max: 300 }).withMessage('Write why (3–300 characters).'),
  body('buyer').optional().isObject(),
];

export const validateOrderIdParam = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
];

/**
 * Shape and bounds only. Prices are NOT trusted from here — the service re-prices
 * every line from the catalogue and only accepts an offer between ₹1 and that price.
 */
/** The `items[n]` object a `items[n].field` path belongs to. */
const lineAt = (req, path) => {
  const m = /^items\[(\d+)\]/.exec(path);
  return m ? req.body?.items?.[Number(m[1])] : undefined;
};
const isCustomLine = (req, path) => {
  const c = lineAt(req, path)?.custom;
  return c === true || c === 'true';
};

/**
 * An Indian mobile number as people type it — "98765 43210", "098765-43210",
 * "+91 98765 43210" — reduced to its 10 digits, so the rule below checks the
 * number and not the formatting. Anything that isn't a mobile stays as typed and
 * fails the rule.
 */
export const normalizeIndianMobile = (value) => {
  const digits = String(value ?? '').replace(/[\s\-().]/g, '');
  const m = /^(?:\+91|91|0)?([6-9]\d{9})$/.exec(digits);
  return m ? m[1] : String(value ?? '').trim();
};
const INDIAN_MOBILE = /^[6-9]\d{9}$/;

export const validateQuotationIdParam = [
  param('id').custom(isObjectId).withMessage('Invalid quotation id'),
];

/** "Request approval" for a discount above 10%: a short reason. */
export const validateApprovalRequest = [
  param('id').custom(isObjectId).withMessage('Invalid quotation id'),
  body('reason').isString().trim().isLength({ min: 3, max: 300 }).withMessage('Write a short reason (3–300 characters)'),
];

/** Approve / reject: the decision, an optional note (required to reject — checked in the service), the prices seen. */
export const validateApprovalDecision = [
  param('id').custom(isObjectId).withMessage('Invalid quotation id'),
  body('decision').isIn(['approve', 'reject']).withMessage('Choose approve or reject'),
  body('note').optional().isString().isLength({ max: 300 }).withMessage('Keep the note under 300 characters'),
  body('priceKey').optional().isString().isLength({ max: 64 }).withMessage('Invalid price key'),
];

/*
  Search / filter / sort on the sales lists (quotations, sales orders). An
  unknown sort or a malformed date is ignored by the service rather than
  refused, so an old or hand-edited link still opens; only the shape is checked.
*/
const salesListQueries = [
  query('cursor').optional().isString().isLength({ max: 200 }).withMessage('Invalid page cursor'),
  query('q').optional().isString().isLength({ max: 60 }).withMessage('Search is too long'),
  query('seller').optional().isString().isLength({ max: 40 }).withMessage('Invalid salesman'),
  query('from').optional().isString().isLength({ max: 10 }).withMessage('Invalid date'),
  query('to').optional().isString().isLength({ max: 10 }).withMessage('Invalid date'),
  query('sort').optional().isString().isLength({ max: 40 }).withMessage('Invalid sort'),
];

export const validateQuotationList = [
  query('status').optional().isIn(['open', 'on_hold', 'accepted', 'cancelled', 'approval', 'carkart']).withMessage('Unknown status'),
  ...salesListQueries,
];

/** "Quotes to chase": page cursor and (head / admin) one salesman. */
export const validateQuotationChase = [
  query('cursor').optional().isString().isLength({ max: 200 }).withMessage('Invalid page cursor'),
  query('seller').optional().isString().isLength({ max: 40 }).withMessage('Invalid salesman'),
];

/** "On hold — customer thinking" body: follow-up date (YYYY-MM-DD, optional) and a note. */
const holdBody = [
  body('until').optional({ values: 'falsy' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Choose a follow-up date'),
  body('note').optional().isString().isLength({ max: 300 }).withMessage('Keep the note under 300 characters'),
];
export const validateQuotationHold = [param('id').custom(isObjectId).withMessage('Invalid quotation id'), ...holdBody];
export const validateOrderHold = [param('id').custom(isObjectId).withMessage('Invalid order id'), ...holdBody];

/** Sales order list: page cursor and which view (active / on hold). */
export const validateSalesOrderList = [
  query('view').optional().isIn(['active', 'on_hold']).withMessage('Unknown view'),
  query('paid').optional().isIn(['', 'paid', 'unpaid']).withMessage('Unknown payment filter'),
  ...salesListQueries,
  ...['min', 'max'].map((n) => query(n).optional().isString().isLength({ max: 12 }).withMessage(`Invalid ${n}`)),
];

/** Request payment on an order in one or more parts (rupees). */
export const validatePaymentParts = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  body('amounts').isArray({ min: 1, max: 10 }).withMessage('Enter between 1 and 10 amounts'),
  body('amounts.*').isFloat({ min: 1, max: 10000000 }).withMessage('Each part must be between ₹1 and ₹1,00,00,000').toFloat(),
];

export const validatePaymentPartParam = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  param('partId').custom(isObjectId).withMessage('Invalid payment part'),
];

const salesOrderRules = (maxQuantity) => [
  body('customer.name').trim().isLength({ min: 2, max: 100 }).withMessage('Customer name must be 2–100 characters'),
  // Optional: a customer on the phone may have no email (utils/customerContact.js).
  body('customer.email').optional({ values: 'falsy' }).trim().isEmail().withMessage('Enter a valid customer email, or leave it empty').isLength({ max: 254 }),
  body('customer.phone').customSanitizer(normalizeIndianMobile).matches(INDIAN_MOBILE).withMessage('Enter a valid 10-digit Indian mobile number (starting 6, 7, 8 or 9)'),
  // Optional second number for delivery / operations to call. Contact only: never
  // used to find, match or log in a customer. Must differ from the main mobile
  // (already normalised by the rule above — chains run in order).
  body('customer.alternatePhone').optional({ values: 'falsy' }).customSanitizer(normalizeIndianMobile)
    .matches(INDIAN_MOBILE).withMessage('Enter a valid 10-digit alternative mobile number, or leave it empty').bail()
    .custom((v, { req }) => v !== req.body.customer?.phone).withMessage('The alternative number is the same as the main mobile — enter a different one or leave it empty'),
  // "Order updates on WhatsApp" — staff tick it after asking the customer.
  body('customer.whatsappOptIn').optional().isBoolean({ strict: true }).withMessage('Invalid WhatsApp choice').toBoolean(true),
  body('shippingAddress.fullName').optional().trim().isLength({ max: 100 }),
  body('shippingAddress.phone').optional({ values: 'falsy' }).customSanitizer(normalizeIndianMobile).matches(INDIAN_MOBILE).withMessage('Enter a valid 10-digit delivery mobile number'),
  // House / flat no. + Street / Area required; Landmark optional on a quotation
  // (owner, 2026-12-10: the customer on the phone often has none). A landmark
  // that is typed is still checked. Rules: utils/deliveryAddress.js.
  ...addressFieldRules(body, 'shippingAddress', { landmarkOptional: true }),
  body('shippingAddress.addressLine2').optional().trim().isLength({ max: 200 }),
  body('shippingAddress.city').trim().isLength({ min: 2, max: 80 }).withMessage('Enter the city'),
  body('shippingAddress.state').trim().isLength({ min: 2, max: 80 }).withMessage('Enter the state'),
  body('shippingAddress.postalCode').trim().matches(/^\d{6}$/).withMessage('Enter a valid 6-digit PIN code'),
  body('items').isArray({ min: 1, max: 30 }).withMessage('Add between 1 and 30 products'),
  // A line is either a catalogue product, or a CUSTOM item (not in the catalogue)
  // that the seller names and prices — `custom: true` + name + price.
  body('items.*.custom').optional().isBoolean().withMessage('Invalid item type').toBoolean(),
  body('items.*.product').if((_v, { req, path }) => !isCustomLine(req, path)).custom(isObjectId).withMessage('Invalid product'),
  body('items.*.variantId').optional({ values: 'null' }).custom(isObjectId).withMessage('Invalid product option'),
  body('items.*.name').if((_v, { req, path }) => isCustomLine(req, path))
    .isString().trim().isLength({ min: 2, max: 150 }).withMessage('Name each custom item (2–150 characters)'),
  body('items.*.price').if((_v, { req, path }) => isCustomLine(req, path))
    .isFloat({ min: 1, max: 10000000 }).withMessage('Enter a price for each custom item (at least ₹1)').toFloat(),
  body('items.*.quantity').isInt({ min: 1, max: maxQuantity }).withMessage(`Quantity must be between 1 and ${maxQuantity}`).toInt(),
  body('items.*.offerPrice').optional({ values: 'null' }).isFloat({ min: 0, max: 10000000 }).withMessage('Invalid offer price'),
  body('notes').optional().isString().isLength({ max: 1000 }),
  // Quotation discount: the percent and the reason only — the amount and the total
  // are computed on the server (utils/quoteDiscount.js checks the details).
  body('discount').optional({ values: 'null' }).isObject().withMessage('Invalid discount'),
  body('discount.percent').optional({ values: 'falsy' }).isFloat({ min: 0, max: 100 }).withMessage('Enter the discount as a percentage between 0 and 100'),
  body('discount.reason').optional({ values: 'null' }).isString().isLength({ max: 300 }).withMessage('Keep the discount reason under 300 characters'),
  // Editing an accepted quotation whose customer has bank / QR details: "I checked they have not paid".
  body('confirmNotPaid').optional().isBoolean().withMessage('Invalid confirmation').toBoolean(),
];
export const validateSalesOrder = salesOrderRules(100);
// An edit may be of a Carkart bulk quotation; the service keeps every other one at 100.
export const validateQuotationEdit = salesOrderRules(10000);

// ── Team workflow ────────────────────────────────────────────────────────────

export const validateWorkQueue = [
  query('queue').isIn(['procurement', 'decisions', 'refunds', 'deliveries']).withMessage('Unknown work list'),
  query('cursor').optional().isString().isLength({ max: 200 }).withMessage('Invalid page cursor'),
  ...listFilterQueries,
];

export const validateWorkOrder = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
];

export const validateWorkLine = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  param('itemId').custom(isObjectId).withMessage('Invalid item'),
];

export const validateWorkParcel = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  param('shipmentId').custom(isObjectId).withMessage('Invalid parcel'),
];

export const validateWorkParcelPhoto = [
  ...validateWorkParcel,
  param('photoId').custom((v) => v === 'legacy' || isObjectId(v)).withMessage('Invalid photo'),
];

export const validateStockUpdate = [
  ...validateWorkLine,
  body('stock').isIn(['in_stock', 'own_stock', 'ordered', 'out_of_stock']).withMessage('Unknown stock status'),
  body('supplierName').optional({ values: 'falsy' }).isString().trim().isLength({ max: 120 })
    .withMessage('Supplier name is too long'),
];

export const validatePaymentInitiated = [
  ...validateWorkLine,
  body('initiated').isBoolean().withMessage('initiated must be true or false').toBoolean(),
];

export const validateWorkLineOnly = [...validateWorkLine];

// Supplier parts (services/supplierPartsService.js re-checks every rule; these only bound the input).
const partParam = param('partId').custom((v) => v === 'main' || isObjectId(v)).withMessage('Invalid supplier part');
const partSupplier = (required) => (required ? body('supplierName') : body('supplierName').optional({ values: 'null' }))
  .isString().withMessage('Enter the supplier').bail().trim().isLength({ min: required ? 1 : 0, max: 120 }).withMessage('Supplier name: up to 120 characters');
const partWhat = body('what').optional({ values: 'null' }).isString().trim().isLength({ max: 120 }).withMessage('What is bought: up to 120 characters');

// Where each item ships from (services/shipsFromService.js re-checks every rule).
export const validateShipsFrom = [
  param('id').custom(isObjectId).withMessage('Invalid order id'),
  body('rev').optional({ values: 'null' }).isInt({ min: 0 }).withMessage('Refresh and try again').toInt(),
  body('places').isArray({ min: 1, max: 200 }).withMessage('Choose a city for at least one item'),
  body('places.*.itemId').custom(isObjectId).withMessage('Invalid item'),
  body('places.*.own').optional().isBoolean().withMessage('Invalid place').toBoolean(),
  body('places.*.supplierName').optional({ values: 'null' }).isString().isLength({ max: 120 }).withMessage('Invalid supplier'),
  body('places.*.city').isString().trim().isLength({ min: 1, max: 60 }).withMessage('Choose the city'),
];

export const validateAddSupplierPart = [...validateWorkLine, partSupplier(true), partWhat];
export const validateEditSupplierPart = [...validateWorkLine, partParam, partSupplier(false), partWhat];
export const validateChangeSupplier = [
  ...validateWorkLine, partParam, partSupplier(true), partWhat,
  body('reasonCode').isString().isLength({ max: 40 }).withMessage('Choose why the supplier is changing'),
  body('reasonNote').optional({ values: 'null' }).isString().trim().isLength({ max: 300 }).withMessage('Reason: up to 300 characters'),
];
export const validateReviewSupplierChange = [
  ...validateWorkLine, partParam,
  body('decision').isIn(['approve', 'reject']).withMessage('Approve or reject it'),
  body('note').optional({ values: 'null' }).isString().trim().isLength({ max: 300 }).withMessage('Reason: up to 300 characters'),
];
export const validateRemoveSupplierPart = [
  ...validateWorkLine, partParam,
  body('note').optional({ values: 'null' }).isString().trim().isLength({ max: 300 }).withMessage('Note: up to 300 characters'),
];

export const validateEditParcel = [
  ...validateWorkOrder,
  param('shipmentId').custom(isObjectId).withMessage('Invalid parcel'),
  ...deliveryPartnerFields(),
  body('courierName').optional({ values: 'null' }).isString().trim().isLength({ max: 80 }).withMessage('Courier name is too long'),
  body('trackingNumber').optional({ values: 'null' }).isString().trim().isLength({ max: 80 }).withMessage('Tracking number is too long'),
  // JSON list of proof ids to remove (multipart sends it as a string).
  body('removePhotoIds').optional().isString().isLength({ max: 2000 }).withMessage('Invalid photo list'),
];

export const validateParcelEta = [
  ...validateWorkOrder,
  param('shipmentId').custom(isObjectId).withMessage('Invalid parcel'),
  body('date').isString().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Choose a valid date'),
  body('previousDate').optional({ values: 'null' }).isString().isLength({ max: 10 }).withMessage('Refresh the order and try again'),
];

export const validateOverdueReason = [
  ...validateWorkOrder,
  param('shipmentId').custom(isObjectId).withMessage('Invalid parcel'),
  body('code').isIn(OVERDUE_REASON_CODES).withMessage('Choose a reason'),
  body('note').optional({ values: 'null' }).isString().isLength({ max: MAX_OVERDUE_NOTE }).withMessage(`Keep the note under ${MAX_OVERDUE_NOTE} characters`),
  body('expectedDate').optional({ values: 'null' }).isString().isLength({ max: 10 }).withMessage('Refresh the order and try again'),
  // One id per save attempt (the client makes it): a retry of the same save adds nothing.
  body('requestId').optional({ values: 'falsy' }).isString().matches(/^[A-Za-z0-9_-]{8,64}$/).withMessage('Refresh the order and try again'),
];

// The stored name of an overdue-reason file (teamWorkflowService isOverdueFileName).
export const validateOverdueReasonFile = [
  ...validateWorkParcel,
  param('fileName').matches(/^overdue-[a-f0-9]{24}-[a-f0-9]{12}\.(jpg|png|webp|pdf)$/).withMessage('File not found'),
];

export const validateParcelStep = [
  ...validateWorkOrder,
  param('shipmentId').custom(isObjectId).withMessage('Invalid parcel'),
  body('status').isIn(PARCEL_STEP_VALUES).withMessage('Choose picked up, in transit, out for delivery or delivery failed'),
  body('note').optional({ values: 'falsy' }).isString().trim().isLength({ max: MAX_STEP_NOTE }).withMessage(`Keep the note under ${MAX_STEP_NOTE} characters`),
  body('expectedSteps').isInt({ min: 0 }).withMessage('Refresh the order and try again').toInt(),
];

// Multipart fields arrive as strings; item ids as a JSON array or comma list.
const parcelItemIds = () => body('itemIds').optional({ values: 'falsy' }).customSanitizer((v) => {
  if (Array.isArray(v)) return v;
  try { const parsed = JSON.parse(v); return Array.isArray(parsed) ? parsed : [v]; } catch { return String(v).split(','); }
}).custom((v) => Array.isArray(v) && v.length <= 50 && v.every(isObjectId)).withMessage('Invalid items');

export const validateShipWithProof = [
  ...validateWorkOrder,
  parcelItemIds(),
  ...deliveryPartnerFields(),
  body('courierName').optional({ values: 'falsy' }).isString().trim().isLength({ max: 80 }).withMessage('Courier name is too long'),
  body('trackingNumber').optional({ values: 'falsy' }).isString().trim().isLength({ max: 80 }).withMessage('Tracking number is too long'),
  // One supplier's part of an item bought from several (that item is then the only one in itemIds).
  body('partId').optional({ values: 'falsy' }).isMongoId().withMessage('Invalid supplier part'),
];

/** Our own warehouse: no supplier proof, but the courier and tracking number are required. */
export const validateDispatchOwnStock = [
  ...validateWorkOrder,
  parcelItemIds(),
  ...deliveryPartnerFields(),
  body('courierName').isString().withMessage('Enter the courier name').trim().notEmpty().withMessage('Enter the courier name')
    .isLength({ max: 80 }).withMessage('Courier name is too long'),
  body('trackingNumber').isString().withMessage('Enter the tracking number').trim().notEmpty().withMessage('Enter the tracking number')
    .isLength({ max: 80 }).withMessage('Tracking number is too long'),
];

export const validateCustomerDecision = [
  ...validateWorkLine,
  body('decision').isIn(['wait', 'refund']).withMessage('Choose "will wait" or "wants a refund"'),
  body('note').optional({ values: 'falsy' }).isString().trim().isLength({ max: 500 }),
];

export const validateRefundReview = [
  ...validateWorkLine,
  body('approve').isBoolean().withMessage('Approve or send back').toBoolean(),
  body('note').optional({ values: 'falsy' }).isString().trim().isLength({ max: 500 }),
];

export const validateRefundRetry = [
  ...validateWorkOrder,
  param('cancellationId').custom(isObjectId).withMessage('Invalid refund'),
];

export const validateRefundMarkPaid = [
  ...validateRefundRetry,
  body('offlineMethod').isIn(OFFLINE_METHODS).withMessage('Choose how the refund was paid'),
  body('reference').isString().trim().isLength({ min: 3, max: 120 }).withMessage('Enter the payment reference'),
  body('paidAt').optional({ values: 'falsy' }).isISO8601().withMessage('Invalid payment date'),
  body('amount').optional({ values: 'null' }).isFloat({ gt: 0 }).withMessage('Invalid amount'),
];

export const validateRefundMarkUnpaid = [
  ...validateRefundRetry,
  body('reason').isString().trim().isLength({ min: 5, max: 500 }).withMessage('Say why this refund is being marked as not refunded'),
];

export const validateMarkDelivered = [
  ...validateWorkOrder,
  body('shipmentId').optional({ values: 'falsy' }).custom(isObjectId).withMessage('Invalid parcel'),
];

export const validateUndoDelivered = [
  ...validateWorkOrder,
  body('shipmentId').custom(isObjectId).withMessage('Choose the parcel'),
];

/** Admin edits a team member. Every field optional; at least one is checked in the service. */
export const validateMemberUpdate = [
  param('id').custom(isObjectId).withMessage('Invalid member id'),
  body('name').optional().trim().isLength({ min: 2, max: 100 }).withMessage('Name must be between 2 and 100 characters'),
  body('phone').optional().customSanitizer(normalizeIndianMobile).matches(INDIAN_MOBILE).withMessage('Enter a valid 10-digit Indian mobile number'),
  body('username').optional().isString().trim().toLowerCase().matches(STAFF_USERNAME_PATTERN).withMessage(`Username: ${STAFF_USERNAME_HINT}`),
  body('team').optional().isIn(STAFF_TEAM_VALUES).withMessage('Choose a team'),
  body('isHead').optional().isBoolean().withMessage('Invalid head setting').toBoolean(),
  body('subRole').optional({ values: 'null' }).isIn(GTM_SUB_ROLE_VALUES).withMessage('Choose a GTM role'),
];

/** HR or an admin making a login for an employee: name, mobile and team may come from their profile. */
export const validateEmployeeLogin = [
  body('username').isString().trim().toLowerCase().matches(STAFF_USERNAME_PATTERN).withMessage(`Username: ${STAFF_USERNAME_HINT}`),
  newPassword('password'),
  body('phone').optional({ values: 'falsy' }).customSanitizer(normalizeIndianMobile).matches(INDIAN_MOBILE).withMessage('Enter a valid 10-digit Indian mobile number'),
  body('team').optional().isIn(STAFF_TEAM_VALUES).withMessage('Choose a team'),
  body('isHead').optional().isBoolean().withMessage('Invalid head setting').toBoolean(),
  body('subRole').optional({ values: 'falsy' }).isIn(GTM_SUB_ROLE_VALUES).withMessage('Choose a GTM role'),
];

export const validateLoginList = [
  query('state').optional().isIn(['current', 'removed']).withMessage('Unknown list'),
];

const changeReason = body('reason').optional().isString().trim().isLength({ max: 500 }).withMessage('Keep the reason under 500 characters');
/** Pause, switch on, sign out, make Admin: who, and why if they say. */
export const validateLoginAction = [param('id').custom(isObjectId).withMessage('Invalid member id'), changeReason];

/** Giving access back, or an Admin going to a team. */
export const validateLoginPlace = [
  ...validateLoginAction,
  body('team').isIn(STAFF_TEAM_VALUES).withMessage('Choose a team'),
  body('isHead').optional().isBoolean().withMessage('Invalid head setting').toBoolean(),
  body('subRole').optional({ values: 'falsy' }).isIn(GTM_SUB_ROLE_VALUES).withMessage('Choose a GTM role'),
  body('password').optional().isString().isLength({ min: 8, max: 72 }).withMessage('Password must be between 8 and 72 characters')
    .custom((value) => !isCommonPassword(value)).withMessage(COMMON_PASSWORD_MESSAGE),
];

// ── Customer bank details (refunds / NEFT) ──────────────────────────────────────
const validateCustomerBankTarget = [
  param('kind').isIn(['quotation', 'order']).withMessage('Unknown record'),
  param('id').custom(isObjectId).withMessage('Invalid id'),
];

export const validateCustomerBankRead = [
  ...validateCustomerBankTarget,
  query('reveal').optional().isIn(['0', '1', 'true', 'false']).withMessage('reveal must be 0 or 1'),
];

export const validateCustomerBankSave = [
  ...validateCustomerBankTarget,
  body('accountName').isString().trim().isLength({ min: 2, max: 120 }).withMessage('Enter the account holder\'s name'),
  body('accountNumber').isString().isLength({ min: 6, max: 30 }).withMessage('Enter the account number'),
  body('confirmAccountNumber').optional().isString().isLength({ max: 30 }),
  body('ifsc').isString().trim().isLength({ min: 11, max: 11 }).withMessage('Enter the 11-character IFSC code'),
  body('bankName').optional({ values: 'falsy' }).isString().trim().isLength({ max: 120 }),
];

export const validateCustomerBankRemove = validateCustomerBankTarget;

/** A quotation made from a lead (services/leadQuoteService.js): { lead: { kind, id } }, optional. */
export const validateQuoteLead = [
  body('lead').optional({ values: 'null' }).isObject().withMessage('Invalid lead'),
  body('lead.kind').if(body('lead').exists({ values: 'null' })).isIn(['lead', 'meta']).withMessage('Invalid lead'),
  body('lead.id').if(body('lead').exists({ values: 'null' })).custom(isObjectId).withMessage('Invalid lead'),
];

/** /staff/sales/leads/:kind/:id/… */
export const validateLeadQuoteParams = [
  param('kind').isIn(['lead', 'meta']).withMessage('Invalid lead'),
  param('id').custom(isObjectId).withMessage('Invalid lead'),
];
