/**
 * Pre-orders: the numbers in the Pre-Order Terms v1.0, which the owner approved on
 * 2026-12-30. Changing a contract number here needs a new terms version
 * (config/legalDocuments.js), because bookings are bound by the text they accepted.
 */
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const PRE_ORDER = Object.freeze({
  /** Clause 5.1. */
  TOKEN_PERCENT: 40,
  /** Clause 6.1. Procurement must not buy before this runs out. */
  CANCEL_WINDOW_MS: 2 * HOUR,
  /** Clause 9.3: not dispatched by then → the customer may cancel. */
  OUTER_DAYS: 120,
  /**
   * How long a token link stays payable. Must stay well under the 24 hours after which
   * leadSweepService marks an unpaid website order expired.
   */
  TOKEN_LINK_TTL_MS: 6 * HOUR,
  DAY_MS: DAY,
});

/** The storefront switch that gates NEW bookings only — never a webhook, balance or refund. */
export const PRE_ORDER_FLAG = Object.freeze({ app: 'storefront', key: 'advance-booking' });

export const VEHICLE_LIMITS = Object.freeze({ text: 60, modifications: 500, minYear: 1950 });
