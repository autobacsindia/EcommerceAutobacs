/**
 * Phone notifications for the Autobacs Team app (Expo push).
 *
 *   notifyEmployee()  — records ONE HrNotification per event key, then queues
 *                       delivery on the notifications queue (BullMQ). Never
 *                       throws and never slows the action that called it.
 *   deliverNotification() — the queue job: sends to the employee's phones.
 *
 * Idempotent end to end:
 *   - the event key is unique (HrNotification.key): a retried decision, a
 *     second cron run or a double click finds the row and queues nothing;
 *   - the job id is the row id, so a double enqueue is one job;
 *   - a job retry skips tokens Expo already accepted (`sentTo`), and a row no
 *     longer `queued` is never sent again.
 *
 * Fail-soft: no phones → status `no_device`; Expo down → the job throws and
 * BullMQ retries (3 attempts, backoff); Redis down → delivered inline, best
 * effort. A token Expo calls DeviceNotRegistered is deleted; MAX_FAILURES
 * refusals in a row delete it too. An exited employee gets nothing.
 *
 * Triggers (call sites):
 *   leave decided     services/hr/leave/requests.js decideLeave → notifyLeaveDecided
 *   on-duty decided  services/hr/leave/onDuty.js decideOnDuty → notifyOnDutyDecided
 *   request waiting  ./approvalAlerts.js notifyApprovers (leave, on-duty, work from home)
 *   cancelled by HR  cancelLeave / cancelOnDuty → notifyAwayCancelled
 *   missed clock-out  ./cronJobs.js daily → sendMissedPunchReminders
 *   payslip ready     payroll calls notifyPayslipReady
 *   task given / @me  services/staffTaskService.js toInboxAll → notifyTaskInbox
 */
import mongoose from 'mongoose';
import teamPushRepository from '../../../repositories/hr/teamPushRepository.js';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import { getNotificationsQueue } from '../../../queue/queues.js';
import AppError from '../../../utils/AppError.js';
import { sendExpoPush, ExpoTransportError, EXPO_TOKEN_RE } from './expoPush.js';
import { unreadCount } from './inbox.js';
import { openPathOf } from './openPath.js';
import { isMuted } from './alertChoices.js';
import { getsReminders, officeUserIds } from '../attendance/adminExempt.js';

export const HR_PUSH_JOB = 'hr-team-push';
export const MAX_FAILURES = 3;

const fail = (message, status) => new AppError(message, status, { expose: true });
const isDup = (err) => err?.code === 11000 || err?.cause?.code === 11000;
const DEVICE_RE = /^[A-Za-z0-9_-]{8,100}$/;
const log = (...a) => { if (process.env.NODE_ENV !== 'test') console.log('[hr-push]', ...a); };
const warn = (...a) => { if (process.env.NODE_ENV !== 'test') console.warn('[hr-push]', ...a); };

// ── tokens ───────────────────────────────────────────────────────────────────

/** The app registers its Expo token at sign-in and on every launch. */
export async function registerPushToken(employee, user, input = {}) {
  const token = String(input.token || '').trim();
  const deviceId = String(input.deviceId || '').trim();
  const platform = String(input.platform || '');
  if (!EXPO_TOKEN_RE.test(token)) throw fail('Invalid push token', 400);
  if (!DEVICE_RE.test(deviceId)) throw fail('Invalid device id', 400);
  if (!['ios', 'android'].includes(platform)) throw fail("platform must be 'ios' or 'android'", 400);

  const set = { token, platform, user: user?._id || null, lastSeenAt: new Date() };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await teamPushRepository.releaseToken(token, employee._id, deviceId);
      await teamPushRepository.upsertToken(employee._id, deviceId, set);
      return { registered: true };
    } catch (err) {
      // Two launches racing on the same token/device: the second loses the
      // unique index once; one retry settles it.
      if (!isDup(err) || attempt === 1) throw err;
    }
  }
  return { registered: true };
}

export async function unregisterPushToken(employee, deviceId) {
  if (!DEVICE_RE.test(String(deviceId || ''))) throw fail('Invalid device id', 400);
  await teamPushRepository.removeDevice(employee._id, String(deviceId));
  return { registered: false };
}

// ── send ─────────────────────────────────────────────────────────────────────

async function enqueue(id) {
  try {
    await getNotificationsQueue().add(HR_PUSH_JOB, { id: String(id) }, { jobId: `hrpush-${id}` });
  } catch (err) {
    // Redis unreachable: deliver inline, off the request path, best effort.
    warn(`queue unavailable (${err.message}); sending inline`);
    setImmediate(() => { deliverNotification(id).catch((e) => warn(`inline send failed: ${e.message}`)); });
  }
}

