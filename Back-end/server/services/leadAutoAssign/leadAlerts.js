/**
 * New-lead phone alerts (owner, 2026-12-19): every new lead reaches a person's phone
 * at once, through the same two channels as every sales alert (alerts.js → the
 * panel's browser pop-up and the RV Workspace app). No second notification system.
 *
 *   given to a seller   the seller (alerts.js for automatic hand-outs and moves; here
 *                       for a GTM head or admin pressing "Give to")
 *   nobody has it       office hours (Mon–Sat): the GTM head and the GTM leads.
 *                       Outside them: the on-call person the admin picks on the GTM
 *                       report screen, or the GTM head while nobody is picked
 *   not opened          15 office minutes after an alert, if that person has not
 *                       opened the lead: ONE reminder. A seller's reminder only while
 *                       the lead is still theirs; a team / on-call reminder only while
 *                       nobody has the lead yet
 *
 *   once                every alert is claimed per lead per person first
 *                       (models/LeadAlert.js primary key), so retries, overlapping
 *                       sweeps and replicas send it once; a reminder is deleted by
 *                       the one caller that sends it
 *   staff only          nothing here ever writes to a customer
 *   best effort         the lead is already saved; a failed alert is logged, never thrown
 *
 * Leads: Meta (MetaLead) and Website (Lead — website signals and Instagram comments).
 */
import * as Sentry from '@sentry/node';
import AppError from '../../utils/AppError.js';
import leadAlertRepository from '../../repositories/leadAlertRepository.js';
import leadRepository from '../../repositories/leadRepository.js';
import metaLeadRepository from '../../repositories/metaLeadRepository.js';
import userRepository from '../../repositories/userRepository.js';
import { STAFF_TEAMS, gtmRoleOf } from '../../config/staff.js';
import { LEAD_AUTO_ASSIGN, NOT_AUTO_ASSIGNED_SOURCES } from '../../config/leadConstants.js';
import { addOfficeMinutes, isOfficeTime, lastOfficeClose } from '../../utils/officeHours.js';
import { sendToUsers } from '../pushService.js';
import { notifyWorkspace } from '../workspacePush/index.js';
import { REMINDER_MIN, deliver, leadPath, leadUrl, whoAndWhat } from './alerts.js';

const HOUR_MS = 3_600_000;
/**
 * A lead older than this when first seen is not "new" (and never floods a restart). After
 * days off it reaches back to when the office last closed: with nobody on call, those leads
 * are still waiting for their alert at reopening.
 */
export const UNASSIGNED_LOOKBACK_HOURS = 24;
/** Leads per source per sweep. Oldest first and including those already alerted, so it must
 *  hold a whole holiday weekend, or old ones would hide new ones. */
const UNASSIGNED_BATCH = 500;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const fail = (message, status) => new AppError(message, status, { expose: true });

const log = (step, err) => {
  console.error(`[LeadAlerts] ${step} failed (ignored):`, err.message);
  Sentry.captureException(err, { tags: { component: 'lead-alerts', step } });
};

/** Pure: "Meta", "Instagram" or "website". */
const kindWord = (l) => (l.source === 'meta' ? 'Meta' : (['instagram_comment', 'instagram_dm'].includes(l.primarySource) ? 'Instagram' : 'website'));

const defaults = (deps) => ({ send: sendToUsers, notify: notifyWorkspace, ...deps });

// ── who ──────────────────────────────────────────────────────────────────────

/** Office hours: the GTM head(s) and the GTM leads (sub-role 'lead'). Never the admin. */
export async function teamRecipients() {
  const gtm = await userRepository.findActiveStaff(STAFF_TEAMS.SALES);
  return gtm.filter((u) => ['head', 'lead'].includes(gtmRoleOf(u))).map((u) => idOf(u._id));
}

/** Outside office hours: the on-call person when one is picked and still with us, else the GTM head(s). */
export async function onCallRecipients() {
  const { userId } = await leadAlertRepository.onCall();
  if (userId) {
    const staff = await userRepository.findActiveStaff();
    if (staff.some((u) => idOf(u._id) === userId)) return [userId];
    console.warn('[LeadAlerts] the on-call person has left or is inactive; telling the GTM head');
  }
  return (await userRepository.findTeamHeads([STAFF_TEAMS.SALES])).map(idOf);
}

// ── words ────────────────────────────────────────────────────────────────────

