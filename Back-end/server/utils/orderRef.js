/**
 * An order's short number is the last 8 hex characters of its id, shown to people as
 * "AB-1A2B3C4D". About 1 order in 256 has a short number that itself starts with AB
 * ("ABFDCBF9"), so a leading AB is the prefix only when a whole order number follows it.
 */
const WHOLE_SHORT_NUMBER = /^[0-9a-f]{8}$/i;
// What may follow the prefix: a short number, a full id, or an old WooCommerce number (digits).
const PREFIX = /^AB-?(?=(?:[0-9a-f]{8}|[0-9a-f]{24}|\d+)$)/i;

/**
 * Takes the "AB" / "AB-" prefix off a typed order number and leaves anything else alone.
 * The caller removes its own "#", spaces and punctuation first.
 * @param {string} ref
 * @returns {string}
 */
export const stripOrderPrefix = (ref) => (WHOLE_SHORT_NUMBER.test(ref) ? ref : ref.replace(PREFIX, ''));
