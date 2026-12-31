/**
 * Alerts for the sales team (owner, 2026-12-19): a lead given to you, a lead nobody
 * touched twice (to the GTM head), a WhatsApp customer waiting, a missed call.
 *
 *   no storms    one alert per person per sweep, however many leads it carries: the
 *                ~20 leads that arrive overnight reach each person at opening time as ONE
 *                "6 new leads for you", not six pop-ups
 *   once         every alert follows a compare-and-set that only one sweep wins (the
 *                hand-out, the move, the claim on the chat / call), and the phone line
 *                is keyed per person per minute (notifyWorkspace writes a key once)
 *   private      the customer's FIRST name, product, tab and lead kind — never the full
 *                name or the number (owner, 2026-12-19: the seller must know who to call
 *                before opening; the rest stays off the lock screen)
 *   per lead     a lead reaches each person at most once, ever (models/LeadAlert.js
 *                claims it first), and queues that person's one reminder
 *                (services/leadAutoAssign/leadAlerts.js)
 *   two places   the panel's browser pop-up (pushService) and the RV Workspace phone
 *                app (workspacePush), group "Leads and customers waiting", mutable
 *   admin        never: the admin oversees; a lead missed twice goes to the GTM head
 *
 * Best effort: the hand-out is already saved, so a failed alert is logged, not thrown.
 */
import * as Sentry from '@sentry/node';
import userRepository from '../../repositories/userRepository.js';
import { STAFF_TEAMS } from '../../config/staff.js';
import { LEAD_AUTO_ASSIGN } from '../../config/leadConstants.js';
import { formatTimeIST } from '../../utils/datetime.js';
import { addOfficeMinutes } from '../../utils/officeHours.js';
import leadAlertRepository from '../../repositories/leadAlertRepository.js';
import { sendToUsers } from '../pushService.js';
import { notifyWorkspace } from '../workspacePush/index.js';

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const PANEL = { meta: '/team/meta-leads?view=mine', website: '/team/leads?view=mine' };
const APP = { meta: '/meta-leads', website: '/leads' };
const SOURCE_LABEL = {
  consultation: 'consultation', payment_pending: 'left at payment', payment_failed: 'payment failed',
  payment_cancelled: 'payment cancelled', order_cancelled: 'cancelled order', cart_abandoned: 'cart left',
  backorder_waitlist: 'waiting list', partner_application: 'partner application', instagram_comment: 'Instagram comment',
  instagram_dm: 'Instagram message',
  phone_call: 'phone call',
  qr_coupon: 'QR coupon',
  gift_coupon: 'Gift coupon',
};

/** Office minutes after an alert before its one reminder (owner, 2026-12-19). */
export const REMINDER_MIN = 15;

/** Pure: what one lead is, in a few words. "Meta · Thar grill (thar)" / "Website · consultation" / "Instagram comment". */
export function leadLabel(l) {
  if (l.source === 'meta') return `Meta · ${l.product || 'enquiry'}${l.tab ? ` (${l.tab})` : ''}`;
  if (l.primarySource === 'instagram_comment' || l.primarySource === 'instagram_dm') return SOURCE_LABEL[l.primarySource];
  return `Website · ${SOURCE_LABEL[l.primarySource] || 'lead'}`;
}

/** Pure: the customer's first name only (never the full name), or ''. */
export function firstName(name) {
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  // A phone number or an Instagram handle typed as the name is not a first name.
  if (!/\p{L}/u.test(first) || /^[@+]|\d{3}/.test(first)) return '';
  return first.length > 30 ? first.slice(0, 30) : first;
}

/** Pure: "Asha · Meta · Thar grill (thar)" — who, then what. */
export const whoAndWhat = (l) => [firstName(l.name), leadLabel(l)].filter(Boolean).join(' · ');

/** Pure: the phone screen and panel list one lead opens. */
export const leadPath = (l) => `${APP[l.source]}/${l.leadId}`;
export const leadUrl = (l) => PANEL[l.source];

