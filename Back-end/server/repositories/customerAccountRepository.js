/**
 * Database access for business (B2B) / personal (B2C) customer accounts.
 * The rules live in services/customerTypeService.js; this only reads and writes.
 */
import User from '../models/User.js';

const ROW_FIELDS = 'name email phone isGuest createdAt buyerType buyerTypePending businessProfile';

const customerAccountRepository = {
  /** { buyerType } only — read on every quote and order, so projected + lean. */
  findType(userId, session = null) {
    let q = User.findById(userId).select('buyerType').lean();
    if (session) q = q.session(session);
    return q;
  },

  findForChange(userId) {
    return User.findById(userId).select('role buyerType buyerTypePending businessProfile').lean();
  },

  /** Compare-and-set: `filter` carries the type guard. Returns the row, or null. */
  applyChange(filter, update) {
    return User.findOneAndUpdate(filter, update, { new: true, runValidators: true })
      .select(`${ROW_FIELDS} buyerTypeChanges role`)
      .lean();
  },

  /** Keyset page, newest first. `limit` is already bounded by the caller. */
  listPage(query, limit) {
    return User.find(query).select(ROW_FIELDS).sort({ _id: -1 }).limit(limit).lean();
  },

  findCustomer(userId) {
    return User.findOne({ _id: userId, role: 'customer' }).select(`${ROW_FIELDS} buyerTypeChanges`).lean();
  },
};

export default customerAccountRepository;
