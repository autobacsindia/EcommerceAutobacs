import SupplierEnquiry from '../models/SupplierEnquiry.js';
import Counter from '../models/Counter.js';

/**
 * Supplier enquiries (models/SupplierEnquiry.js). Data access only — who may do
 * what lives in services/supplierEnquiryService.js.
 */
const supplierEnquiryRepository = {
  nextNumber: () => Counter.next('supplier_enquiry'),
  create: async (doc) => (await SupplierEnquiry.create(doc)).toObject(),
  findById: (id) => SupplierEnquiry.findById(id).lean(),
  findByFormKey: (createdBy, formKey) => SupplierEnquiry.findOne({ createdBy, formKey }).lean(),

  /** Keyset page: `query` already carries the "after the cursor" clause. */
  page: (query, { sort, limit }) => SupplierEnquiry.find(query)
    .select('-suppliers.quotes -items.note')
    .sort(sort).limit(limit).lean(),

  /** How many match, counting at most `limit`. */
  count: (query, limit) => SupplierEnquiry.countDocuments(query, { limit, maxTimeMS: 5000 }),

  /**
   * One conditional write: `match` is the compare-and-set (e.g. not closed, same
   * version), so two people saving at once cannot both win. null when it did not match.
   */
  updateWhere: (match, update, opts = {}) => SupplierEnquiry.findOneAndUpdate(match, update, { new: true, ...opts }).lean(),

  // ── Autobacs Partner app (services/supplierPortal/enquiries.js): always scoped to ONE supplier ──

  /** A keyset page of the enquiries sent to `supplierId` (index supplier_enquiry_supplier). */
  pageForSupplier: (supplierId, query, limit) => SupplierEnquiry.find({ ...query, 'suppliers.supplier': supplierId })
    .select('ref status createdAt neededBy items.name items.qty items.unit suppliers.supplier suppliers.repliedAt')
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .lean(),

  /** Open enquiries this supplier has not answered yet (dashboard), capped. */
  waitingForSupplier: (supplierId, cap = 100) => SupplierEnquiry.countDocuments({
    'suppliers.supplier': supplierId,
    status: { $in: ['sent', 'replied'] },
    suppliers: { $elemMatch: { supplier: supplierId, repliedAt: null } },
  }, { limit: cap, maxTimeMS: 5000 }),

  /** The Updates feed: enquiries sent to `supplierId` since `since`, newest first. */
  sentSince: (supplierId, since, limit) => SupplierEnquiry.find({ 'suppliers.supplier': supplierId, createdAt: { $gte: since } })
    .select('ref status createdAt items._id suppliers.supplier suppliers.repliedAt')
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .lean(),

  /** One enquiry, only if it was sent to `supplierId`. */
  findForSupplier: (id, supplierId) => SupplierEnquiry.findOne({ _id: id, 'suppliers.supplier': supplierId }).lean(),

  /** Set fields on THAT supplier's row of an enquiry that is not closed. null when closed / not theirs. */
  setSupplierRow: (id, supplierId, fields) => SupplierEnquiry.findOneAndUpdate(
    { _id: id, status: { $ne: 'closed' }, 'suppliers.supplier': supplierId },
    { $set: Object.fromEntries(Object.entries(fields).map(([k, v]) => [`suppliers.$[r].${k}`, v])) },
    { new: true, arrayFilters: [{ 'r.supplier': supplierId }] },
  ).lean(),
};

export default supplierEnquiryRepository;
