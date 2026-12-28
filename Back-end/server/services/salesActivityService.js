/**
 * GTM activity and the daily follow-up target (owner 2026-12-17).
 *
 * WHAT COUNTS AS A COMPLETED FOLLOW-UP — one customer, one real contact, with a
 * result, on one India day:
 *   - recording how a follow-up went on a website/WhatsApp lead or a Meta lead:
 *       Responded, WhatsApp, Converted, Not interested, Others (needs a note) → counts;
 *       No response → counts ONLY if this person pressed Call, or sent a WhatsApp
 *       message from the panel, to that customer earlier the same day — so tapping
 *       "No response" down a list proves nothing and counts nothing;
 *   - a WhatsApp message from the panel that WhatsApp accepted (state sent).
 * Each customer counts once per person per day, whatever else happens: a second
 * outcome, a second message, the same customer as a lead AND a chat — still 1.
 * A failed message, a practice-mode draft, opening a lead: 0.
 *
 * Also recorded, for the admin's per-person report: every panel WhatsApp message sent,
 * and every Call button tap (once per customer per 10 minutes). A tap is not proof a
 * call connected — the panel has no phone system; the screen says "Call taps".
 *
 * Recording never fails the action it follows (a sale must not fail because a
 * counter could not be written); a failure is logged loudly instead.
 *
 * Badges and streaks are for motivation ONLY: they are not Roav Points and never
 * money (Roav Points turn into salary; a count that can be pushed must not).
 */
import AppError from '../utils/AppError.js';
import repo, { activityId, MONTHLY_SALES_TARGET_MAX, SALES_TARGET_MAX } from '../repositories/salesActivityRepository.js';
import userRepository from '../repositories/userRepository.js';
import leadRepository from '../repositories/leadRepository.js';
import metaLeadRepository from '../repositories/metaLeadRepository.js';
import salesRepRepository from '../repositories/salesRepRepository.js';
import { STAFF_TEAMS, gtmRoleOf } from '../config/staff.js';
import { DEFAULT_OFFICE } from '../config/followUp.js';
import { FOLLOW_UP_STATUS_KEYS } from '../config/leadConstants.js';
import { istDayKey, istMidnight, isWorkday } from './followUp/officeClock.js';
import { toE164India } from '../utils/identity.js';

const DAY_MS = 86_400_000;
const CALL_BUCKET_MS = 10 * 60 * 1000;
/** The longest date range the team report covers (about a quarter). */
export const MAX_REPORT_DAYS = 92;
/** How far back a streak is looked for. A longer streak shows as "60+". */
export const STREAK_LOOKBACK_DAYS = 60;
/** Outcomes that are a contact by themselves. No response needs a call / message first. */
export const SELF_EVIDENT_OUTCOMES = Object.freeze(['responded', 'whatsapp', 'converted', 'not_interested', 'other']);

const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const fail = (message, status) => new AppError(message, status, { expose: true });
const dayOf = (at) => istDayKey(istMidnight(new Date(at).getTime()));

/** The same customer whatever the source: last 10 digits of the phone. */
export function customerKey(phone, fallback = '') {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return fallback ? `id:${fallback}` : '';
}

export const isGtm = (user) => user?.role === 'staff' && user.staff?.active === true && user.staff.team === STAFF_TEAMS.SALES;
/** The admin and the GTM head see everyone's numbers; nobody else does. */
export const maySeeTeamActivity = (user) => user?.role === 'admin' || (isGtm(user) && gtmRoleOf(user) === 'head');

async function safely(what, fn) {
  try {
    return await fn();
  } catch (err) {
    console.error(`[SalesActivity] ${what} not counted: ${err.message}`);
    return false;
  }
}

/**
 * A follow-up outcome was saved (website/WhatsApp lead or Meta lead).
 * @returns {Promise<boolean>} true when it counted toward today's target
 */
