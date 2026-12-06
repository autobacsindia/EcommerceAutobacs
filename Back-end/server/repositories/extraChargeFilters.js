/**
 * Entries that carry "money already received" details: recorded as received outside
 * the website, or a paid extra charge staff turned into a price change (see
 * utils/extraCharge.js hasReceivedDetails). Both count wherever price changes count
 * (margin, Roav Points). Always combined with an `order` filter, so the order-leading
 * indexes serve it.
 */
export const RECEIVED_DETAILS = Object.freeze({ $or: [{ paidVia: 'received_outside' }, { received: { $exists: true } }] });