/**
 * Record + queue one notification. Returns { status: 'queued'|'duplicate'|'skipped'|'error' }.
 * Never throws.
 */
export async function notifyEmployee({ employeeId, type, key, title, body, path = '/' }) {
  try {
    if (!mongoose.isValidObjectId(employeeId) || !key || !type || !title || !body) return { status: 'skipped' };
    let row;
    try {
      row = await teamPushRepository.createNotification({
        key: String(key).slice(0, 200), employee: employeeId, type, title: String(title).slice(0, 120), body: String(body).slice(0, 300), path,
      });
    } catch (err) {
      if (isDup(err)) return { status: 'duplicate' };
      throw err;
    }
    await enqueue(row._id);
    return { status: 'queued', id: String(row._id) };
  } catch (err) {
    warn(`notify ${type} ${key} failed: ${err.message}`);
    return { status: 'error' };
  }
}

/** The queue job. Throws only on an Expo transport failure (so BullMQ retries). */
export async function deliverNotification(id, { fetchImpl } = {}) {
  const n = await teamPushRepository.findNotification(id);
  if (!n || n.status !== 'queued') return { status: n?.status || 'missing' };

  const employee = await employeeRepository.findById(n.employee);
  if (!employee || employee.status === 'exited') {
    await teamPushRepository.finishNotification(n._id, { status: 'no_device', error: 'employee not active' });
    return { status: 'no_device' };
  }
  // Switched off by this admin or HR person: it stays in their list, the phone stays quiet.
  if (await isMuted(employee, n.type)) {
    await teamPushRepository.finishNotification(n._id, { status: 'no_device', error: 'switched off by the person' });
    return { status: 'muted' };
  }
  const already = new Set(n.sentTo || []);
  const tokens = (await teamPushRepository.tokensFor(n.employee)).map((t) => t.token).filter((t) => !already.has(t));
  if (!tokens.length) {
    const status = already.size ? 'sent' : 'no_device';
    await teamPushRepository.finishNotification(n._id, { status, sentAt: already.size ? new Date() : null });
    return { status };
  }

  // iOS app-icon badge = unread in the app's list (this row included). Android
  // launchers count notifications themselves. A count failure never blocks the send.
  const badge = await unreadCount({ _id: n.employee }).catch(() => undefined);
  const openPath = openPathOf(n);
  const messages = tokens.map((to) => ({
    to, title: n.title, body: n.body, data: { type: n.type, path: n.path, id: String(n._id), ...(openPath ? { openPath } : {}) },
    ...(typeof badge === 'number' && badge > 0 ? { badge } : {}),
  }));
  const results = await sendExpoPush(messages, fetchImpl ? { fetchImpl } : undefined); // ExpoTransportError → retry

  const ok = tokens.filter((_, i) => results[i]?.ok);
  const gone = tokens.filter((_, i) => results[i]?.gone);
  const refused = tokens.filter((_, i) => !results[i]?.ok && !results[i]?.gone);
  if (ok.length) {
    await teamPushRepository.markSentTo(n._id, ok);
    await teamPushRepository.resetFailures(ok);
  }
  if (gone.length) await teamPushRepository.removeTokens(gone);
  if (refused.length) {
    await teamPushRepository.bumpFailures(refused);
    await teamPushRepository.removeFailing(MAX_FAILURES);
  }
  const delivered = ok.length + already.size > 0;
  const error = refused.length ? results.find((r) => r && !r.ok && !r.gone)?.error || '' : '';
  await teamPushRepository.finishNotification(n._id, delivered
    ? { status: 'sent', sentAt: new Date(), error }
    : { status: gone.length && !refused.length ? 'no_device' : 'failed', error: error || 'device gone' });
  log(`${n.type} ${n.key}: ${ok.length} sent, ${gone.length} gone, ${refused.length} refused`);
  return { status: delivered ? 'sent' : 'failed', sent: ok.length, gone: gone.length, refused: refused.length };
}

export { ExpoTransportError };

// ── events ───────────────────────────────────────────────────────────────────

