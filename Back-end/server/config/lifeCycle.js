/** The order life cycle (services/lifeCycle/): the order statuses in which a customer call may still be waiting. */
export const CALL_STATUSES = Object.freeze(['processing', 'shipped']);

/** An order older than this is no longer on the "ask how it went" list. */
export const FEEDBACK_MAX_AGE_DAYS = 365;
