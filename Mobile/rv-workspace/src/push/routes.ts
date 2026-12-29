/**
 * Where a tapped notification (or a notification-centre line) opens. The server
 * sends an app path ("/tasks/<id>"); this checks it against the screens that
 * exist and what this person may open, so a stale or odd path never lands on
 * a blank "not found" screen. Pure — tested in tests/push.test.ts.
 */
import { canOpenOrders, type Access } from '../lib/roles';

const ID = '[A-Za-z0-9_-]{1,40}';
const TASK = new RegExp(`^/tasks/(${ID})$`);
const JOB = new RegExp(`^/jobs/(${ID})$`);
const LEAD = new RegExp(`^/leads/(${ID})$`);
const META_LEAD = new RegExp(`^/meta-leads/(${ID})$`);
const DM = /^\/instagram-chat\/\d{3,32}$/;
const ORDER = new RegExp(`^/orders/(${ID})$`);
const EVENT = new RegExp(`^/calendar/event/(${ID})$`);
const QUOTATION = new RegExp(`^/quotations/(${ID})$`);
const PAYMENT = new RegExp(`^/payments/(${ID})$`);
const RETURN = new RegExp(`^/return/(${ID})$`);
const ENQUIRY = new RegExp(`^/enquiry/(${ID})$`);
const TRAINING = new RegExp(`^/training/(${ID})$`);
const PROBLEM = new RegExp(`^/problems/(${ID})$`);

/** The notification centre: always there, and every line is listed in it. */
export const FALLBACK = '/inbox';

type RouteAccess = Pick<Access, 'tasks' | 'orderLists' | 'delays' | 'hotSoup'> & Partial<Pick<Access,
  'workQueues' | 'calendar' | 'websiteLeads' | 'metaLeads' | 'salesInbox' | 'roavPoints' | 'quotations' | 'payments' | 'returnQueues'
  | 'learning' | 'enquiries' | 'bankTransfers' | 'extraCharges' | 'calls' | 'whatsappChats'>>;

export function routeFor(path: unknown, access: RouteAccess): string {
  if (typeof path !== 'string') return FALLBACK;
  const p = path.trim();
  if (TASK.test(p) || JOB.test(p)) return access.tasks ? p : FALLBACK;
  if (ORDER.test(p)) {
    // A work queue opens orders too: the marketing head has no order list, but
    // answers out-of-stock website orders from "Customer decisions".
    if (canOpenOrders(access)) return p;
    return access.delays ? '/delays' : FALLBACK;
  }
  // GTM: new and waiting customers, and the sales reminders.
  if (LEAD.test(p)) return access.websiteLeads ? p : FALLBACK;
  if (META_LEAD.test(p)) return access.metaLeads ? p : FALLBACK;
  if (p === '/leads' || p === '/meta-leads') return access.websiteLeads || access.metaLeads ? '/leads' : FALLBACK;
  if (p === '/sales-inbox' || DM.test(p)) return access.salesInbox ? p : FALLBACK;
  if (p === '/roav-points') return access.roavPoints ? p : FALLBACK;
  if (p === '/calls') return access.calls ? p : FALLBACK;
  if (p === '/whatsapp-chats') return access.whatsappChats ? p : FALLBACK;
  // Follow-ups on other work: the record itself, else My delays, which lists it.
  const orDelays = (ok: unknown) => (ok ? p : access.delays ? '/delays' : FALLBACK);
  if (QUOTATION.test(p)) return orDelays(access.quotations);
  if (PAYMENT.test(p)) return orDelays(access.payments);
  if (RETURN.test(p)) return orDelays(access.returnQueues?.length);
  if (ENQUIRY.test(p)) return orDelays(access.enquiries);
  if (p === '/bank-transfers') return orDelays(access.bankTransfers);
  if (p === '/extra-charges') return orDelays(access.extraCharges);
  if (PROBLEM.test(p)) return p; // every signed-in person has the problems log
  if (TRAINING.test(p)) return access.learning ? p : FALLBACK;
  if (EVENT.test(p)) return access.calendar ? p : FALLBACK;
  if (p === '/delays') return access.delays ? p : FALLBACK;
  if (p === '/hot-soup') return access.hotSoup ? p : FALLBACK;
  if (p === '/calendar') return access.calendar ? p : FALLBACK;
  if (p === '/tasks') return access.tasks ? p : FALLBACK;
  return FALLBACK;
}
