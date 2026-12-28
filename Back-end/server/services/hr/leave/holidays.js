/**
 * Company holidays (models/hr/HrHoliday.js). `sites` empty = every site.
 * `optional` holidays are restricted holidays an employee may pick — they are
 * NOT days off for everyone, so they never count as holidays in leave maths.
 * Nor do days of kind 'work_from_home': everyone works, from home.
 */
import mongoose from 'mongoose';
import holidayRepository from '../../../repositories/hr/holidayRepository.js';
import employeeRepository from '../../../repositories/hr/employeeRepository.js';
import teamOverviewRepository from '../../../repositories/hr/teamOverviewRepository.js';
import { encodeCursor, decodeCursor, afterClause, sortSpec } from '../../../utils/listQuery.js';
import { HOLIDAY_KINDS } from '../../../config/hr.js';
import { refreshCompanyDays } from '../companyDays.js';
import { noteHoliday } from '../../companyCalendar/notices.js';
import { recordHrAudit, diffFields } from '../audit.js';
import { isValidDate, yearOf } from './calendar.js';
import {
  fail, isDup, isId, inTransaction,
} from './common.js';

const SORT = Object.freeze({ field: 'date', dir: 1, type: 'string' });
const MAX_SITES = 50;
const HOLIDAY_PAGE_MAX = 100;

const kindOf = (h) => h.kind || 'holiday'; // rows from before there were kinds
export const shapeHoliday = (h) => ({
  id: String(h._id), date: h.date, year: h.year, name: h.name, kind: kindOf(h), sites: (h.sites || []).map(String), optional: !!h.optional, updatedAt: h.updatedAt,
});

/**
 * A year's holidays, by date (keyset; a year rarely has more than ~25). Home days only when
 * asked for (`home`): an app that does not know them would show them as holidays.
 */
export async function listHolidays({ year, cursor, limit, home = false } = {}) {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2020 || y > 2100) throw fail('year is required (e.g. 2026)', 400);
  const lim = Math.min(Math.max(Number(limit) || HOLIDAY_PAGE_MAX, 1), HOLIDAY_PAGE_MAX);
  const ac = afterClause(SORT, cursor ? decodeCursor('date', SORT, cursor) : null);
  const base = home ? { year: y } : { year: y, kind: { $ne: 'work_from_home' } };
  const rows = await holidayRepository.page(ac ? { $and: [base, ac] } : base, { sort: sortSpec(SORT), limit: lim + 1 });
  const hasMore = rows.length > lim;
  const page = hasMore ? rows.slice(0, lim) : rows;
  return { items: page.map(shapeHoliday), nextCursor: hasMore ? encodeCursor('date', SORT, page[page.length - 1]) : null };
}

function readHoliday(input) {
  const date = String(input.date || '');
  if (!isValidDate(date)) throw fail('date must be a real day, YYYY-MM-DD', 400);
  const name = String(input.name || '').trim().slice(0, 80);
  if (!name) throw fail('Give the holiday a name', 400);
  const kind = input.kind === undefined ? 'holiday' : input.kind;
  if (!HOLIDAY_KINDS.includes(kind)) throw fail("kind must be 'holiday' or 'work_from_home'", 400);
  const sites = input.sites === undefined ? [] : input.sites;
  if (!Array.isArray(sites) || sites.length > MAX_SITES || !sites.every(isId)) throw fail('sites must be a list of site ids', 400);
  if (input.optional !== undefined && typeof input.optional !== 'boolean') throw fail('optional must be true or false', 400);
  return { date, year: yearOf(date), name, kind, sites: [...new Set(sites.map(String))].map((s) => new mongoose.Types.ObjectId(s)), optional: kind === 'holiday' && input.optional === true };
}
const auditable = (h) => ({ date: h.date, name: h.name, kind: kindOf(h), sites: (h.sites || []).map(String), optional: !!h.optional });

/**
 * Who already has approved leave on this day. Leave days are counted when leave is asked
 * for, so a holiday added later gives nothing back by itself: HR is told and decides.
 */
export async function leaveOnHoliday(h) {
  if (h.optional || h.kind === 'work_from_home') return [];
  const rows = await teamOverviewRepository.leaveOnDay(h.date);
  if (!rows.length) return [];
  const people = new Map((await employeeRepository.list({ _id: { $in: rows.map((r) => r.employee) } }, { select: 'name workSites', sort: { name: 1 }, limit: rows.length })).map((e) => [String(e._id), e]));
  return rows.filter((r) => people.has(String(r.employee)) && appliesTo(h, new Set((people.get(String(r.employee)).workSites || []).map(String))))
    .map((r) => ({ name: people.get(String(r.employee)).name, number: r.number }));
}

