/**
 * Pre-orders: the numbers in the Pre-Order Terms v1.1. The owner set 50% now and 50%
 * before dispatch on 2026-12-30 (the document said 40%). Changing a contract number here needs a new terms version
 * (config/legalDocuments.js), because bookings are bound by the text they accepted.
 */
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const PRE_ORDER = Object.freeze({
  /**
   * Clause 5.1, and the ONLY place the server's percentage lives. Snapshotted on each
   * booking. The website's mirror is lib/legal/preOrderTerms.ts; a test compares them.
   */
  TOKEN_PERCENT: 50,
  /** Clause 6.1. Procurement must not buy before this runs out. */
  CANCEL_WINDOW_MS: 2 * HOUR,
  /** Clause 9.3: not dispatched by then → the customer may cancel. */
  OUTER_DAYS: 120,
  /** An item may be expected later than that (owner, 2026-12-30). This only stops a mistyped year. */
  MAX_EXPECTED_DAYS: 730,
  /**
   * How long a token link stays payable. Must stay well under the 24 hours after which
   * leadSweepService marks an unpaid website order expired.
   */
  TOKEN_LINK_TTL_MS: 6 * HOUR,
  /** Clause 5.3: the balance is due this long after the "ready to dispatch" message. */
  BALANCE_DAYS: 7,
  /**
   * How long the balance link itself stays payable. Longer than the 7 days on purpose:
   * after the due date the booking waits for a staff decision, and a customer who pays
   * before anyone decides should be able to.
   */
  BALANCE_LINK_TTL_MS: 30 * DAY,
  /** A reminder goes out once when this many days or fewer are left. */
  REMIND_DAYS_LEFT: Object.freeze([3, 1]),
  /** More time a member of staff may give at once. */
  MAX_MORE_DAYS: 30,
  /** Clause 9.6: the customer has this long after the outer date to ask for the refund. */
  LATE_CANCEL_DAYS: 15,
  /** Staff are warned this long before the outer date. */
  WARN_DAYS_BEFORE_OUTER: 14,
  /** Clause 9.4: the longest single extension of the outer date. */
  MAX_EXTEND_DAYS: 120,
  /** An email or "ready" claim left by a crashed worker is retried after this long. */
  CLAIM_STALE_MS: 10 * 60 * 1000,
  NOTE_MIN: 3,
  NOTE_MAX: 500,
  DAY_MS: DAY,
});

/** The storefront switch that gates NEW bookings only — never a webhook, balance or refund. */
export const PRE_ORDER_FLAG = Object.freeze({ app: 'storefront', key: 'advance-booking' });

/**
 * Every pre-order needs Procurement's and then Accounts' approval before the customer can
 * pay (owner, 2026-12-30). Staff on-order bookings have that step (onOrderService). Booking
 * straight from a product page does not yet, so it stays shut even with the switch on.
 * An object only so that its tests can open it.
 */
export const WEBSITE_BOOKING = { open: false };

export const VEHICLE_LIMITS = Object.freeze({ text: 60, modifications: 500, minYear: 1950 });
