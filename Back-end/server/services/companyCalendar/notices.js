/**
 * What the company calendar tells people: something new for them, a change, a cancellation, a
 * reminder; and changed holidays and salary dates. By website pop-up and in RV Team.
 *
 *   - A change is saved together with a waiting notice, which goes out NOTICE_WAIT_MIN later.
 *     Edits in between join it, so people hear once, about how it ended up. Something added
 *     and cancelled within that time is never mentioned.
 *   - Quiet hours: quiet.js.
 *   - Whoever made the change is not told about it, unless someone else changed it too.
 *   - Whoever made an event hears who cannot come. A yes or a maybe is only shown on the event.
 *   - While the calendar is switched off for staff only admins hear anything, per app.
 *   - RV Team is "only once" by a unique key. A website pop-up that is retried carries the
 *     same tag, so it replaces itself.
 */
import noticeRepo from '../../repositories/companyNoticeRepository.js';
import eventRepo from '../../repositories/companyEventRepository.js';
import userRepository from '../../repositories/userRepository.js';
import employeeRepository from '../../repositories/hr/employeeRepository.js';
import { COMPANY_KIND_LABELS, NOTICE_BATCH, NOTICE_RETRY_MIN, NOTICE_TRIES_MAX, NOTICE_WAIT_MIN } from '../../config/companyCalendar.js';
import { REMINDER_BATCH, REMINDER_LATE_MAX_MIN } from '../../config/salesCalendar.js';
import { isAdminUser } from '../../middleware/hrAuth.js';
import { isFeatureOn } from '../featureFlagService.js';
import { notifyEmployee } from '../hr/notify/index.js';
import { sendToUsers } from '../pushService.js';
import { formatDayMonthIST } from '../salesCalendar/format.js';
import { clock } from '../salesCalendar/notify.js';
import { addDays, startsAt, todayIST } from '../salesCalendar/when.js';
import { canEdit, idOf, isInvited, same } from './access.js';
import { isRuleDay, nextReminder, occurrences } from './occurrences.js';
import { sendTime } from './quiet.js';
import { dateOf, repliesOf, replyFor } from './replies.js';

const MIN_MS = 60_000;
const KEY = 'company-calendar';
const PAGE = '/team/company-calendar';
const LOOKAHEAD = 60;
const PARALLEL = 5;
const later = (now, min) => new Date(now.getTime() + min * MIN_MS);

// ── writing them down ────────────────────────────────────────────────────────

/** For repositories/companyEventRepository.js: the waiting row that commits with the change. */
export const eventNotice = (actor, before, id, now = new Date()) => ({
  _id: `event:${idOf(id)}`, event: id, was: before, sendAt: later(now, NOTICE_WAIT_MIN), by: actor._id, byName: actor.name || '',
});
/** HR's own records are saved by HR's services; a notice that cannot be written must not undo that. */
const jot = (row) => noticeRepo.add(row).catch((err) => console.error('[CompanyCalendar] notice not written:', err?.message));
export const noteHoliday = (actor, action, holiday, was = null, now = new Date()) => {
  const slim = (h) => h && { date: h.date, name: h.name, kind: h.kind || 'holiday', sites: (h.sites || []).map(String), optional: !!h.optional };
  return jot({ _id: 'holidays', sendAt: later(now, NOTICE_WAIT_MIN), by: actor._id, byName: actor.name || '', item: { at: now, action, holiday: slim(holiday), was: slim(was) } });
};
export const noteSalaryDate = (actor, month, was, now = new Date()) => jot({ _id: `salary:${month}`, was: { date: was }, sendAt: later(now, NOTICE_WAIT_MIN), by: actor._id, byName: actor.name || '' });

// ── sending ──────────────────────────────────────────────────────────────────

async function inTurn(list, fn) {
  for (let i = 0; i < list.length; i += PARALLEL) await Promise.all(list.slice(i, i + PARALLEL).map(fn));
}

