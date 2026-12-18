import mongoose from 'mongoose';

/**
 * Who last asked a past customer for a Google review, from the sales inbox's Reviews
 * tab (owner 2026-12-18: every executive sees every review customer; "show who last
 * contacted each customer, without blocking anyone").
 *
 * One document per customer: _id is the last 10 digits of the phone, so the list
 * reads a whole page with one `_id: { $in }` on the primary index and no secondary
 * index has to be built in prod. Never blocks a second call: it only tells the next
 * person that someone already did.
 */
const ReviewAskSchema = new mongoose.Schema(
  {
    _id: { type: String }, // phone, last 10 digits
    count: { type: Number, default: 0 },
    lastAt: { type: Date, required: true },
    lastBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    lastByName: { type: String, default: '' },
    lastVia: { type: String, enum: ['call', 'whatsapp'], required: true },
    lastOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  },
  { versionKey: false, collection: 'reviewasks' },
);

export default mongoose.models.ReviewAsk || mongoose.model('ReviewAsk', ReviewAskSchema);
