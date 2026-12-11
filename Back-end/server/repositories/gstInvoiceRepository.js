/**
 * Order reads and writes for the uploaded GST invoice (services/gstInvoiceService.js).
 *
 * Every write is ONE conditional updateOne on the order, so two people acting at
 * once cannot both win: the condition is the state the caller read (the file
 * version for an upload, the send count for a send). Nothing here saves a whole
 * order document.
 */
import Order from '../models/Order.js';
import { GST_INVOICE_HISTORY_MAX } from '../config/gstInvoice.js';

const STAFF_FIELDS = 'status source user guestEmail createdAt shippingAddress.fullName totalAmount gstInvoice shipments.shippedAt fulfillmentMetrics.shippedAt statusHistory.status statusHistory.timestamp';

const pushHistory = (entries) => ({
  'gstInvoice.history': { $each: entries, $slice: -GST_INVOICE_HISTORY_MAX },
});

const gstInvoiceRepository = {
  /** One order for the panel or the send, with the customer's email. */
  findForStaff: (id) => Order.findById(id).select(STAFF_FIELDS).populate('user', 'name email').lean(),

  /** The customer's own order, only when it carries an uploaded invoice. */
  findOwnWithInvoice: (id, userId) => Order.findOne({
    _id: id, user: userId, 'gstInvoice.uploadedAt': { $type: 'date' },
  }).select('gstInvoice.number gstInvoice.file').lean(),

  /**
   * Store the invoice when the order still holds `prevVersion` (null: none yet).
   * @returns {Promise<boolean>} false when someone else changed it first
   */
  async writeFile(id, prevVersion, set, entries) {
    const versionClause = prevVersion == null
      ? { 'gstInvoice.uploadedAt': { $exists: false } }
      : { 'gstInvoice.version': prevVersion };
    const res = await Order.updateOne(
      { _id: id, ...versionClause },
      { $set: set, $push: pushHistory(entries) },
    );
    return res.matchedCount === 1;
  },

  /**
   * Claim send number `count + 1` when the order still says `count` sends and the
   * file is still `version`. A double click claims once.
   */
  async claimSend(id, count, version, entry) {
    const res = await Order.updateOne(
      {
        _id: id,
        'gstInvoice.version': version,
        'gstInvoice.sendCount': count === 0 ? { $in: [0, null] } : count,
      },
      { $set: { 'gstInvoice.sendCount': count + 1 }, $push: pushHistory([entry]) },
    );
    return res.matchedCount === 1;
  },

  /** The provider accepted send `sendNo`: record it once. */
  async markDelivered(id, sendNo, { to, version, at }, entry) {
    const res = await Order.updateOne(
      { _id: id, 'gstInvoice.deliveredSends': { $ne: sendNo } },
      {
        $addToSet: { 'gstInvoice.deliveredSends': sendNo },
        $set: { 'gstInvoice.lastSentAt': at, 'gstInvoice.lastSentTo': to, 'gstInvoice.lastSentVersion': version },
        $unset: { 'gstInvoice.lastError': '' },
        $push: pushHistory([entry]),
      },
    );
    return res.matchedCount === 1;
  },

  /**
   * Record why send `sendNo` failed, only while it is still the newest claim (a
   * newer click owns the status). `entry` (the history line) only on a final failure.
   */
  async recordSendError(id, sendNo, lastError, entry = null) {
    const res = await Order.updateOne(
      { _id: id, 'gstInvoice.sendCount': sendNo, 'gstInvoice.deliveredSends': { $ne: sendNo } },
      { $set: { 'gstInvoice.lastError': { sendNo, ...lastError } }, ...(entry ? { $push: pushHistory([entry]) } : {}) },
    );
    return res.matchedCount === 1;
  },

  addHistory: (id, entry) => Order.updateOne({ _id: id }, { $push: pushHistory([entry]) }),

  /** One keyset page for the Accounts list (keysetPage's `find`). Uses { status, createdAt }. */
  page: (query, { sort, limit }) => Order.find(query)
    .sort(sort)
    .limit(limit)
    // The send fields (sendCount … history.note) let the list say whether the email went, and why not.
    .select('status createdAt totalAmount shippingAddress.fullName user guestEmail gstInvoice.uploadedAt gstInvoice.number gstInvoice.lastSentAt '
      + 'gstInvoice.sendCount gstInvoice.deliveredSends gstInvoice.lastError gstInvoice.history.action gstInvoice.history.at gstInvoice.history.note '
      + 'shipments.shippedAt fulfillmentMetrics.shippedAt statusHistory.status statusHistory.timestamp')
    .populate('user', 'name email')
    .lean(),

  /** How many match, capped (keysetPage's `count`). */
  async count(query, cap) {
    const n = await Order.countDocuments(query, { limit: cap + 1 });
    return { count: Math.min(n, cap), capped: n > cap };
  },
};

export default gstInvoiceRepository;