/** @param {object[]} users with `_id`, `role` */
async function tell(users, { key, title, body, path = '', tag, reminder = false }) {
  if (!users.length) return 0;
  const [web, phone] = await Promise.all([isFeatureOn('team-panel', KEY), isFeatureOn('rv-team', KEY)]);
  const onWeb = users.filter((u) => web || isAdminUser(u));
  const onPhone = users.filter((u) => phone || isAdminUser(u));
  const text = { title: String(title).slice(0, 120), body: String(body).slice(0, 240) };
  const profiles = onPhone.length ? (await employeeRepository.findByUsers(onPhone.map((u) => u._id))).filter((p) => p.status !== 'exited') : [];
  await Promise.all([
    sendToUsers(onWeb.map((u) => ({ userId: u._id, url: `${PAGE}${path ? `?event=${path}` : ''}` })), { ...text, tag: tag || key }),
    inTurn(profiles, (p) => notifyEmployee({ employeeId: p._id, type: reminder ? 'calendar_reminder' : 'calendar', key: `${key}:${idOf(p._id)}`, ...text, path: path ? `/calendar/${path}` : '/calendar' })),
  ]);
  return users.length;
}

export function whenText({ day, endDay, startTime, endTime }) {
  const at = (d, t) => `${formatDayMonthIST(d)}${t ? `, ${clock(t)}` : ''}`;
  if (endDay && endDay !== day) return `${at(day, startTime)} to ${at(endDay, endTime)}`;
  return `${formatDayMonthIST(day)}, ${startTime ? `${clock(startTime)}${endTime ? ` to ${clock(endTime)}` : ''}` : 'all day'}`;
}
const REPEAT_TEXT = { workdays: 'every working day', weekly: 'every week', fortnightly: 'every two weeks', monthly: 'every month', custom: 'repeating' };
/** The dates still to come, soonest first. */
const ahead = (e, now) => (e.status === 'cancelled' ? [] : occurrences(e, addDays(todayIST(now), -1), addDays(todayIST(now), LOOKAHEAD)).filter((o) => startsAt(o) > now));
const isOver = (e, now) => !e.repeat && !ahead(e, now).length && (e.day > todayIST(now) ? false : e.endDay <= todayIST(now));
const describe = (e, now) => `${whenText(e.repeat ? ahead(e, now)[0] || e : e)}${e.repeat ? `, ${REPEAT_TEXT[e.repeat]}` : ''}`;

/** The person's own rule, in one comparable piece. Every date of the rule is read again when it differs. */
const ruleKey = (e) => (e.repeat === 'custom' && e.rule ? JSON.stringify([e.rule.freq, e.rule.every, [...(e.rule.weekdays || [])], e.rule.by || 'date']) : '');

/** What changed for somebody who already knew about it; null = nothing worth a message. */
export function changeText(was, e, now) {
  const same = (...fields) => fields.every((f) => (was[f] || '') === (e[f] || ''));
  if (!same('day', 'endDay', 'startTime', 'endTime', 'repeat') || ruleKey(was) !== ruleKey(e)) return { title: `New time: ${e.title}`, body: `Now ${describe(e, now)}` };
  const old = new Map((was.exceptions || []).map((x) => [x.day, x]));
  const key = (x) => JSON.stringify([!!x?.cancelled, x?.toDay || '', x?.startTime || '', x?.endTime || '', x?.title ?? null, x?.description ?? null, x?.location ?? null]);
  const moved = (e.exceptions || []).filter((x) => key(x) !== key(old.get(x.day)));
  const back = (was.exceptions || []).filter((x) => x.cancelled && !(e.exceptions || []).some((y) => y.day === x.day) && x.day >= todayIST(now) && isRuleDay(e, x.day));
  if (back.length) return { title: `Back on: ${e.title}`, body: `${back.slice(0, 3).map((x) => formatDayMonthIST(x.day)).join(', ')} will happen after all` };
  const coming = moved.filter((x) => (x.cancelled ? x.day : x.toDay) >= todayIST(now) || x.day >= todayIST(now));
  if (coming.length) {
    const line = (x) => (x.cancelled ? `${formatDayMonthIST(x.day)} is cancelled` : `${formatDayMonthIST(x.day)} is now ${whenText({ day: x.toDay, startTime: x.startTime, endTime: x.endTime })}`);
    return { title: `${coming.every((x) => x.cancelled) ? 'Cancelled for one date' : 'Changed'}: ${e.title}`.replace('for one date', coming.length > 1 ? `for ${coming.length} dates` : 'for one date'), body: `${coming.slice(0, 3).map(line).join('. ')}${coming.length > 3 ? ` and ${coming.length - 3} more` : ''}. The other dates stay.` };
  }
  if (!same('repeatUntil')) {
    if (e.repeatUntil && e.repeatUntil < todayIST(now)) return { title: `Cancelled: ${e.title}`, body: 'There are no more dates.' };
    return { title: `Changed: ${e.title}`, body: e.repeatUntil ? `It now runs until ${formatDayMonthIST(e.repeatUntil)}` : 'It no longer has an end date' };
  }
  if (!same('title')) return { title: `Changed: ${e.title}`, body: `It was called ${was.title}. ${describe(e, now)}` };
  if (!same('location')) return { title: `New place: ${e.title}`, body: `${e.location ? `Now at ${e.location}` : 'No place set'}. ${describe(e, now)}` };
  if (!same('description', 'kind')) return { title: `Details changed: ${e.title}`, body: describe(e, now) };
  return null;
}

