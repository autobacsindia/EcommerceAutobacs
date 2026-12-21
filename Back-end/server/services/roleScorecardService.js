/**
 * Weekly role scorecard (owner priority item 11, 2026-12-20): a short card per
 * person for one India week (Monday 00:00 IST → next Monday 00:00 IST), built ONLY
 * from numbers the panel already records. No new tracking, no schema change.
 *
 * Who sees what:
 *   - a member      their own card only;
 *   - a team head   every card in their team;
 *   - the admin     every team (optionally one, ?team=). Admins have no card:
 *                   they oversee, they never hold work.
 *
 * What is on a card depends on the person's role:
 *   - GTM sellers (head, leads, executives — canSell): leads taken, leads followed
 *     up, first reply to a Meta lead, WhatsApp reply time, quotations made (and how
 *     many from a lead), quotations won, paid orders — plus the two below;
 *   - GTM customer support: leads followed up, WhatsApp reply time — plus the two below;
 *   - everyone: hot soup (went late / close calls finished in time) and tasks
 *     (done this week; overdue right now, for the current week only).
 *
 * Times are OFFICE minutes (Mon–Sat 10:00–18:00 IST, the one office clock in
 * config/followUp.js), so a lead taken at 5:50 pm and answered at 10:05 next
 * morning waited 15 minutes, not 16 hours.
 *
 * People: active staff not past their last day (resigned people are on Past
 * members instead), who had joined by the end of the week. Someone who joined
 * during the week is marked "joined …" so a thin card is not read as a bad week.
 */
import mongoose from 'mongoose';
import AppError from '../utils/AppError.js';
import repo from '../repositories/roleScorecardRepository.js';
import { STAFF_TEAM_LABELS, STAFF_TEAM_VALUES, canSell, gtmRoleOf, staffRoleLabel } from '../config/staff.js';
import { DEFAULT_OFFICE } from '../config/followUp.js';
import { istDayKey, istMidnight, officeMinutesBetween } from './followUp/officeClock.js';

const DAY_MS = 86_400_000;
const IST_MS = 330 * 60_000;
/** People per page (the whole company fits in one today; the cursor keeps it bounded). */
export const PAGE_SIZE = 50;
/** How far back a week can be asked for. */
export const MAX_WEEKS_BACK = 12;

const fail = (message, status = 400) => new AppError(message, status, { expose: true });
const idOf = (v) => (v == null ? '' : String(v._id ?? v));
const isAdmin = (u) => u?.role === 'admin';
const isActiveStaff = (u) => u?.role === 'staff' && u.staff?.active === true;

/* ── The week ─────────────────────────────────────────────────────────────── */

/** Monday 00:00 IST (as epoch ms) of the India week holding `t`. */
export function weekStartOf(t) {
  const midnight = istMidnight(t);
  const weekday = new Date(midnight + IST_MS).getUTCDay(); // 0 = Sunday
  return midnight - ((weekday + 6) % 7) * DAY_MS;
}

/**
 * The week asked for (`YYYY-MM-DD`, any day of it), or the current one. Refuses a
 * malformed date, a future week, and one older than MAX_WEEKS_BACK.
 */
export function resolveWeek(param, now = new Date()) {
  const current = weekStartOf(now.getTime());
  let start = current;
  if (param != null && param !== '') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(param))) throw fail('Pick a week by a date like 2026-12-14.');
    const t = Date.parse(`${param}T00:00:00+05:30`);
    if (!Number.isFinite(t) || istDayKey(istMidnight(t)) !== param) throw fail('That date does not exist.');
    start = weekStartOf(t);
  }
  if (start > current) throw fail('That week has not started yet.');
  if (start < current - MAX_WEEKS_BACK * 7 * DAY_MS) throw fail(`Only the last ${MAX_WEEKS_BACK} weeks can be shown.`);
  const from = new Date(start);
  const to = new Date(start + 7 * DAY_MS);
  return {
    from, to,
    startDay: istDayKey(start),
    endDay: istDayKey(start + 6 * DAY_MS),
    current: start === current,
    previous: start - 7 * DAY_MS >= current - MAX_WEEKS_BACK * 7 * DAY_MS ? istDayKey(start - 7 * DAY_MS) : null,
    next: start < current ? istDayKey(start + 7 * DAY_MS) : null,
  };
}

