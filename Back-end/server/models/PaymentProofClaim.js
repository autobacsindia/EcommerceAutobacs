import mongoose from 'mongoose';

/**
 * One row per payment screenshot and per UTR / reference the admin has paid with
 * (services/payProofCheckService.js). The unique `key` is what stops the same
 * screenshot or the same UTR paying two different things — including two
 * payments pressed at the same moment, which a "look first" check alone misses.
 *
 *   key  'img:<sha256 of the file>'  or  'utr:<reference, upper case, no spaces/dashes>'
 *
 * Written in the same transaction that marks the payment(s) paid, so a claim
 * exists exactly when the payment it names was recorded.
 *
 * Indexes are built by scripts/create-payment-proof-claim-indexes.js (prod runs
 * autoIndex off).
 */
const PaymentProofClaimSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, maxlength: 120 },
    paymentRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: 'PaymentRequest' }],
    /** What it paid, for the "already used on …" message: 'PR-0091' or 'PR-0091, PR-0092'. */
    label: { type: String, default: '', maxlength: 300 },
    batch: { type: String, default: '' },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'payment_proof_claims' },
);

PaymentProofClaimSchema.index({ key: 1 }, { name: 'payment_proof_claim_key', unique: true });

export default mongoose.models.PaymentProofClaim || mongoose.model('PaymentProofClaim', PaymentProofClaimSchema);
