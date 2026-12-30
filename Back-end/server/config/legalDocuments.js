/**
 * Legal document versions — SINGLE SOURCE OF TRUTH.
 *
 * WHY A VERSION EXISTS AT ALL
 * `/terms` §17B puts Enterprise / Commercial disputes into arbitration seated in
 * Ernakulam, with the courts there holding exclusive jurisdiction. That is a
 * substantial waiver, and the thing that makes it stand up is being able to show
 * WHICH text a specific buyer agreed to, on a specific date. A terms page that
 * is edited in place cannot show that — `git blame` on a .tsx file is not
 * evidence, and the page a buyer saw eighteen months ago no longer exists.
 *
 * So: every order snapshots the version in force when it was placed (see
 * Order.legalAcceptance), and that version is written HERE, by the server, never
 * accepted from the client. A client that could name its own terms version could
 * choose which contract to be bound by.
 *
 * BUMPING A VERSION
 * Any change to the SUBSTANCE of a document (not typography, not a typo) needs:
 *   1. the `version` below moved to today's date,
 *   2. a committed snapshot of the rendered text at docs/legal/<key>-<version>.md,
 *   3. the mirrored constant in Front-end/web/src/lib/legal/legalVersions.ts,
 *   4. a Redis `route:*` / `public:*` flush + Cloudflare purge — a legal page
 *      served stale from an edge cache is the one document where "it'll expire
 *      in an hour" is not an acceptable answer.
 * Tests on BOTH sides enforce 2 and 3; nothing can enforce 1 and 4 but you.
 *
 * Versions are ISO dates: readable, sortable, and unambiguous about when the
 * text took effect.
 */

export const LEGAL_DOCUMENTS = Object.freeze({
  terms: Object.freeze({
    key: 'terms',
    path: '/terms',
    label: 'Terms and Conditions',
    // 2026-09-03: split the single governing-law clause into §17A (consumer:
    // courts + consumer authorities, CDRC route expressly preserved, no
    // compulsory arbitration) and §17B (enterprise: good-faith talks →
    // arbitration under the Arbitration and Conciliation Act, 1996, seated at
    // Ernakulam). Added §21 defining Enterprise / Commercial Buyer, and
    // corrected §6, which claimed tax was added at checkout when pricingService
    // embeds GST in the listed price.
    // 2026-12-30: §7 says an order can be cancelled until it is dispatched, which is what
    // My Orders has always allowed (was "within 2 hours"). Names the two exceptions the
    // server enforces: non-cancellable products, and the two hours for pre-orders.
    version: '2026-12-30',
  }),
  privacy: Object.freeze({
    key: 'privacy',
    path: '/privacy',
    label: 'Privacy Policy',
    version: '2025-12-09',
  }),
  /*
    Affiliate programme terms. Versioned for the same reason as the others: an affiliate
    accepts a commission rate, a payout cycle, a TDS disclosure and a termination clause,
    and if any of those is ever disputed we have to be able to show WHICH text they
    agreed to. The acceptance is recorded on the Affiliate document at application time
    (Affiliate.termsAcceptance), stamped by the server — a client that could name its own
    version could choose which contract to be bound by.
  */
  affiliateTerms: Object.freeze({
    key: 'affiliateTerms',
    path: '/affiliates/terms',
    label: 'Affiliate Programme Terms',
    version: '2026-09-09',
  }),
  // Pre-Order Terms v1.1. Stamped onto a booking (Order.preOrder) by the server when it
  // is placed. The page stays a 404 until the `advance-booking` switch is on.
  preOrderTerms: Object.freeze({
    key: 'preOrderTerms',
    path: '/pre-order-terms',
    label: 'Pre-Order Terms',
    version: '2026-12-30',
  }),
});

/** Version strings the server stamps onto an order at creation. */
export const CURRENT_TERMS_VERSION = LEGAL_DOCUMENTS.terms.version;
export const CURRENT_PRIVACY_VERSION = LEGAL_DOCUMENTS.privacy.version;
/** Stamped onto an Affiliate when they submit an application. */
export const CURRENT_AFFILIATE_TERMS_VERSION = LEGAL_DOCUMENTS.affiliateTerms.version;
/** Stamped onto a pre-order booking, beside the main terms version. */
export const CURRENT_PREORDER_TERMS_VERSION = LEGAL_DOCUMENTS.preOrderTerms.version;

/** How an acceptance came to be recorded. */
export const ACCEPTANCE_CHANNELS = Object.freeze({
  /** The buyer ticked the box themselves at checkout. Evidence of their consent. */
  CHECKOUT: 'checkout',
  /** An admin recorded an off-platform sale. NOT evidence the buyer clicked anything. */
  OFFLINE_ADMIN: 'offline_admin',
  /** A pre-order: shown before paying, no box ticked. Paying accepts them (Pre-Order Terms 14.1). */
  SHOWN: 'shown',
});

/**
 * The acceptance snapshot to persist with an order.
 *
 * Deliberately a function of server state only — it takes no client input, so
 * there is no argument a buyer's browser can pass that changes which contract
 * they are recorded as having accepted.
 *
 * ⚠️ `channel` IS LOAD-BEARING, NOT A LABEL. An offline order carries an
 * acceptance so the versions in force are on the record, but nobody ticked a box:
 * the customer was never at a browser. Recording that identically to a real
 * checkout acceptance would manufacture evidence of consent that does not exist —
 * which matters most for exactly the orders most likely to be enterprise, where
 * the clause being "accepted" is the arbitration one.
 *
 * `ipHash` is therefore only meaningful on a CHECKOUT acceptance. On an offline
 * one it would be the ADMIN's address, so it is refused rather than stored.
 *
 * @param {{ track: 'consumer'|'enterprise', channel?: string, acceptedAt?: Date, ipHash?: string, recordedBy?: string }} ctx
 */
export const buildAcceptanceSnapshot = ({
  track,
  channel = ACCEPTANCE_CHANNELS.CHECKOUT,
  acceptedAt = new Date(),
  ipHash = null,
  recordedBy = null,
}) => {
  const byBuyer = channel === ACCEPTANCE_CHANNELS.CHECKOUT || channel === ACCEPTANCE_CHANNELS.SHOWN;
  return {
    termsVersion: CURRENT_TERMS_VERSION,
    privacyVersion: CURRENT_PRIVACY_VERSION,
    track,
    channel,
    acceptedAt,
    // Only the buyer's own IP is evidence. An admin's is not, so it never lands here.
    ...(byBuyer && ipHash && { ipHash }),
    // Who keyed it in, for the offline case. Absent on a real checkout acceptance.
    ...(!byBuyer && recordedBy && { recordedBy }),
  };
};

export default LEGAL_DOCUMENTS;
