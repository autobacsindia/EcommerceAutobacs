/**
 * The RV Workspace screen one piece of work opens: its own record where the app
 * has a screen for it, else the list it is worked from. One map, used by the
 * follow-up alerts (kinds.js) and by "My hot soup" (services/hotSoup/items.js),
 * so a notification and the item it is about always open the same place.
 *
 * Subjects are the hot-soup / follow-up sources (services/hotSoup/sources.js).
 * tests/notificationDestinations.test.js fails when a source has no entry here.
 */
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const OBJECT_ID_RE = /^[a-f\d]{24}$/i;

/** Where a follow-up opens when its record is unknown. */
export const DEFAULT_PATH = '/delays';

/**
 * subject → path of a record, or a fixed list path (no per-record screen).
 * `leave` is decided in RV Team, so it opens My delays, which names the request.
 */
const PATHS = Object.freeze({
  order: (id) => `/orders/${id}`,
  gst_invoice: (id) => `/orders/${id}`, // the row's ref is the order
  order_installer: (id) => `/orders/${id}`, // …and so is this one's
  life_cycle: (id) => `/orders/${id}`, // …and this one's
  order_feedback: (id) => `/orders/${id}`,
  task: (id) => `/tasks/${id}`,
  meta_lead: (id) => `/meta-leads/${id}`,
  lead: (id) => `/leads/${id}`,
  quotation: (id) => `/quotations/${id}`,
  payment_request: (id) => `/payments/${id}`,
  return: (id) => `/return/${id}`,
  supplier_return: (id) => `/return/${id}`,
  enquiry: (id) => `/enquiry/${id}`,
  problem: (id) => `/problems/${id}`,
  bank_transfer: '/bank-transfers',
  extra_charge: '/extra-charges',
  leave: DEFAULT_PATH,
});
export const KNOWN_SUBJECTS = Object.freeze(Object.keys(PATHS));

export function subjectPath(subject, ref) {
  const to = PATHS[subject];
  if (!to) return DEFAULT_PATH;
  if (typeof to === 'string') return to;
  const id = idOf(ref);
  return OBJECT_ID_RE.test(id) ? to(id) : DEFAULT_PATH;
}
