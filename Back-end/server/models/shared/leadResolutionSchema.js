import mongoose from 'mongoose';
import { RESOLVE_REASON_KEYS } from '../../config/leadConstants.js';

/**
 * Who closed a lead, when and why (services/leadResolveService.js). Null while the lead
 * is open. The same facts stay in the lead's history after a reopen clears this.
 */
export default new mongoose.Schema(
  {
    at: { type: Date, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    byName: { type: String, default: '' },
    reason: { type: String, enum: RESOLVE_REASON_KEYS, required: true },
    note: { type: String, default: '' },
  },
  { _id: false },
);