/** Pure: the alert for leads nobody has yet. `when`: 'team' (office hours) or 'oncall'. */
export function unassignedBundle(leads, when, now) {
  const one = leads.length === 1 ? leads[0] : null;
  const kinds = new Set(leads.map((l) => l.source));
  const only = kinds.size === 1 ? [...kinds][0] : null;
  const after = when === 'oncall' ? ' (after office hours)' : '';
  const title = one
    ? `New ${kindWord(one)} lead${after}: nobody has it yet`
    : `${plural(leads.length, 'new lead', 'new leads')}${after}: nobody has them yet`;
  const what = one ? whoAndWhat(one) : leads.slice(0, 3).map(whoAndWhat).join('; ') + (leads.length > 3 ? `; and ${leads.length - 3} more` : '');
  const ask = when === 'oncall' ? 'Please call or message them now.' : 'Take it, or give it to someone in the team.';
  return {
    title,
    text: `${what}. ${ask}`,
    url: only ? leadUrl({ source: only }).replace('?view=mine', '?view=free') : '/team/sales-inbox',
    path: one ? leadPath(one) : (only === 'meta' ? '/meta-leads' : '/leads'),
    tag: `leads-unassigned-${now.getTime()}`,
  };
}

/** Pure: the one reminder. */
export function reminderBundle(leads, now) {
  const one = leads.length === 1 ? leads[0] : null;
  const title = one ? `Reminder: you have not opened this lead yet` : `Reminder: ${plural(leads.length, 'lead', 'leads')} not opened yet`;
  const what = one ? whoAndWhat(one) : leads.slice(0, 3).map(whoAndWhat).join('; ') + (leads.length > 3 ? `; and ${leads.length - 3} more` : '');
  const kinds = new Set(leads.map((l) => l.source));
  const only = kinds.size === 1 ? [...kinds][0] : null;
  return {
    title,
    text: `${what}. Sent ${REMINDER_MIN} minutes ago. Please open it and call the customer.`,
    url: only ? leadUrl({ source: only }) : '/team/sales-inbox',
    path: one ? leadPath(one) : (only === 'meta' ? '/meta-leads' : '/leads'),
    tag: `leads-reminder-${now.getTime()}`,
  };
}

const groupByUser = (pairs) => pairs.reduce((m, [user, lead]) => m.set(user, [...(m.get(user) || []), lead]), new Map());

// ── nobody has it ─────────────────────────────────────────────────────────────

/**
 * New leads nobody has → the team (office hours) or the on-call person (outside).
 * Skipped while the automatic hand-out is about to give them out (it tells the seller).
 * Never throws. → { leads, people }
 */
export async function alertUnassignedLeads(now, { handOutRunning = false } = {}, deps = {}) {
  const d = defaults(deps);
  const out = { leads: 0, people: 0 };
  if (handOutRunning) return out;
  try {
    const started = await leadAlertRepository.since(now);
    const lookback = Math.min(now.getTime() - UNASSIGNED_LOOKBACK_HOURS * HOUR_MS, lastOfficeClose(now).getTime());
    const from = new Date(Math.max(new Date(started).getTime(), lookback));
    const [meta, web] = await Promise.all([
      metaLeadRepository.findAutoAssignCandidates(from, UNASSIGNED_BATCH),
      leadRepository.findAutoAssignCandidates(from, UNASSIGNED_BATCH, NOT_AUTO_ASSIGNED_SOURCES),
    ]);
    const leads = [
      ...meta.map((l) => ({ source: 'meta', leadId: idOf(l._id), name: l.name, product: l.product, tab: l.tab })),
      ...web.map((l) => ({ source: 'website', leadId: idOf(l._id), name: l.name, primarySource: l.primarySource })),
    ];
    if (!leads.length) return out;
    const done = await leadAlertRepository.existing(leads.map((l) => `u|${l.source}|${l.leadId}`));
    const waiting = leads.filter((l) => !done.has(`u|${l.source}|${l.leadId}`));
    if (!waiting.length) return out;

    const when = isOfficeTime(now) ? 'team' : 'oncall';
    const people = when === 'team' ? await teamRecipients() : await onCallRecipients();
    if (!people.length) {
      console.warn('[LeadAlerts] nobody to tell about new leads (no GTM head / leads)');
      return out;
    }
    const won = await leadAlertRepository.markUnassigned(waiting, now);
    const dueAt = addOfficeMinutes(now, REMINDER_MIN);
    const pairs = [];
    for (const l of waiting.filter((x) => won.has(`u|${x.source}|${x.leadId}`))) {
      const fresh = await leadAlertRepository.claim({ source: l.source, leadId: l.leadId, people: people.map((u) => ({ user: u, why: when })), at: now, dueAt });
      for (const p of fresh) pairs.push([idOf(p.user), l]);
      out.leads += 1;
    }
    const minute = Math.floor(now.getTime() / 60_000);
    for (const [userId, list] of groupByUser(pairs)) {
      const key = list.length === 1 ? `lead-free:${list[0].source}:${list[0].leadId}` : `lead-free:${minute}`;
      await deliver(userId, unassignedBundle(list, when, now), { kind: 'lead_assigned', key }, d);
      out.people += 1;
    }
  } catch (err) {
    log('unassigned', err);
  }
  return out;
}

