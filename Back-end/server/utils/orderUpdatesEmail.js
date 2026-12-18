import AppError from './AppError.js';

/**
 * Where a customer's ORDER-UPDATE emails go (owner, pilot order 2026-12-17).
 *
 * At checkout the customer sees two ticks — "Send order updates on WhatsApp" and
 * "Send order updates on email" — and an email box prefilled with their login email,
 * which they may change. The order stores that choice:
 *
 *   order.emailUpdatesOptIn  false → no order-update email at all (their choice)
 *                            true / absent → email as before
 *   order.updatesEmail       the address they typed; absent → the account email
 *                            (or the guest email), exactly as before the feature
 *
 * Absent on every older order and on orders from the sales panel / phone app, so
 * those keep today's behaviour: the account email, always.
 *
 * ONE place decides this, so every order email (confirmation + summary, status,
 * progress, delivery, delay notice, review request, extra-payment receipt) agrees.
 * Account emails (password reset, verification) never read it.
 *
 * @param {object} order  the order (lean or document)
 * @param {object|null} user  the populated customer, if any
 * @returns {string|null}  null = do not email this order's updates
 */
export function orderUpdatesEmailTo(order, user) {
  if (!order) return null;
  if (order.emailUpdatesOptIn === false) return null;
  const to = order.updatesEmail || user?.email || order.guestEmail || null;
  return to ? String(to).trim() || null : null;
}

/** True when the customer turned order-update emails off for this order. */
export const emailUpdatesOptedOut = (order) => order?.emailUpdatesOptIn === false;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL = 254;

/**
 * The order-update fields to store on a new checkout order, from the request.
 *
 * - `emailUpdatesOptIn` counts only as a real boolean; anything else (an older
 *   checkout bundle, the phone app) stores nothing, and the order emails as before.
 * - `updatesEmail` is stored only when email is ticked and it differs from the
 *   account email (no point keeping a copy of it); a malformed address is refused.
 * - Both channels switched off is refused: the customer must hear about their order
 *   somewhere. Only when the request says so explicitly — absent fields never trip it.
 *
 * @param {{updatesEmail?: unknown, emailUpdatesOptIn?: unknown, whatsappOptIn?: unknown}} data
 * @param {string|null|undefined} accountEmail
 * @returns {{emailUpdatesOptIn?: boolean, updatesEmail?: string}}
 * @throws {AppError} 400 on a bad address or no channel at all
 */
export function orderUpdatesEmailFields(data, accountEmail) {
  const optIn = data?.emailUpdatesOptIn;
  if (typeof optIn !== 'boolean') return {};
  if (optIn === false) {
    if (data.whatsappOptIn === false) {
      throw new AppError('Please choose WhatsApp or email (or both) for your order updates.', 400, { expose: true });
    }
    return { emailUpdatesOptIn: false };
  }
  const raw = typeof data.updatesEmail === 'string' ? data.updatesEmail.trim().toLowerCase() : '';
  if (!raw) return { emailUpdatesOptIn: true };
  if (raw.length > MAX_EMAIL || !EMAIL_RE.test(raw)) {
    throw new AppError('Please enter a valid email address for your order updates.', 400, { expose: true });
  }
  const same = typeof accountEmail === 'string' && accountEmail.trim().toLowerCase() === raw;
  return same ? { emailUpdatesOptIn: true } : { emailUpdatesOptIn: true, updatesEmail: raw };
}

export default { orderUpdatesEmailTo, emailUpdatesOptedOut, orderUpdatesEmailFields };