export function recordFollowUpOutcome({ user, source, subjectId, phone, outcome, at = new Date() }) {
  return safely('follow-up', async () => {
    if (!user?._id || !FOLLOW_UP_STATUS_KEYS.includes(outcome)) return false;
    const customer = customerKey(phone, subjectId);
    if (!customer) return false;
    const day = dayOf(at);
    if (!SELF_EVIDENT_OUTCOMES.includes(outcome) && !(await repo.contactedToday(day, idOf(user._id), customer))) return false;
    return repo.add({
      _id: activityId(day, idOf(user._id), 'follow_up', customer),
      day, user: user._id, userName: user.name || '', kind: 'follow_up', source, subjectId: String(subjectId || ''), customer, outcome, at,
    });
  });
}

/** A WhatsApp message from the panel was accepted by WhatsApp: a message AND (once a day) a follow-up. */
export function recordMessageSent({ user, phone, key, at = new Date() }) {
  return safely('message', async () => {
    if (!user?._id || !key) return false;
    const customer = customerKey(phone);
    if (!customer) return false;
    const day = dayOf(at);
    const base = { day, user: user._id, userName: user.name || '', source: 'whatsapp', subjectId: String(toE164India(phone) || phone), customer, at };
    const isNew = await repo.add({ ...base, _id: activityId(day, idOf(user._id), 'message', customer, String(key).slice(0, 80)), kind: 'message' });
    await repo.add({ ...base, _id: activityId(day, idOf(user._id), 'follow_up', customer), kind: 'follow_up', outcome: 'whatsapp' });
    return isNew;
  });
}

/**
 * POST /staff/sales-activity/calls { source, id } — the Call button was pressed. The
 * number is read from our own record (never trusted from the browser).
 */
export async function recordCallTap(user, body = {}, now = new Date()) {
  if (!isGtm(user) && user?.role !== 'admin') throw fail('Only the GTM team records calls.', 403);
  const source = typeof body.source === 'string' ? body.source : '';
  const id = typeof body.id === 'string' ? body.id.slice(0, 100) : '';
  if (!['lead', 'meta_lead', 'whatsapp'].includes(source) || !id) throw fail('Which customer was called?', 400);
  let phone = '';
  if (source === 'whatsapp') phone = toE164India(id) || '';
  else if (source === 'lead') phone = (await leadRepository.phoneOf(id)) || '';
  else phone = (await metaLeadRepository.phoneOf(id)) || '';
  const customer = customerKey(phone);
  if (!customer) throw fail('That customer has no phone number.', 404);
  const day = dayOf(now);
  const bucket = Math.floor(now.getTime() / CALL_BUCKET_MS);
  const counted = await repo.add({
    _id: activityId(day, idOf(user._id), 'call', customer, String(bucket)),
    day, user: user._id, userName: user.name || '', kind: 'call', source, subjectId: id, customer, at: now,
  });
  return { counted };
}

/** India days [fromDay … toDay] (both included), oldest first. */
function daysBetween(fromDay, toDay) {
  const out = [];
  for (let t = Date.parse(`${fromDay}T00:00:00+05:30`); ; t += DAY_MS) {
    const day = istDayKey(istMidnight(t));
    out.push(day);
    if (day >= toDay || out.length > MAX_REPORT_DAYS + 1) break;
  }
  return out;
}

const emptyDay = (day) => ({ day, followUps: 0, messages: 0, calls: 0, taken: 0 });
const FIELD = { follow_up: 'followUps', message: 'messages', call: 'calls', take: 'taken' };
const workday = (day) => isWorkday(Date.parse(`${day}T00:00:00+05:30`), DEFAULT_OFFICE);

/**
 * Consecutive WORKDAYS at or above the target, ending today if today is already at it,
 * else yesterday's run (today is not over). Sundays and office holidays are skipped,
 * never break a run.
 */
export function streakOf(days, target, today) {
  const byDay = new Map(days.map((d) => [d.day, d.followUps]));
  const ordered = [...days].map((d) => d.day).sort().reverse();
  let streak = 0;
  for (const day of ordered) {
    if (!workday(day)) continue;
    const hit = (byDay.get(day) || 0) >= target;
    if (day === today && !hit) continue; // today is still going
    if (!hit) break;
    streak += 1;
  }
  return streak;
}

