import PaymentProofClaim from '../models/PaymentProofClaim.js';

/** Screenshot / UTR claims for the admin's payments (services/payProofCheckService.js). */
const paymentProofClaimRepository = {
  /** The first earlier claim on any of these keys (unique index payment_proof_claim_key). */
  findAnyKey: (keys) => PaymentProofClaim.findOne({ key: { $in: keys } }).select('key label').lean(),
  /** Insert in the caller's transaction; a reused key throws a duplicate-key error (11000). */
  insertInSession: (docs, session) => PaymentProofClaim.insertMany(docs, { session, ordered: true }),
  /** Let go of one claim, only if it belongs to these payments (a corrected, typo'd UTR). */
  deleteKeyForInSession: (key, paymentRequests, session) => PaymentProofClaim.deleteOne({ key, paymentRequests: { $in: paymentRequests } }, { session }),
};

export default paymentProofClaimRepository;