/** 'YYYY-MM-DD' and 'YYYY-MM-DD HH:mm' for `now` in India (the task due keys). */
export function istKeys(now) {
  const s = new Date(now.getTime() + IST_MS).toISOString();
  return { todayKey: s.slice(0, 10), nowKey: `${s.slice(0, 10)} ${s.slice(11, 16)}` };
}

/* ── Who may see whom ─────────────────────────────────────────────────────── */

/**
 * The people this actor may see: { teams, onlyId, scope }. A member: themself.
 * A head: their team. The admin: every team, or the one asked for.
 */
export function scopeOf(actor, params = {}) {
  if (isAdmin(actor)) {
    const team = params.team ? String(params.team) : null;
    if (team && !STAFF_TEAM_VALUES.includes(team)) throw fail('Unknown team.');
    return { scope: 'all', teams: team ? [team] : null, onlyId: null };
  }
  if (!isActiveStaff(actor)) throw fail('Not authorized.', 403);
  if (actor.staff.isHead) return { scope: 'team', teams: [actor.staff.team], onlyId: null };
  return { scope: 'self', teams: [actor.staff.team], onlyId: actor._id };
}

/** Which numbers a person's card has: 'seller', 'support' (GTM, not selling) or 'team'. */
export function cardKind(user) {
  if (canSell(user)) return 'seller';
  if (gtmRoleOf(user)) return 'support';
  return 'team';
}

/* ── Small pure helpers ───────────────────────────────────────────────────── */

export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return Math.round(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
}

/** Office minutes from taking a Meta lead to its first follow-up, per first follow-up. */
export function firstReplyOfficeMinutes(firsts, office = DEFAULT_OFFICE) {
  return (firsts || [])
    .filter((f) => f && typeof f.min === 'number' && f.at)
    .map((f) => {
      const at = new Date(f.at);
      return officeMinutesBetween(new Date(at.getTime() - f.min * 60_000), at, office);
    });
}

const countMap = (rows, key = 'n') => new Map(rows.map((r) => [idOf(r._id), r[key] || 0]));

function parseCursor(cursor) {
  if (cursor == null || cursor === '') return null;
  if (!mongoose.isValidObjectId(cursor)) throw fail('Bad page cursor.');
  return new mongoose.Types.ObjectId(String(cursor));
}

/* ── The scorecard ────────────────────────────────────────────────────────── */