/** Pure: the bundle for one person — title, text, where a tap goes. */
export function bundleFor(leads, now) {
  const due = leads.map((l) => new Date(l.dueAt).getTime()).filter(Number.isFinite);
  const by = due.length ? formatTimeIST(new Date(Math.min(...due))) : '';
  const moved = leads.filter((l) => l.fromName).length;
  const one = leads.length === 1 ? leads[0] : null;
  const title = one
    ? (one.fromName ? `Lead moved to you: ${one.fromName} did not touch it` : `New ${one.source === 'meta' ? 'Meta' : 'website'} lead for you`)
    : `${plural(leads.length, 'new lead', 'new leads')} for you${moved ? ` (${moved} moved from others)` : ''}`;
  const what = one ? whoAndWhat(one) : summarize(leads);
  const text = `${what}.${by ? ` Call or message by ${by}, or it moves to the next person.` : ''}`;
  const kinds = new Set(leads.map((l) => l.source));
  const only = kinds.size === 1 ? [...kinds][0] : null;
  return {
    title,
    text,
    url: only ? PANEL[only] : '/team/sales-inbox',
    path: one ? leadPath(one) : (only ? APP[only] : '/leads'),
    tag: `leads-new-${now.getTime()}`,
  };
}

function summarize(leads) {
  const meta = leads.filter((l) => l.source === 'meta').length;
  const web = leads.length - meta;
  return [meta && plural(meta, 'Meta lead', 'Meta leads'), web && plural(web, 'website lead', 'website leads')].filter(Boolean).join(', ');
}

/** Send one person's bundle to their browser and their phone. */
export async function deliver(userId, b, { kind, key }, deps) {
  await Promise.all([
    deps.send([{ userId, url: b.url }], { title: b.title, body: b.text, tag: b.tag }),
    deps.notify([{ user: userId, key, kind, title: b.title, text: b.text, path: b.path }]),
  ]);
}

const groupBy = (rows, keyOf) => rows.reduce((m, r) => {
  const k = keyOf(r);
  if (k) m.set(k, [...(m.get(k) || []), r]);
  return m;
}, new Map());

/**
 * Of these hand-outs, the ones whose owner was never alerted about that lead (claimed
 * now, with that person's one reminder queued). A lead that comes back to someone who
 * already had it is not told twice.
 */
export async function claimOwners(rows, now) {
  const dueAt = addOfficeMinutes(now, REMINDER_MIN);
  const kept = [];
  for (const l of rows) {
    const owner = idOf(l.owner);
    if (!owner) continue;
    try {
      const won = await leadAlertRepository.claim({ source: l.source, leadId: l.leadId, people: [{ user: owner, why: 'owner' }], at: now, dueAt });
      if (won.length) kept.push(l);
    } catch (err) {
      // One lead's claim failing must not silence the others' alerts.
      console.error(`[LeadAutoAssign] alert for ${l.source} lead ${l.leadId} not claimed:`, err.message);
      Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'alert-claim' } });
    }
  }
  return kept;
}

/**
 * The sweep's hand-outs and moves → one alert per person; missed-twice → one alert
 * per GTM head. Never throws. → { people, heads }
 */
export async function sendLeadAlerts({ assigned = [], moved = [], missed = [] }, now, deps = {}) {
  const d = { send: sendToUsers, notify: notifyWorkspace, heads: () => userRepository.findTeamHeads([STAFF_TEAMS.SALES]), claimOwners, ...deps };
  const out = { people: 0, heads: 0 };
  const minute = Math.floor(now.getTime() / 60_000);
  try {
    const byOwner = groupBy(await d.claimOwners([...assigned, ...moved], now), (l) => idOf(l.owner));
    for (const [userId, leads] of byOwner) {
      const key = leads.length === 1 ? `lead:${leads[0].source}:${leads[0].leadId}` : `lead-new:${minute}`;
      await deliver(userId, bundleFor(leads, now), { kind: 'lead_assigned', key }, d);
      out.people += 1;
    }
    if (missed.length) {
      const heads = await d.heads();
      const title = `${plural(missed.length, 'lead was', 'leads were')} not touched by two people`;
      const text = `${missed.slice(0, 5).map((l) => `${leadLabel(l)} — with ${l.fromName}`).join('; ')}${missed.length > 5 ? `; and ${missed.length - 5} more` : ''}. Please follow up with them.`;
      const kinds = new Set(missed.map((l) => l.source));
      const only = kinds.size === 1 ? [...kinds][0] : null;
      const b = { title, text, url: only ? PANEL[only].replace('?view=mine', '') : '/team/sales-inbox', path: only ? APP[only] : '/leads', tag: `leads-missed-${now.getTime()}` };
      for (const h of heads) {
        await deliver(idOf(h), b, { kind: 'lead_missed', key: `lead-missed:${minute}` }, d);
        out.heads += 1;
      }
    }
  } catch (err) {
    console.error('[LeadAutoAssign] alerts failed (ignored):', err.message);
    Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'alerts' } });
  }
  return out;
}

