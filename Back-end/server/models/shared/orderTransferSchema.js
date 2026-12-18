import mongoose from 'mongoose';

/**
 * One "Transfer to another order" record (services/orderTransferService.js), as kept on
 * each of the two orders. `direction` only decides which side's fields exist:
 *   out — on the order the money LEFT: `allocations` say which cancellations it came from,
 *         so an undo puts back exactly what was taken from each.
 *   in  — on the order the money WENT TO.
 * A fresh schema per call: Mongoose mutates the definitions it compiles.
 */
export const orderTransferSchema = (direction) => new mongoose.Schema({
  transferId: { type: mongoose.Schema.Types.ObjectId, required: true },
  // The form's one-time key. Same key again = the same transfer, never a second one.
  clientKey: { type: String, required: true, maxlength: 80 },
  otherOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  otherOrderNumber: { type: String },
  amountPaise: { type: Number, required: true, min: 1 },
  reason: { type: String, required: true, maxlength: 300 },
  note: { type: String, maxlength: 1000 },
  ...(direction === 'out' ? {
    allocations: [{
      cancellationId: { type: mongoose.Schema.Types.ObjectId, required: true },
      paise: { type: Number, required: true, min: 1 },
      // The record was fully covered and closed by this transfer (pending → not_applicable).
      closed: { type: Boolean, default: false },
      // Its status before, so an undo restores it (pending or failed).
      priorStatus: { type: String },
      _id: false,
    }],
  } : {}),
  status: { type: String, enum: ['active', 'undone'], default: 'active', required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  createdByName: { type: String },
  createdAt: { type: Date, required: true },
  undoneAt: { type: Date },
  undoneBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  undoneByName: { type: String },
  undoReason: { type: String, maxlength: 300 },
}, { _id: false });

export default orderTransferSchema;
