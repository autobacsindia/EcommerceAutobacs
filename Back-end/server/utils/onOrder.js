/** On-order bookings (SalesQuotation.onOrder): pure rules, no I/O. */
import { STAFF_TEAMS } from '../config/staff.js';
import { storefrontOrigin } from './storefrontUrl.js';

const isAdmin = (u) => u?.role === 'admin';
const active = (u, team) => u?.role === 'staff' && u.staff?.active === true && u.staff.team === team;

/** Procurement first, then Accounts (cash flow). The order is the rule. */
export const STEPS = Object.freeze(['procurement', 'accounts']);

/**
 * Which steps this person may decide. Procurement: its head. Accounts: the team, as for
 * every payment. The admin covers either when somebody is away.
 */
export function stepsFor(u) {
  if (isAdmin(u)) return [...STEPS];
  if (active(u, STAFF_TEAMS.PROCUREMENT) && u.staff.isHead === true) return ['procurement'];
  return active(u, STAFF_TEAMS.ACCOUNTS) ? ['accounts'] : [];
}

/** The customer's key: which quotation, and the secret that proves they were sent it. */
export const customerKey = (q) => (q?.onOrder?.token ? `${String(q._id)}-${q.onOrder.token}` : null);
export const customerPage = (q) => {
  const key = customerKey(q);
  return key ? `/on-order/${key}` : null;
};
export const customerLink = (q) => {
  const page = customerPage(q);
  return page ? `${storefrontOrigin() || ''}${page}` : null;
};

const step = (s) => (s ? { decision: s.decision, byName: s.byName || '', at: s.at, note: s.note || '' } : null);

/** For staff. The link appears only once both have approved. */
export function shapeOnOrder(q) {
  const o = q?.onOrder;
  if (!o) return null;
  return {
    status: o.status,
    expectedBy: o.expectedBy,
    note: o.note || '',
    sentAt: o.sentAt,
    sentByName: o.sentByName || '',
    procurement: step(o.procurement),
    accounts: step(o.accounts),
    link: customerLink(q),
  };
}