/** GET /staff/scorecard?week=YYYY-MM-DD&team=&cursor= */
export async function roleScorecard(actor, params = {}, now = new Date()) {
  const { scope, teams, onlyId } = scopeOf(actor, params);
  const week = resolveWeek(params.week, now);
  const afterId = parseCursor(params.cursor);
  const { from, to } = week;

  const page = await repo.people({ teams, onlyId, before: to, afterId, limit: PAGE_SIZE + 1 });
  const hasMore = page.length > PAGE_SIZE;
  const people = page.slice(0, PAGE_SIZE);
  const nextCursor = hasMore ? idOf(people[people.length - 1]._id) : null;
  const base = { scope, team: teams?.length === 1 ? teams[0] : null, week: publicWeek(week, now), people: [], nextCursor };
  if (!people.length) return base;

  const ids = people.map((u) => u._id);
  const gtmIds = people.filter((u) => cardKind(u) !== 'team').map((u) => u._id);
  const sellerIds = people.filter((u) => cardKind(u) === 'seller').map((u) => u._id);
  const { todayKey, nowKey } = istKeys(now);
  const none = Promise.resolve([]);

  const reps = sellerIds.length ? await repo.repsOf(sellerIds) : [];
  const userOfRep = new Map(reps.map((r) => [idOf(r._id), idOf(r.user)]));

  const [
    webTaken, metaTaken, webFollow, metaFollow, replyDays,
    made, won, orders, soupLate, soupInTime, tasksDone, tasksOverdue,
  ] = await Promise.all([
    reps.length ? repo.websiteLeadsTaken(reps.map((r) => r._id), from, to) : none,
    sellerIds.length ? repo.metaLeadsTaken(sellerIds, from, to) : none,
    gtmIds.length ? repo.websiteFollowUps(gtmIds, from, to) : none,
    gtmIds.length ? repo.metaFollowUps(gtmIds, from, to) : none,
    gtmIds.length ? repo.replyDays(gtmIds, week.startDay, week.endDay) : none,
    sellerIds.length ? repo.quotesMade(sellerIds, from, to) : none,
    sellerIds.length ? repo.quotesWon(sellerIds, from, to) : none,
    sellerIds.length ? repo.paidOrders(sellerIds, from, to) : none,
    repo.soupLate(ids, from, to),
    repo.soupInTime(ids, from, to),
    repo.tasksDone(ids, from, to),
    week.current ? repo.tasksOverdue(ids, todayKey, nowKey) : none,
  ]);

  const webTakenBy = new Map();
  webTaken.forEach((r) => {
    const u = userOfRep.get(idOf(r._id));
    if (u) webTakenBy.set(u, (webTakenBy.get(u) || 0) + r.n);
  });
  const metaTakenBy = countMap(metaTaken);
  const webFollowBy = countMap(webFollow);
  const metaFollowBy = new Map(metaFollow.map((r) => [idOf(r._id), r]));
  const replyBy = new Map();
  replyDays.forEach((d) => {
    const k = idOf(d.user);
    const p = replyBy.get(k) || { replies: 0, officeMinutes: 0 };
    p.replies += d.replies || 0;
    p.officeMinutes += d.officeMinutes || 0;
    replyBy.set(k, p);
  });
  const madeBy = new Map(made.map((r) => [idOf(r._id), r]));
  const wonBy = new Map(won.map((r) => [idOf(r._id), r]));
  const ordersBy = new Map(orders.map((r) => [idOf(r._id), r]));
  const lateBy = countMap(soupLate);
  const inTimeBy = countMap(soupInTime);
  const doneBy = countMap(tasksDone);
  const overdueBy = countMap(tasksOverdue);

  base.people = people.map((u) => {
    const id = idOf(u._id);
    const kind = cardKind(u);
    const addedAt = u.staff?.addedAt ? new Date(u.staff.addedAt) : null;
    const card = {
      userId: id,
      name: u.name || 'Team member',
      team: u.staff.team,
      teamLabel: STAFF_TEAM_LABELS[u.staff.team] || u.staff.team,
      role: staffRoleLabel(u) || 'Member',
      kind,
      joinedOn: addedAt && addedAt >= from ? istDayKey(istMidnight(addedAt.getTime())) : null,
      hotSoup: { late: lateBy.get(id) || 0, inTime: inTimeBy.get(id) || 0 },
      tasks: { done: doneBy.get(id) || 0, overdue: week.current ? overdueBy.get(id) || 0 : null },
      leads: null,
      whatsapp: null,
      quotes: null,
      orders: null,
    };
    if (kind === 'team') return card;

    const meta = metaFollowBy.get(id);
    const firsts = firstReplyOfficeMinutes(meta?.firsts);
    const reply = replyBy.get(id);
    card.leads = {
      taken: kind === 'seller' ? (webTakenBy.get(id) || 0) + (metaTakenBy.get(id) || 0) : null,
      followedUp: (webFollowBy.get(id) || 0) + (meta?.leads || 0),
      firstReplies: firsts.length,
      firstReplyOfficeMinutes: median(firsts),
    };
    card.whatsapp = { replies: reply?.replies || 0, avgOfficeMinutes: reply?.replies ? Math.round(reply.officeMinutes / reply.replies) : null };
    if (kind === 'seller') {
      const m = madeBy.get(id);
      const w = wonBy.get(id);
      const o = ordersBy.get(id);
      card.quotes = { made: m?.made || 0, fromLeads: m?.fromLeads || 0, madeValue: m?.value || 0, won: w?.won || 0, wonValue: w?.value || 0 };
      card.orders = { paid: o?.orders || 0, value: o?.value || 0 };
    }
    return card;
  });
  return base;
}

function publicWeek(week, now) {
  return {
    start: week.startDay,
    end: week.endDay,
    from: week.from,
    to: week.to,
    current: week.current,
    asOf: week.current ? now : week.to,
    previous: week.previous,
    next: week.next,
  };
}

export default { roleScorecard, resolveWeek, scopeOf, cardKind, weekStartOf, median, firstReplyOfficeMinutes, istKeys };