// ── given by hand ─────────────────────────────────────────────────────────────

/**
 * A GTM head or admin gave a lead to `owner` ("Give to" / reassign). One alert, once
 * per lead per person; not when someone gives it to themselves. Never throws.
 * `lead`: { source, leadId, name, product?, tab?, primarySource? }
 */
export async function alertLeadGiven(lead, owner, actor, now = new Date(), deps = {}) {
  const d = defaults(deps);
  try {
    const userId = idOf(owner);
    if (!userId || userId === idOf(actor)) return false;
    const won = await leadAlertRepository.claim({
      source: lead.source, leadId: lead.leadId, people: [{ user: userId, why: 'owner' }], at: now, dueAt: addOfficeMinutes(now, REMINDER_MIN),
    });
    if (!won.length) return false;
    const by = String(actor?.name || '').trim();
    const b = {
      title: `${by ? `${by} gave you` : 'You were given'} a ${kindWord(lead)} lead`,
      text: `${whoAndWhat(lead)}. Please call or message them now.`,
      url: leadUrl(lead),
      path: leadPath(lead),
      tag: `lead-given-${lead.leadId}`,
    };
    await deliver(userId, b, { kind: 'lead_assigned', key: `lead:${lead.source}:${lead.leadId}` }, d);
    return true;
  } catch (err) {
    log('given', err);
    return false;
  }
}

// ── opened / reminders ────────────────────────────────────────────────────────

/** `user` opened the lead: their reminder is cancelled. Never throws (callers `void` it). */
export async function markLeadOpened(source, leadId, user) {
  try {
    if (!idOf(user)) return;
    await leadAlertRepository.cancelReminder(source, leadId, user);
  } catch (err) {
    log('opened', err);
  }
}

/**
 * Reminders whose 15 office minutes are up → one bundle per person. Each is deleted by
 * the one caller that sends it, so it goes out once. Never throws. → { sent, dropped }
 */
export async function sendLeadReminders(now, deps = {}) {
  const d = defaults(deps);
  const out = { sent: 0, dropped: 0 };
  try {
    const due = await leadAlertRepository.dueReminders(now, LEAD_AUTO_ASSIGN.batch);
    const pairs = [];
    for (const r of due) {
      if (!(await leadAlertRepository.takeReminder(r._id))) continue; // another sweep has it
      const s = await leadAlertRepository.leadState(r.source, r.lead);
      const user = idOf(r.user);
      // The seller: only while the lead is still theirs. The team / on-call: only while nobody has it.
      const applies = s.open && (r.why === 'owner' ? s.owner === user : !s.owner);
      if (!applies) { out.dropped += 1; continue; }
      pairs.push([user, { source: r.source, leadId: idOf(r.lead), name: s.name, product: s.product, tab: s.tab, primarySource: s.primarySource }]);
    }
    const minute = Math.floor(now.getTime() / 60_000);
    for (const [userId, list] of groupByUser(pairs)) {
      const key = list.length === 1 ? `lead-remind:${list[0].source}:${list[0].leadId}` : `lead-remind:${minute}`;
      await deliver(userId, reminderBundle(list, now), { kind: 'lead_assigned', key }, d);
      out.sent += list.length;
    }
  } catch (err) {
    log('reminders', err);
  }
  return out;
}

// ── the on-call setting ───────────────────────────────────────────────────────

const isGtm = (u) => gtmRoleOf(u) !== null;

/** GET /staff/sales-activity/on-call — admin and the GTM head. The setting plus who can be picked. */
export async function getOnCall(actor) {
  if (actor?.role !== 'admin' && gtmRoleOf(actor) !== 'head') throw fail('Only the admin and the GTM head can see this.', 403);
  const [setting, gtm] = await Promise.all([leadAlertRepository.onCall(), userRepository.findActiveStaff(STAFF_TEAMS.SALES)]);
  return { ...setting, choices: gtm.filter(isGtm).map((u) => ({ id: idOf(u._id), name: u.name || '' })) };
}

/** PUT /staff/sales-activity/on-call { userId } — the admin only. Empty clears it (→ the GTM head). */
export async function setOnCall(actor, body = {}) {
  if (actor?.role !== 'admin') throw fail('Only the admin can change who is on call.', 403);
  const raw = body.userId == null ? '' : String(body.userId).trim();
  let person = null;
  if (raw) {
    const gtm = await userRepository.findActiveStaff(STAFF_TEAMS.SALES);
    person = gtm.find((u) => idOf(u._id) === raw && isGtm(u));
    if (!person) throw fail('Pick someone in the GTM team.', 400);
  }
  await leadAlertRepository.setOnCall(person, actor);
  return getOnCall(actor);
}
