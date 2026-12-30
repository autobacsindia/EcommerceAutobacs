/**
 * "Was this helpful?" — what can be voted on, and the limits.
 *
 * The ids are the storefront's FAQ ids (Front-end/web/src/lib/help/faq.ts) plus one per
 * chat assistant. An allowlist, so nobody can fill the database with made-up items.
 * Adding a question to the FAQ means adding its id here too: a storefront test
 * (components/faq/HelpfulVote.test.tsx) fails when the two lists differ.
 */
export const HELPFUL_FAQ_IDS = Object.freeze([
  'place-order', 'payment-methods', 'card-safety', 'emi', 'cancel-order', 'cancel-after-dispatch', 'cancel-part-shipped',
  'delivery-times', 'shipping-cost', 'international', 'track-order', 'missed-delivery',
  'return-policy', 'return-item', 'return-our-fault', 'return-own-reason', 'unboxing-video',
  'refund-time', 'refund-method', 'different-product', 'warranty-cover', 'warranty-claim',
  'genuine', 'fitment', 'installation', 'special-part',
  'create-account', 'forgot-password', 'update-details', 'contact-us',
  'pre-order-pay', 'pre-order-balance-unpaid', 'pre-order-cancel', 'pre-order-refund',
]);

export const HELPFUL_CHAT_IDS = Object.freeze(['chat-rexa', 'chat-brian', 'chat-help-bot']);

export const HELPFUL_ITEMS = Object.freeze([...HELPFUL_FAQ_IDS, ...HELPFUL_CHAT_IDS]);

export const HELPFUL_COMMENT_MAX = 500;
/** A random id the browser makes up: a UUID or similar. Names nobody. */
export const HELPFUL_VOTER_RE = /^[A-Za-z0-9-]{16,64}$/;