async function sendEvent(row, users, now) {
  const e = await eventRepo.findById(row.event);
  const { was } = row;
  // Its calendar was closed: it is off everyone's calendar, without a message for each event.
  if (!e || e.status === 'closed' || ((!was || was.status === 'cancelled') && e.status === 'cancelled')) return;
  const alone = row.by.length === 1 ? idOf(row.by[0]) : '';
  const others = users.filter((u) => idOf(u._id) !== alone);
  const had = was ? others.filter((u) => isInvited(u, was)) : [];
  const has = e.status === 'live' ? others.filter((u) => isInvited(u, e)) : [];
  const knew = new Set(had.map((u) => idOf(u._id)));
  const still = new Set(has.map((u) => idOf(u._id)));
  const send = (list, part, msg) => tell(list, { key: `cal:${idOf(e._id)}:r${e.rev}:${part}`, tag: `company-calendar-${idOf(e._id)}`, path: idOf(e._id), ...msg });

  if (e.status === 'cancelled') {
    if (isOver({ ...was, status: 'live' }, now)) return;
    await send(had, 'off', { title: `Cancelled: ${was.title}`, body: `${describe({ ...was, status: 'live' }, now)}${e.cancelNote ? `. ${e.cancelNote}` : ''}` });
    return;
  }
  if (isOver(e, now) && (!was || isOver(was, now))) return;
  // They were told it was cancelled; now it is on again.
  if (was?.status === 'cancelled') { await send(has, 'back', { title: `Back on: ${e.title}`, body: describe(e, now) }); return; }
  await send(has.filter((u) => !knew.has(idOf(u._id))), 'new', { title: `New ${COMPANY_KIND_LABELS[e.kind].replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}: ${e.title}`, body: `${describe(e, now)}${row.byName ? `. Added by ${row.byName}` : ''}` });
  // They can no longer open it, so the message does not link to it.
  await send(had.filter((u) => !still.has(idOf(u._id))), 'out', { title: `You are no longer on: ${was?.title}`, body: was ? describe(was, now) : '', path: '' });
  const change = was && changeText(was, e, now);
  if (change) await send(has.filter((u) => knew.has(idOf(u._id))), 'chg', change);
}

/** To whoever made the event: who said no in the last few minutes, and has not changed their mind. */
async function sendReplies(row, users, now) {
  const e = await eventRepo.findById(row.event);
  const maker = e && users.find((u) => same(u._id, e.createdBy));
  if (!maker || e.status !== 'live') return;
  const asked = new Set((row.items || []).map((i) => `${idOf(i.user)}|${i.onDay}`));
  const no = repliesOf(e).filter((r) => r.answer === 'no' && asked.has(`${idOf(r.user)}|${r.onDay || ''}`));
  if (!no.length) return;
  const names = [...new Set(no.map((r) => r.name || 'Someone'))];
  const line = (r) => {
    const o = r.onDay ? dateOf(e, r.onDay) : null;
    return [names.length > 1 && r.name, o ? whenText(o) : describe(e, now), canEdit(maker, e) && r.note].filter(Boolean).join(', ');
  };
  await tell([maker], {
    key: `cal:${idOf(e._id)}:no:${row.createdAt.getTime()}:${row.seq}`, tag: `company-calendar-no-${idOf(e._id)}`, path: idOf(e._id),
    title: `${names.length === 1 ? names[0] : `${names.length} people`} cannot come: ${e.title}`, body: no.slice(0, 4).map(line).join('. '),
  });
}

