/**
 * The staff app's "people" screens: birthdays + work anniversaries, and the
 * company directory. Both are visible to every current employee, so both read a
 * WHITELIST of fields and shape it again on the way out:
 *
 *   directory     name, team, designation, photo, WORK phone. Never the personal
 *                 phone, personal email, address, PAN, bank, salary or DOB.
 *   celebrations  name, team, designation, photo, and the day + month of this
 *                 year's birthday / anniversary. Never the year of birth (no age).
 *                 People who opted out (celebrationsOptOut) are left out entirely.
 *
 * Dates are India time.
 */
import announcementRepository from '../../repositories/hr/announcementRepository.js';
import { STAFF_TEAM_VALUES, STAFF_TEAM_LABELS } from '../../config/staff.js';
import {
  encodeCursor, decodeCursor, afterClause, sortSpec, searchWords, escapeRegex,
} from '../../utils/listQuery.js';
import { fail, pageSize } from './leave/common.js';

/** Who appears in the directory and celebrations: people working here now. */
export const PEOPLE_STATUSES = Object.freeze(['active', 'notice']);
const NAME = Object.freeze({ field: 'name', dir: 1, type: 'string' });
const DAY_MS = 86_400_000;
const IST_MS = 5.5 * 3600_000;
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

const teamLabel = (t) => STAFF_TEAM_LABELS[t] || '';

/** YYYY-MM-DD for `now` in India time. */
export const istYmd = (now = new Date()) => new Date(now.getTime() + IST_MS).toISOString().slice(0, 10);

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/**
 * The celebration date for `ymd` (a DOB or join date) in `year`, as MM-DD.
 * A 29 Feb date falls on 28 Feb in a non-leap year. Pure.
 */
export function dayInYear(ymd, year) {
  const m = YMD.exec(String(ymd || ''));
  if (!m) return null;
  if (m[2] === '02' && m[3] === '29' && !isLeap(year)) return '02-28';
  return `${m[2]}-${m[3]}`;
}

/**
 * Birthdays and work anniversaries from `today` for `days` days (today
 * included). Pure: `people` are lean profiles. Returns { today, upcoming }.
 */
export function celebrationsFrom(people, todayYmd, days = 7, photos = new Map()) {
  const [y, mo, d] = todayYmd.split('-').map(Number);
  const start = Date.UTC(y, mo - 1, d);
  const window = [];
  for (let i = 0; i < days; i += 1) {
    const date = new Date(start + i * DAY_MS).toISOString().slice(0, 10);
    window.push({ date, year: Number(date.slice(0, 4)), md: date.slice(5), offset: i });
  }
  const out = [];
  for (const p of people) {
    if (p.celebrationsOptOut) continue;
    const person = {
      id: String(p._id),
      name: p.name,
      team: p.team || '',
      teamLabel: teamLabel(p.team),
      designation: p.designation || '',
      photoUrl: (p.user && photos.get(String(p.user))) || '',
    };
    for (const w of window) {
      if (p.dob && dayInYear(p.dob, w.year) === w.md) {
        out.push({ ...person, kind: 'birthday', date: w.date, isToday: w.offset === 0 });
      }
      if (p.joinDate && dayInYear(p.joinDate, w.year) === w.md) {
        const years = w.year - Number(p.joinDate.slice(0, 4));
        if (years >= 1) out.push({ ...person, kind: 'anniversary', years, date: w.date, isToday: w.offset === 0 });
      }
    }
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return { today: out.filter((c) => c.isToday), upcoming: out.filter((c) => !c.isToday) };
}

export async function celebrations({ days = 7, now = new Date() } = {}) {
  const span = Math.min(Math.max(Number(days) || 7, 1), 31);
  // Only the fields the card needs; personal phone/email/address are never read.
  const people = await announcementRepository.currentPeople(
    PEOPLE_STATUSES, 'name team designation dob joinDate user celebrationsOptOut',
  );
  const today = istYmd(now);
  // First pass finds who is celebrating; only their photos are looked up.
  const first = celebrationsFrom(people, today, span);
  const ids = new Set([...first.today, ...first.upcoming].map((c) => c.id));
  const users = people.filter((p) => ids.has(String(p._id)) && p.user).map((p) => String(p.user));
  const photos = await announcementRepository.avatars([...new Set(users)]);
  return { date: today, days: span, ...celebrationsFrom(people.filter((p) => ids.has(String(p._id))), today, span, photos) };
}

/** Team keys a search word names ("gtm" → sales, "acc" → accounts). Pure. */
export function teamsMatching(word) {
  const w = String(word || '').toLowerCase();
  if (w.length < 2) return [];
  return STAFF_TEAM_VALUES.filter((t) => t.startsWith(w) || teamLabel(t).toLowerCase().startsWith(w));
}

const shapeEntry = (p, photos) => ({
  id: String(p._id),
  name: p.name,
  team: p.team || '',
  teamLabel: teamLabel(p.team),
  designation: p.designation || '',
  workPhone: p.workPhone || '',
  photoUrl: (p.user && photos.get(String(p.user))) || '',
});

/** A→Z directory, keyset by (name, _id). `q` matches name, designation or team. */
export async function directory({ q, team, cursor, limit } = {}) {
  const lim = pageSize(limit, 30);
  const and = [{ status: { $in: PEOPLE_STATUSES } }];
  if (team) {
    if (!STAFF_TEAM_VALUES.includes(team)) throw fail('Unknown team', 400);
    and.push({ team });
  }
  for (const w of searchWords(q)) {
    const re = new RegExp(escapeRegex(w), 'i');
    const teams = teamsMatching(w);
    and.push({ $or: [{ name: re }, { designation: re }, ...(teams.length ? [{ team: { $in: teams } }] : [])] });
  }
  const after = afterClause(NAME, cursor ? decodeCursor('directory', NAME, cursor) : null);
  if (after) and.push(after);
  const rows = await announcementRepository.directoryPage({ $and: and }, { sort: sortSpec(NAME), limit: lim + 1 });
  const hasMore = rows.length > lim;
  const items = hasMore ? rows.slice(0, lim) : rows;
  const photos = await announcementRepository.avatars([...new Set(items.map((p) => p.user).filter(Boolean).map(String))]);
  return {
    items: items.map((p) => shapeEntry(p, photos)),
    nextCursor: hasMore ? encodeCursor('directory', NAME, items[items.length - 1]) : null,
  };
}