/** Change a holiday. `updatedAt` = the version the person saw; 409 when it changed since. */
export async function updateHoliday(actor, id, input = {}, req = null) {
  const seen = new Date(input.updatedAt);
  if (!isId(id)) throw fail('Holiday not found', 404);
  if (!input.updatedAt || Number.isNaN(seen.getTime())) throw fail('Please reload and try again.', 400);
  const before = await holidayRepository.findById(id);
  if (!before) throw fail('Holiday not found', 404);
  const set = readHoliday({ ...auditable(before), ...input });
  const changes = diffFields(auditable(before), auditable(set));
  if (!changes.length) return shapeHoliday(before);
  try {
    const saved = shapeHoliday(await inTransaction(async (session) => {
      const row = await holidayRepository.updateIfSame(id, seen, set, session);
      if (!row) throw fail('Someone changed this holiday just now. Reload and try again.', 409);
      await recordHrAudit({ action: 'holiday.updated', entity: 'HrHoliday', entityId: row._id, actor, req, session, changes });
      return row;
    }));
    await refreshCompanyDays();
    await noteHoliday(actor, 'changed', saved, shapeHoliday(before));
    return saved;
  } catch (err) {
    if (isDup(err)) throw fail(`${set.name} on ${set.date} is already a holiday`, 409);
    throw err;
  }
}

export async function createHoliday(actor, input = {}, req = null) {
  const doc = { ...readHoliday(input), createdBy: actor._id };
  const { date, name } = doc;
  try {
    const saved = shapeHoliday(await inTransaction(async (session) => {
      const row = await holidayRepository.create(doc, session);
      await recordHrAudit({
        action: 'holiday.created', entity: 'HrHoliday', entityId: row._id, actor, req, session,
        changes: diffFields({}, auditable(doc)),
      });
      return row;
    }));
    await refreshCompanyDays();
    await noteHoliday(actor, 'added', saved);
    return saved;
  } catch (err) {
    if (isDup(err)) throw fail(`${name} on ${date} is already a holiday`, 409);
    throw err;
  }
}

export async function deleteHoliday(actor, id, req = null) {
  if (!isId(id)) throw fail('Holiday not found', 404);
  const gone = await inTransaction(async (session) => {
    const row = await holidayRepository.deleteById(id, session);
    if (!row) throw fail('Holiday not found', 404);
    await recordHrAudit({
      action: 'holiday.deleted', entity: 'HrHoliday', entityId: row._id, actor, req, session,
      changes: [{ field: 'holiday', from: `${row.date} ${row.name}`, to: null }],
    });
    return shapeHoliday(row);
  });
  await refreshCompanyDays();
  await noteHoliday(actor, 'removed', gone);
  return gone;
}

const appliesTo = (h, siteIds) => !h.sites?.length || h.sites.some((s) => siteIds.has(String(s)));

/**
 * Set of holiday dates in [from, to] that apply to someone working at `siteIds`
 * (an employee with no sites gets only the company-wide holidays).
 */
export async function holidayDatesInRange(from, to, siteIds = []) {
  const sites = new Set((siteIds || []).map(String));
  const rows = await holidayRepository.inRange(from, to);
  return new Set(rows.filter((h) => appliesTo(h, sites)).map((h) => h.date));
}

/** { holidays, homeDays }: Sets of the days in [from, to] that apply to someone at `siteIds`. One read. */
export async function specialDatesInRange(from, to, siteIds = []) {
  const sites = new Set((siteIds || []).map(String));
  const rows = (await holidayRepository.specialInRange(from, to)).filter((h) => appliesTo(h, sites));
  const dates = (home) => new Set(rows.filter((h) => (h.kind === 'work_from_home') === home).map((h) => h.date));
  return { holidays: dates(false), homeDays: dates(true) };
}

/** Is `date` a (non-optional) holiday for someone at `siteIds`? Exported for attendance/payroll. */
export async function isHoliday(date, siteIds = []) {
  if (!isValidDate(date)) return false;
  return (await holidayDatesInRange(date, date, siteIds)).has(date);
}