async function sendHolidays(row, users, now) {
  const today = todayIST(now);
  // Added and removed again, or changed twice: only how each one ended up.
  const net = new Map();
  for (const { action, holiday, was } of row.items || []) {
    const id = (h) => `${h.date}|${h.name}`;
    const from = was || (action === 'removed' ? holiday : null);
    const first = from && net.has(id(from)) ? net.get(id(from)).was : from;
    if (from) net.delete(id(from));
    const now2 = action === 'removed' ? null : holiday;
    if (first || now2) net.set(id(now2 || holiday), { was: first, now: now2 });
  }
  const changes = [...net.values()].filter((c) => JSON.stringify(c.was) !== JSON.stringify(c.now) && ((c.now?.date ?? '') >= today || (c.was?.date ?? '') >= today));
  if (!changes.length) return;
  const profiles = await employeeRepository.findByUsers(users.map((u) => u._id), 'user workSites');
  const sitesOf = new Map(profiles.map((p) => [idOf(p.user), (p.workSites || []).map(String)]));
  const forUser = (u, h) => !!h && (!h.sites.length || h.sites.some((s) => (sitesOf.get(idOf(u._id)) || []).includes(s)));
  const isHome = (h) => h?.kind === 'work_from_home';
  const line = ({ was, now: h }) => (!h ? [isHome(was) ? `No longer work from home: ${was.name}` : `Holiday removed: ${was.name}`, isHome(was) ? `${formatDayMonthIST(was.date)} is a normal office day` : `${formatDayMonthIST(was.date)} is a working day again`]
    : isHome(h) ? [`Everyone works from home: ${h.name}`, `${formatDayMonthIST(h.date)}${was && was.date !== h.date ? `, not ${formatDayMonthIST(was.date)}` : ''}`]
    : !was || isHome(was) ? [`New holiday: ${h.name}`, `${formatDayMonthIST(h.date)}${h.optional ? ', optional' : ''}`]
      : was.date !== h.date ? [`Holiday moved: ${h.name}`, `Now ${formatDayMonthIST(h.date)}, not ${formatDayMonthIST(was.date)}`] : [`Holiday changed: ${h.name}`, formatDayMonthIST(h.date)]);
  const groups = new Map();
  for (const u of users) {
    if (row.by.length === 1 && idOf(row.by[0]) === idOf(u._id)) continue;
    const mine = changes.map((c, i) => (forUser(u, c.now) || forUser(u, c.was) ? i : -1)).filter((i) => i >= 0);
    if (mine.length) groups.set(mine.join(), [...(groups.get(mine.join()) || []), u]);
  }
  for (const [which, list] of groups) {
    const mine = which.split(',').map((i) => changes[i]);
    const [title, body] = mine.length === 1 ? line(mine[0]) : [`${mine.length} holidays were added or changed`, mine.slice(0, 4).map((c) => line(c).join(', ')).join('. ')];
    await tell(list, { key: `holidays:${row.createdAt.getTime()}:${row.seq}`, title, body });
  }
}

async function sendSalary(row, users, now) {
  const { salaryDateOf } = await import('../hr/salaryDate.js'); // it writes notices through this file
  const month = row._id.slice('salary:'.length);
  const { date } = await salaryDateOf(month);
  if (date === row.was.date || (date < todayIST(now) && row.was.date < todayIST(now))) return;
  const name = new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', timeZone: 'UTC' });
  await tell(users.filter((u) => row.by.length > 1 || idOf(u._id) !== idOf(row.by[0])), {
    key: `${row._id}:${row.createdAt.getTime()}:${row.seq}`, title: `Salary date for ${name} changed`, body: `Now ${formatDayMonthIST(date)}, not ${formatDayMonthIST(row.was.date)}`,
  });
}

