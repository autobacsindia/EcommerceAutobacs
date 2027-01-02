/**
 * One employee's one day in full, for the RV Team app: what the day counts as,
 * every clock-in/out and break with where it was made, and the requests about
 * the day (corrections, leave, on-duty, home) with their answers.
 *
 * Read only: opening a day never writes, recomputes or changes attendance.
 *
 * Who sees what (the route already checked the attendance scope):
 *   - never sent to anyone: coordinates, distance, face photos or scores;
 *   - a team head sees that a correction exists and its state, not the words
 *     the person wrote to HR (the corrections list is HR-only).
 */
import attendanceCorrectionRepository from '../../../repositories/hr/attendanceCorrectionRepository.js';
import attendanceDayRepository from '../../../repositories/hr/attendanceDayRepository.js';
import attendancePunchRepository from '../../../repositories/hr/attendancePunchRepository.js';
import attendanceReasonRepository from '../../../repositories/hr/attendanceReasonRepository.js';
import attendanceSetupRepository from '../../../repositories/hr/attendanceSetupRepository.js';
import { isHrOrAdmin, isOwnRecord } from '../../../middleware/hrAuth.js';
import { isValidDate } from '../leave/calendar.js';
import { calendarFacts, requestsOn } from './calendar.js';
import { computeDay } from './dayRules.js';
import { shapeDay, shiftFor } from './dayService.js';
import { fail } from './errors.js';
import { inGap } from './employment.js';
import { noClockOn } from './workPlan.js';
import { istDate, shiftOn } from './time.js';
import { inEmployment } from './viewService.js';

const MAX_CORRECTIONS = 20;

/** Where a punch was made, as a code the app words: { kind, name }. */
export function placeOf(punch, { siteNames = new Map(), home = false } = {}) {
  if (punch.source === 'hr_manual') return { kind: 'hr', name: '' };
  if (punch.source === 'correction') return { kind: 'correction', name: '' };
  if (punch.source === 'auto_close') return { kind: 'auto', name: '' };
  switch (punch.geo?.verdict) {
    case 'inside': return { kind: 'site', name: siteNames.get(String(punch.site)) || '' };
    case 'anywhere_allowed': return { kind: home ? 'home' : 'away', name: '' };
    case 'outside': return { kind: 'outside', name: '' };
    default: return { kind: 'unknown', name: '' };
  }
}

/**
 * Why a day with no clock-in shows as it does. 'before_first_punch' = the person
 * was employed but had never yet clocked in with the app: the system calls such
 * a day absent, and only HR can say whether they worked.
 */
export function dayNote({ employee, date, status, punches, firstPunchDate }) {
  if (employee.joinDate && date < employee.joinDate) return 'before_joining';
  if ((employee.exitDate && date > employee.exitDate) || inGap(employee, date)) return 'after_leaving';
  if (status === 'absent' && !punches.length && (!firstPunchDate || date < firstPunchDate)) return 'before_first_punch';
  return null;
}

const decisionsOf = (r) => (r.decisions || []).map((d) => ({
  step: d.step, decision: d.decision, byName: d.byName, at: d.at, note: d.note,
}));

async function siteNamesOf(punches) {
  const ids = [...new Set(punches.map((p) => p.site).filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  // Closed sites too: an old day keeps the name of where it was worked.
  const rows = await attendanceSetupRepository.listSites({ _id: { $in: ids } }, { sort: { _id: 1 }, limit: ids.length });
  return new Map(rows.map((s) => [String(s._id), s.name]));
}

export async function dayDetail(actor, employee, date, now = new Date()) {
  if (!isValidDate(date)) throw fail('date must look like 2026-12-31', 400);
  const today = istDate(now);
  if (date > today) throw fail('That day has not happened yet', 400);

  const [stored, shift, facts, punches, corrections, reasons, requests] = await Promise.all([
    attendanceDayRepository.find(employee._id, date),
    shiftFor(employee, date).then((s) => shiftOn(date, s)),
    calendarFacts(employee._id, date, date, employee.workSites || []),
    attendancePunchRepository.listForDay(employee._id, date),
    attendanceCorrectionRepository.list({ employee: employee._id, date }, { sort: { createdAt: -1, _id: -1 }, limit: MAX_CORRECTIONS }),
    attendanceReasonRepository.listForDay(employee._id, date),
    requestsOn(employee._id, date),
  ]);

  // Same rule as the month list (viewService.loadMonth): the stored row, else computed without writing.
  const day = shapeDay(stored || {
    ...computeDay({
      date,
      shift,
      punches,
      leave: facts.leaveByDate.get(date) || null,
      holiday: facts.holidays.has(date),
      onDuty: facts.onDutyByDate.get(date) || null,
      earlyOut: facts.earlyOutByDate?.get(date) || null,
      noClock: noClockOn(employee, date),
      today,
    }),
    date,
    workFromHome: facts.homeByDate.get(date) || null,
  });
  const [siteNames, firstPunchDate] = await Promise.all([
    siteNamesOf(punches),
    day.status === 'absent' && !punches.length ? attendancePunchRepository.firstPunchDate(employee._id) : null,
  ]);
  const seesWords = isHrOrAdmin(actor) || isOwnRecord(actor, employee);
  const home = !!(day.workFromHome || facts.homeByDate.get(date));

  return {
    date,
    day: { ...day, ...(inEmployment(employee, date) ? {} : { outsideEmployment: true }) },
    note: dayNote({
      employee, date, status: day.status, punches, firstPunchDate,
    }),
    shift: {
      name: shift.name || 'Standard', start: shift.start, end: shift.end, graceMinutes: shift.graceMinutes || 0, breakAllowanceMinutes: shift.breakAllowanceMinutes || 0,
    },
    punches: punches.map((p) => ({
      id: String(p._id),
      type: p.type,
      at: p.at,
      status: p.status,
      offline: !!p.offline,
      breakKind: p.breakKind || null,
      place: placeOf(p, { siteNames, home }),
    })),
    corrections: corrections.map((c) => ({
      id: String(c._id),
      punchType: c.punchType,
      at: c.at,
      status: c.status,
      createdAt: c.createdAt,
      decidedAt: c.decidedAt || null,
      reason: seesWords ? c.reason || '' : '',
      decisionNote: seesWords ? c.decisionNote || '' : '',
    })),
    leave: requests.leave.map((r) => ({
      id: r.id, number: r.number, name: r.leaveTypeName || 'Leave', from: r.from, to: r.to, status: r.status, needsManagement: r.needsManagement, reason: r.reason, decisions: decisionsOf(r),
    })),
    away: requests.away.map((r) => ({
      id: r.id, number: r.number, kind: r.kind, sessionLabel: r.sessionLabel, from: r.from, to: r.to, status: r.status, place: r.place, reason: r.reason, decisions: decisionsOf(r),
    })),
    leaveEarly: requests.early.map((r) => ({
      id: r.id, number: r.number, leaveAt: r.leaveAt, status: r.status, reason: r.reason, decisions: decisionsOf(r),
    })),
    alarms: reasons.map((r) => ({
      id: String(r._id), kind: r.kind, choice: r.choice ?? null, reason: r.reason || '', eventAt: r.eventAt, answeredAt: r.answeredAt || null,
    })),
  };
}

export default dayDetail;
