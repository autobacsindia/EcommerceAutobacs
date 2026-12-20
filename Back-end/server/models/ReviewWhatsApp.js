import mongoose from 'mongoose';

/**
 * The WhatsApp review request sent for one delivered order (services/reviewAskService.js
 * sendReviewWhatsApp): when, and by whom. One per order, ever.
 *
 * _id IS the order id, so the "one per order" rule is the primary key: of two clicks
 * (two people, a double tap, two tabs) only one insert succeeds, and the other reads
 * "already sent". The 30-day report reads it with `_id: { $in }`, so no secondary index
 * has to be built in prod.
 */
const ReviewWhatsAppSchema = new mongoose.Schema(
  {
    _id: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    at: { type: Date, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    byName: { type: String, default: '' },
    // 'sending' while the send is in flight; 'sent' once WhatsApp took it; 'retrying'
    // when WhatsApp did not answer and the queue will try again; 'failed' when WhatsApp
    // refused it for good (it cannot be sent again: the order's once-only key is used).
    status: { type: String, enum: ['sending', 'sent', 'retrying', 'failed'], required: true },
  },
  { versionKey: false, collection: 'reviewwhatsapps' },
);

export default mongoose.models.ReviewWhatsApp || mongoose.model('ReviewWhatsApp', ReviewWhatsAppSchema);