/** The badges this person holds, from the days we looked at. Motivation only. */
export function badgesOf({ days, target, streak, today }) {
  const todayCount = days.find((d) => d.day === today)?.followUps || 0;
  const best = Math.max(0, ...days.map((d) => d.followUps));
  const badges = [];
  if (todayCount >= target) badges.push({ key: 'target_today', label: `${target} today`, hint: "Today's target done" });
  if (best >= target) badges.push({ key: 'first_target', label: `First ${target}`, hint: 'Reached the daily target' });
  for (const n of [3, 5, 10, 20]) {
    if (streak >= n) badges.push({ key: `streak_${n}`, label: `${n}-day streak`, hint: `${n} workdays in a row at the target` });
  }
  if (best >= 100) badges.push({ key: 'century', label: '100 in a day', hint: '100 follow-ups in one day' });
  return badges;
}

const toDays = (rows, dayList) => {
  const map = new Map(dayList.map((d) => [d, emptyDay(d)]));
  for (const r of rows) {
    const d = map.get(r.day);
    if (d && FIELD[r.kind]) d[FIELD[r.kind]] += r.count;
  }
  return dayList.map((d) => map.get(d));
};

/** GET /staff/sales-activity/me — my day: counts, target, left, streak, badges, the last 7 days. */
export async function myDay(user, now = new Date()) {
  if (!isGtm(user) && user?.role !== 'admin') throw fail('The daily target is for the GTM team.', 403);
  const today = dayOf(now);
  const fromDay = istDayKey(istMidnight(now.getTime()) - STREAK_LOOKBACK_DAYS * DAY_MS);
  const [rows, target, overdue] = await Promise.all([
    repo.countsByDay(fromDay, today, user._id),
    repo.target(),
    // Meta and website leads carry "next follow-up by" deadlines; this person's that have passed.
    safely('overdue count', async () => {
      const [meta, website] = await Promise.all([
        metaLeadRepository.countOverdue(now, user._id),
        // Website leads are owned by a SalesRep (Lead.assignedRep), not a login.
        salesRepRepository.findByUser(user._id).then((rep) => (rep ? leadRepository.countOverdue(now, rep._id) : 0)),
      ]);
      return meta + website;
    }),
  ]);
  const days = toDays(rows, daysBetween(fromDay, today));
  const t = days[days.length - 1];
  const streak = streakOf(days, target.dailyFollowUps, today);
  return {
    day: today,
    target: target.dailyFollowUps,
    followUps: t.followUps,
    messages: t.messages,
    calls: t.calls,
    left: Math.max(0, target.dailyFollowUps - t.followUps),
    // New leads taken today, against their own target (owner 2026-12-18).
    taken: t.taken,
    takenTarget: target.dailyNewLeads,
    takenLeft: Math.max(0, target.dailyNewLeads - t.taken),
    // null when the count failed: the screen then shows nothing rather than a wrong 0.
    overdue: typeof overdue === 'number' ? overdue : null,
    streak,
    streakCapped: streak >= days.filter((d) => workday(d.day)).length,
    badges: badgesOf({ days, target: target.dailyFollowUps, streak, today }),
    week: days.slice(-7),
  };
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /staff/sales-activity/team?from=YYYY-MM-DD&to=YYYY-MM-DD — per GTM member, per
 * India day: follow-ups, new leads taken, messages, call taps; totals and days at target. Admin + GTM
 * head only. Default: today. At most MAX_REPORT_DAYS days.
 */
export async function teamActivity(user, params = {}, now = new Date()) {
  if (!maySeeTeamActivity(user)) throw fail('Only the admin and the GTM head can see everyone\'s numbers.', 403);
  const today = dayOf(now);
  const toDay = DAY_RE.test(params.to || '') ? params.to : today;
  const fromDay = DAY_RE.test(params.from || '') ? params.from : toDay;
  if (Number.isNaN(Date.parse(`${fromDay}T00:00:00Z`)) || Number.isNaN(Date.parse(`${toDay}T00:00:00Z`))) throw fail('Pick valid dates.', 400);
  if (fromDay > toDay) throw fail('The start date is after the end date.', 400);
  const span = Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${fromDay}T00:00:00Z`)) / DAY_MS) + 1;
  if (span > MAX_REPORT_DAYS) throw fail(`Pick at most ${MAX_REPORT_DAYS} days.`, 400);

  const [team, rows, target] = await Promise.all([
    userRepository.findActiveStaff(STAFF_TEAMS.SALES),
    repo.countsByDay(fromDay, toDay),
    repo.target(),
  ]);
  const dayList = daysBetween(fromDay, toDay);
  const byUser = new Map();
  for (const r of rows) {
    const k = idOf(r.user);
    if (!byUser.has(k)) byUser.set(k, []);
    byUser.get(k).push(r);
  }
  const people = team.map((m) => {
    const days = toDays(byUser.get(idOf(m._id)) || [], dayList);
    const totals = days.reduce((a, d) => ({
      followUps: a.followUps + d.followUps, messages: a.messages + d.messages, calls: a.calls + d.calls, taken: a.taken + d.taken,
    }), { followUps: 0, messages: 0, calls: 0, taken: 0 });
    const work = days.filter((d) => workday(d.day) && d.day <= today);
    return {
      id: idOf(m._id),
      name: m.name || '',
      head: gtmRoleOf(m) === 'head',
      totals,
      daysAtTarget: work.filter((d) => d.followUps >= target.dailyFollowUps).length,
      workdays: work.length,
      averagePerWorkday: work.length ? Math.round((totals.followUps / work.length) * 10) / 10 : 0,
      days,
    };
  });
  return { from: fromDay, to: toDay, target: target.dailyFollowUps, takenTarget: target.dailyNewLeads, people };
}

/** GET /staff/sales-activity/target — anyone in GTM may read it. */
export async function getTarget(user) {
  if (!isGtm(user) && user?.role !== 'admin') throw fail('The daily target is for the GTM team.', 403);
  return repo.target();
}

const TARGET_MAX = { dailyFollowUps: SALES_TARGET_MAX, dailyNewLeads: SALES_TARGET_MAX, monthlyTeamSales: MONTHLY_SALES_TARGET_MAX };

/** PUT /staff/sales-activity/target { dailyFollowUps?, dailyNewLeads?, monthlyTeamSales? } — the admin only. */
export async function setTarget(user, body = {}) {
  if (user?.role !== 'admin') throw fail('Only the admin can change the target.', 403);
  const values = {};
  for (const [field, max] of Object.entries(TARGET_MAX)) {
    if (body[field] === undefined) continue;
    const n = Number(body[field]);
    if (!Number.isInteger(n) || n < 1 || n > max) throw fail(`The target must be a whole number from 1 to ${max.toLocaleString('en-IN')}.`, 400);
    values[field] = n;
  }
  if (!Object.keys(values).length) throw fail('Which target should change?', 400);
  await repo.setTarget(values, user);
  return repo.target();
}

/**
 * A lead was taken (POST /staff/leads/:id/follow-up won, or a Meta lead claimed).
 * Counts once per lead per person per India day. Never throws: a failed count must
 * not undo the take.
 * @returns {Promise<boolean>} true when it counted toward today's "new leads taken"
 */
export function recordLeadTaken({ user, source, subjectId, at = new Date() }) {
  return safely('take', async () => {
    if (!user?._id || !['lead', 'meta_lead'].includes(source) || !subjectId) return false;
    const day = dayOf(at);
    const customer = `${source}:${String(subjectId)}`;
    return repo.add({
      _id: activityId(day, idOf(user._id), 'take', customer),
      day, user: user._id, userName: user.name || '', kind: 'take', source, subjectId: String(subjectId), customer, at,
    });
  });
}

export default { recordLeadTaken, recordFollowUpOutcome, recordMessageSent, recordCallTap, myDay, teamActivity, getTarget, setTarget };