const soonest = (list) => list.reduce((a, b) => (!a || b < a ? b : a), null);
/** The start that decides whether a notice may wait for the morning: of the old time or the new. */
async function urgentStart(row, now) {
  if (!row.event) return null;
  const e = await eventRepo.findById(row.event);
  return soonest([e, row.was && { ...row.was, status: 'live' }].filter(Boolean).flatMap((x) => ahead(x, now).slice(0, 1).map(startsAt)));
}

/** Every minute (cronService): the notices that are due. */
export async function runCompanyNotices(now = new Date()) {
  const out = { sent: 0, waiting: 0, failed: 0 };
  let users = null;
  for (const due of await noticeRepo.due(now, NOTICE_BATCH)) {
    try {
      const at = sendTime(now, await urgentStart(due, now));
      if (at > now) { await noticeRepo.putOff(due, at); out.waiting += 1; continue; }
      const row = await noticeRepo.claim(due, later(now, NOTICE_RETRY_MIN));
      if (!row) continue;
      if (row.tries > NOTICE_TRIES_MAX) {
        console.error(`[CompanyCalendar] gave up on notice ${row._id} after ${NOTICE_TRIES_MAX} tries`);
        await noticeRepo.finish(row, { was: row.was, sendAt: later(now, NOTICE_WAIT_MIN) });
        continue;
      }
      users ??= await userRepository.findChatUsers();
      const sentAs = row.event ? await eventRepo.findById(row.event) : null;
      await (row._id.startsWith('replies:') ? sendReplies : row.event ? sendEvent : row._id === 'holidays' ? sendHolidays : sendSalary)(row, users, now);
      await noticeRepo.finish(row, { was: row.event ? sentAs : row.was, sendAt: later(now, NOTICE_WAIT_MIN) });
      out.sent += 1;
    } catch (err) {
      out.failed += 1; // stays in the outbox, tried again in NOTICE_RETRY_MIN
      console.error(`[CompanyCalendar] notice ${due._id} failed:`, err?.message);
    }
  }
  return out;
}

/**
 * Every minute: the reminders that are due. Claimed before sending, so two runs or a restart
 * send one. One that is over an hour late, or whose event has started, is dropped.
 */
export async function runCompanyReminders(now = new Date()) {
  const out = { sent: 0, dropped: 0, waiting: 0 };
  let users = null;
  for (const e of await eventRepo.dueReminders(now, REMINDER_BATCH)) {
    try {
      const o = e.remindDay && occurrences(e, addDays(todayIST(now), -1), addDays(todayIST(now), LOOKAHEAD)).find((x) => x.onDay === e.remindDay);
      const starts = o ? startsAt(o) : null;
      const at = sendTime(now, starts);
      if (starts && at > now && at < starts) { if (await eventRepo.moveReminder(e, { remindAt: at, remindDay: e.remindDay, remindMin: e.remindMin ?? null })) out.waiting += 1; continue; }
      if (!(await eventRepo.moveReminder(e, nextReminder(e, now)))) continue;
      // An all-day event has no start to be late for: its reminder may have been set when the office opened later.
      if (!starts || (o.startTime && starts < later(now, -1)) || now - new Date(e.remindAt) > REMINDER_LATE_MAX_MIN * MIN_MS) { out.dropped += 1; continue; }
      users ??= await userRepository.findChatUsers();
      await tell(users.filter((u) => isInvited(u, e) && replyFor(e, o, u._id) !== 'no'), {
        reminder: true, key: `cal:${idOf(e._id)}:remind:${o.onDay}:${starts.getTime()}${e.remindMin == null ? '' : `:${e.remindMin}`}`, tag: `company-calendar-${idOf(e._id)}`, path: idOf(e._id), title: `Reminder: ${o.title || e.title}`, body: [whenText(o), o.location ?? e.location].filter(Boolean).join('. '),
      });
      out.sent += 1;
    } catch (err) {
      console.error(`[CompanyCalendar] reminder ${idOf(e._id)} failed:`, err?.message);
    }
  }
  return out;
}