/** "Customer is waiting" / "Missed call" bundles, one per person. Never throws. */
export async function sendWaitingAlerts({ chats = [], calls = [], late = [] }, now, deps = {}) {
  const d = { send: sendToUsers, notify: notifyWorkspace, heads: () => userRepository.findTeamHeads([STAFF_TEAMS.SALES]), ...deps };
  const out = { chats: 0, calls: 0, late: 0 };
  const minute = Math.floor(now.getTime() / 60_000);
  try {
    const heads = (chats.some((c) => !c.owner) || calls.some((c) => !c.callback?.owner) || late.length) ? await d.heads() : [];
    const route = (ownerId) => (ownerId ? [idOf(ownerId)] : heads.map(idOf));

    const chatsFor = new Map();
    for (const c of chats) for (const u of route(c.owner)) chatsFor.set(u, (chatsFor.get(u) || 0) + 1);
    for (const [userId, count] of chatsFor) {
      const b = {
        title: count === 1 ? 'A WhatsApp customer is waiting for you' : `${count} WhatsApp customers are waiting for you`,
        text: `They wrote and no one has replied yet. Reply from the panel within ${LEAD_AUTO_ASSIGN.touchMin} minutes.`,
        url: '/team/whatsapp-chats', path: '/whatsapp-chats', tag: `chat-waiting-${now.getTime()}`,
      };
      await deliver(userId, b, { kind: 'chat_waiting', key: `chat-waiting:${minute}` }, d);
      out.chats += 1;
    }

    const callsFor = new Map();
    for (const c of calls) for (const u of route(c.callback?.owner)) callsFor.set(u, (callsFor.get(u) || 0) + 1);
    for (const [userId, count] of callsFor) {
      const b = {
        title: count === 1 ? 'Missed call: please call back' : `${count} missed calls: please call back`,
        text: 'Open "To call back" on the Calls page.',
        url: '/team/calls?view=callback', path: '/calls', tag: `call-missed-${now.getTime()}`,
      };
      await deliver(userId, b, { kind: 'call_missed', key: `call-missed:${minute}` }, d);
      out.calls += 1;
    }

    // Nobody called back in time: the GTM head, as one line.
    if (late.length) {
      const names = [...new Set(late.map((c) => c.callback?.ownerName).filter(Boolean))].slice(0, 4);
      const b = {
        title: `${plural(late.length, 'missed call was', 'missed calls were')} not called back in time`,
        text: `${names.length ? `Waiting on ${names.join(', ')}. ` : 'Nobody has taken them yet. '}Open "To call back" on the Calls page.`,
        url: '/team/calls?view=callback', path: '/calls', tag: `call-late-${now.getTime()}`,
      };
      for (const h of heads) {
        await deliver(idOf(h), b, { kind: 'call_overdue', key: `call-late:${minute}` }, d);
        out.late += 1;
      }
    }
  } catch (err) {
    console.error('[LeadAutoAssign] waiting alerts failed (ignored):', err.message);
    Sentry.captureException(err, { tags: { component: 'lead-auto-assign', step: 'waiting-alerts' } });
  }
  return out;
}
