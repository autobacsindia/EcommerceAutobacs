/**
 * GTM metrics (owner 2026-12-16): two separate numbers per GTM member. Only the admin
 * and the GTM head may see them; everyone else gets 403 (tests/gtmMetrics.test.js).
 *
 * 1. Average reply time — OFFICE minutes (Mon–Sat, the one office
 *    clock in config/followUp.js) from the first customer WhatsApp message no person
 *    had answered yet, to this person's reply from the panel. The AI answering in
 *    between does not stop the clock: it replies at any hour by design; this
 *    measures the team. A message sent with no customer waiting is not a reply.
 *    Counted when the reply is sent (models/GtmReplyDay.js).
 *    Not counted: replies typed in the Waplify app instead of our panel (we do not
 *    see who sent them).
 *
 * 2. Closing rate — sales closed ÷ customers responded to, in the same period:
 *      responded = WhatsApp chats this person sent a message on + website/WhatsApp
 *                  leads and Meta leads they recorded a follow-up on (distinct each);
 *      closed    = paid orders credited to them (Order.salesUser), created in the
 *                  period.
 *    A rate, not a funnel: a sale may come from a customer outside the period.
 */
import AppError from '../utils/AppError.js';
import gtmMetricsRepository from '../repositories/gtmMetricsRepository.js';
import metaLeadRepository from '../repositories/metaLeadRepository.js';
import userRepository from '../repositories/userRepository.js';
import { STAFF_TEAMS, gtmRoleOf } from '../config/staff.js';
import { DEFAULT_OFFICE } from '../config/followUp.js';
import { officeHoursText } from '../config/officeHours.js';
import { istDayKey, istMidnight, officeMinutesBetween } from './followUp/officeClock.js';

export const GTM_METRIC_DAYS = Object.freeze([7, 30, 90]);
const DAY_MS = 86_400_000;
const idOf = (v) => (v == null ? '' : String(v._id ?? v));

/** The admin and the GTM head, nobody else. */
export const maySeeGtmMetrics = (user) => user?.role === 'admin' || (user?.role === 'staff' && user.staff?.active === true && gtmRoleOf(user) === 'head');

/**
 * The reply-time part of one sent panel reply, from the chat as it was before the
 * reply: office minutes the oldest unanswered customer message waited, or null when
 * no customer was waiting (a second message, a follow-up nudge).
 */
export function waitOf(messages, sentAt, office = DEFAULT_OFFICE) {
  let lastPerson = -Infinity;
  for (const m of messages || []) {
    if (m.dir === 'out' && m.by === 'staff' && (m.state === 'sent' || m.state === 'shadow')) lastPerson = Math.max(lastPerson, new Date(m.at).getTime());
  }
  const waiting = (messages || [])
    .filter((m) => m.dir === 'in' && new Date(m.at).getTime() > lastPerson && new Date(m.at).getTime() <= new Date(sentAt).getTime())
    .map((m) => new Date(m.at).getTime());
  if (!waiting.length) return null;
  return officeMinutesBetween(new Date(Math.min(...waiting)), sentAt, office);
}

/** Called after a panel reply is sent. Never throws: metrics must not fail a send. */
export async function recordPanelReply({ user, phone, messagesBefore, sentAt = new Date() }) {
  try {
    if (!user?._id) return;
    await gtmMetricsRepository.recordReply({
      userId: user._id, phone, day: istDayKey(istMidnight(new Date(sentAt).getTime())), officeMinutes: waitOf(messagesBefore, sentAt),
    });
  } catch (err) {
    console.warn(`[GtmMetrics] Reply not counted: ${err.message}`);
  }
}

/** GET /staff/gtm-metrics?days=7|30|90 */
export async function gtmMetrics(actor, params = {}, now = new Date()) {
  if (!maySeeGtmMetrics(actor)) throw new AppError('Only the admin and the GTM head can see GTM metrics.', 403, { expose: true });
  const days = GTM_METRIC_DAYS.includes(Number(params.days)) ? Number(params.days) : 30;
  // Whole India days: today and the days before it.
  const to = new Date(istMidnight(now.getTime()) + DAY_MS);
  const from = new Date(to.getTime() - days * DAY_MS);
  const fromDay = istDayKey(from.getTime());
  const toDay = istDayKey(to.getTime() - DAY_MS);

  const [team, replyDays, leadFollowUps, metaFollowUps, sales] = await Promise.all([
    userRepository.findActiveStaff(STAFF_TEAMS.SALES),
    gtmMetricsRepository.replyDays(fromDay, toDay),
    gtmMetricsRepository.leadFollowUps(from, to),
    // Grouped in the database (one row per person), not every log entry of the period.
    metaLeadRepository.followUpLeadsByPerson(from, to),
    gtmMetricsRepository.paidSales(from, to),
  ]);

  const people = new Map();
  const person = (userId, name = '') => {
    const key = idOf(userId);
    if (!people.has(key)) people.set(key, { userId: key, name, replies: 0, officeMinutes: 0, chats: new Set(), leads: new Set(), metaLeads: new Set(), closed: 0 });
    const p = people.get(key);
    if (name && !p.name) p.name = name;
    return p;
  };
  team.filter((u) => gtmRoleOf(u) !== null).forEach((u) => person(u._id, u.name));
  replyDays.forEach((d) => {
    const p = person(d.user);
    p.replies += d.replies || 0;
    p.officeMinutes += d.officeMinutes || 0;
    (d.chats || []).forEach((c) => p.chats.add(c));
  });
  leadFollowUps.forEach((g) => g.leads.forEach((l) => person(g._id).leads.add(idOf(l))));
  metaFollowUps.forEach((r) => r.leads.forEach((l) => person(r._id, r.name).metaLeads.add(idOf(l))));
  sales.forEach((s) => { person(s._id).closed += s.orders; });

  const rows = [...people.values()].map((p) => {
    const responded = p.chats.size + p.leads.size + p.metaLeads.size;
    return {
      userId: p.userId,
      name: p.name || 'Former member',
      replyTime: { replies: p.replies, avgOfficeMinutes: p.replies ? Math.round(p.officeMinutes / p.replies) : null },
      closing: {
        responded, chats: p.chats.size, leads: p.leads.size, metaLeads: p.metaLeads.size,
        closed: p.closed, ratePercent: responded ? Math.round((1000 * p.closed) / responded) / 10 : null,
      },
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  return {
    days, from, to,
    definitions: {
      replyTime: `Office minutes (Mon–Sat ${officeHoursText()} IST) from the first customer WhatsApp message no person had answered, to the reply from the panel. AI replies do not stop the clock. Replies typed in the Waplify app are not counted.`,
      closing: 'Paid orders credited to the person, created in the period, divided by the customers they responded to (WhatsApp chats they messaged + leads and Meta leads they recorded a follow-up on).',
    },
    people: rows,
  };
}

export default { gtmMetrics, recordPanelReply, waitOf, maySeeGtmMetrics };