const fmtDate = (s) => {
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};
export const dayRange = (from, to) => (from === to ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`);

/** Leave reached its final state (approved by the last step, or rejected). */
export function notifyLeaveDecided({ employeeId, requestId, from, to, decision, typeName = 'Leave' }) {
  const approved = decision === 'approved';
  return notifyEmployee({
    employeeId,
    type: 'leave_decided',
    key: `leave:${requestId}:${decision}`,
    title: approved ? 'Leave approved' : 'Leave not approved',
    body: approved
      ? `Your ${typeName} for ${dayRange(from, to)} is approved.`
      : `Your ${typeName} for ${dayRange(from, to)} was not approved. Open the app to see why.`,
    path: '/leave',
  });
}

/** On-duty reached its final state (approved by the last step, or rejected). Same shape as leave. */
export function notifyOnDutyDecided({
  employeeId, requestId, from, to, decision, kind = 'on_duty',
}) {
  const approved = decision === 'approved';
  const home = kind === 'work_from_home';
  return notifyEmployee({
    employeeId,
    type: 'on_duty_decided',
    key: `on_duty:${requestId}:${decision}`,
    title: `${home ? 'Work from home' : 'On-duty'} ${approved ? 'approved' : 'not approved'}`,
    body: approved
      ? (home
        ? `Work from home for ${dayRange(from, to)} is approved. Clock in and out from home at your usual times.`
        : `Your on-duty for ${dayRange(from, to)} is approved. It counts as present.`)
      : `Your ${home ? 'work from home' : 'on-duty'} for ${dayRange(from, to)} was not approved. Open the app to see why.`,
    path: '/leave',
  });
}

/** '15:30' → '3:30 PM' */
export const clock12 = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

/** A "leave early" request was answered. */
export function notifyEarlyLeaveDecided({
  employeeId, requestId, date, leaveAt, decision,
}) {
  const approved = decision === 'approved';
  return notifyEmployee({
    employeeId,
    type: 'early_leave_decided',
    key: `early_leave:${requestId}:${decision}`,
    title: `Leave early ${approved ? 'approved' : 'not approved'}`,
    body: approved
      ? `You can leave at ${clock12(leaveAt)} on ${fmtDate(date)}. Clock out when you go. There is no early mark.`
      : `Your request to leave at ${clock12(leaveAt)} on ${fmtDate(date)} was not approved. Open the app to see why.`,
    path: '/leave',
  });
}

/** HR cancelled someone's leave, on-duty or home day. Cancelling your own sends nothing. */
export function notifyAwayCancelled({ employeeId, requestId, from, to, kind = 'leave' }) {
  const name = { leave: 'leave', on_duty: 'on-duty', work_from_home: 'work from home', early_leave: 'leave early request' }[kind] || 'leave';
  const [type, prefix] = { leave: ['leave_decided', 'leave'], early_leave: ['early_leave_decided', 'early_leave'] }[kind] || ['on_duty_decided', 'on_duty'];
  return notifyEmployee({
    employeeId, type, key: `${prefix}:${requestId}:cancelled`,
    title: `${name.charAt(0).toUpperCase()}${name.slice(1)} cancelled`, body: `HR cancelled your ${name} for ${dayRange(from, to)}. Ask HR if this is a surprise.`, path: '/leave',
  });
}

const PUNCH_WORD = Object.freeze({ in: 'clock-in', out: 'clock-out', break_start: 'break start', break_end: 'break end' });
const punchWord = (type) => PUNCH_WORD[type] || 'clock-in';

/** HR answered a missed clock-in / clock-out request. One per answer. */
export function notifyCorrectionDecided({ employeeId, correctionId, date, punchType, decision }) {
  const approved = decision === 'approved';
  const what = punchWord(punchType);
  return notifyEmployee({
    employeeId,
    type: 'correction_decided',
    key: `correction:${correctionId}:${decision}:${date}`,
    title: approved ? 'Attendance fix approved' : 'Attendance fix not approved',
    body: approved
      ? `Your missed ${what} on ${fmtDate(date)} is added.`
      : `Your missed ${what} on ${fmtDate(date)} was not added. Ask HR if you think this is wrong.`,
    path: '/history',
  });
}

/** HR refused a clock-in / clock-out that was held for a check. (Accepted ones need nothing from them.) */
export function notifyPunchRejected({ employeeId, punchId, date, punchType }) {
  const what = punchWord(punchType);
  return notifyEmployee({
    employeeId,
    type: 'punch_rejected',
    key: `punch:${punchId}:rejected:${date}`,
    title: `${what.charAt(0).toUpperCase()}${what.slice(1)} not approved`,
    body: `HR did not accept your ${what} on ${fmtDate(date)}, so it does not count. Please speak to HR.`,
    path: '/history',
  });
}

/** HR put a day's clock-ins right. One per save. */
export function notifyDayCorrected({ employeeId, date, editId }) {
  return notifyEmployee({
    employeeId,
    type: 'correction_decided', // installed apps already know this kind
    key: `day_edit:${employeeId}:${date}:${editId}`,
    title: 'Your attendance was corrected',
    body: `HR changed your clock-in times for ${fmtDate(date)}. Open the app to see the day.`,
    path: '/history',
  });
}

/** A payslip was released to the employee. One push per payslip. */
export function notifyPayslipReady({ employeeId, month, payslipId }) {
  const [y, m] = String(month).split('-').map(Number);
  const label = y && m ? new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : month;
  return notifyEmployee({
    employeeId,
    type: 'payslip_ready',
    key: `payslip:${payslipId || `${employeeId}:${month}`}`,
    title: 'Payslip ready',
    body: `Your payslip for ${label} is ready.`,
    path: '/payslips',
  });
}

/** The day was closed automatically: they forgot to clock out. One per employee per day. */
export function notifyMissedPunch({ employeeId, date }) {
  return notifyEmployee({
    employeeId,
    type: 'missed_punch',
    key: `missed_out:${employeeId}:${date}`,
    title: 'You did not clock out',
    body: `You did not clock out on ${fmtDate(date)}. If the time is wrong, ask for a fix in the app.`,
    path: '/history',
  });
}

/** Inbox kinds that also go to the phone; everything else stays in the panel's Inbox. */
export const TASK_PUSH_KINDS = Object.freeze({
  assigned: { type: 'task_assigned', title: (r) => `New task from ${r.byName || 'your team'}` },
  mention: { type: 'task_mentioned', title: (r) => `${r.byName || 'Someone'} mentioned you` },
});
const OBJECT_ID_RE = /^[a-f\d]{24}$/i;

/**
 * Staff-task Inbox lines → phone pushes for the people who use the Team app.
 * Takes the same rows the task service writes to the Inbox (user, key, kind,
 * task, number, title, byName, text), so the phone hears exactly what the panel
 * shows. Only "given you a task" and "mentioned you" go out. The key is the
 * Inbox line's own event key plus the person, so a retried write sends nothing
 * new. One profile lookup for the whole batch; a login with no HR profile (or
 * an exited one) gets nothing. Never throws.
 */
export async function notifyTaskInbox(rows = []) {
  try {
    const wanted = rows.filter((r) => r && TASK_PUSH_KINDS[r.kind] && r.user && r.key && r.task);
    if (!wanted.length) return { queued: 0 };
    const users = [...new Set(wanted.map((r) => String(r.user)))];
    const profiles = await employeeRepository.findByUsers(users);
    const byUser = new Map(profiles.filter((p) => p.user && p.status !== 'exited').map((p) => [String(p.user), p._id]));
    let queued = 0;
    for (const r of wanted) {
      const employeeId = byUser.get(String(r.user));
      const taskId = String(r.task?._id ?? r.task);
      if (!employeeId || !OBJECT_ID_RE.test(taskId)) continue;
      const kind = TASK_PUSH_KINDS[r.kind];
      const said = String(r.text || '').trim();
      const res = await notifyEmployee({
        employeeId,
        type: kind.type,
        key: `task:${r.key}:${r.user}`,
        title: kind.title(r),
        body: `T-${r.number} · ${r.title}${said ? ` · ${said}` : ''}`,
        path: `/tasks/${taskId}`,
      });
      if (res.status === 'queued') queued += 1;
    }
    return { queued };
  } catch (err) {
    warn(`task push failed: ${err.message}`);
    return { queued: 0, error: true };
  }
}

const istDate = (now) => new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** Cron: yesterday's auto-closed days → one reminder each (idempotent per key). */
export async function sendMissedPunchReminders(now = new Date()) {
  const y = istDate(new Date(now.getTime() - 86_400_000));
  const days = await teamPushRepository.autoClosedDays(y);
  // Admins and HR are not chased about attendance (attendance/adminExempt.js).
  const office = days.length ? await officeUserIds() : new Set();
  const emps = office.size ? await employeeRepository.list(
    { _id: { $in: [...new Set(days.map((d) => String(d.employee)))] } },
    { select: 'user alerts', sort: { _id: 1 }, limit: days.length },
  ) : [];
  const quiet = new Set(emps.filter((e) => !getsReminders(e, office)).map((e) => String(e._id)));
  let queued = 0;
  let duplicate = 0;
  for (const d of days) {
    if (quiet.has(String(d.employee))) continue;
    const r = await notifyMissedPunch({ employeeId: d.employee, date: d.date });
    if (r.status === 'queued') queued += 1;
    else if (r.status === 'duplicate') duplicate += 1;
  }
  return { date: y, days: days.length, queued, duplicate };
}

export default {
  registerPushToken, unregisterPushToken, notifyEmployee, deliverNotification, notifyTaskInbox,
  notifyLeaveDecided, notifyOnDutyDecided, notifyPayslipReady, notifyMissedPunch, sendMissedPunchReminders,
};
