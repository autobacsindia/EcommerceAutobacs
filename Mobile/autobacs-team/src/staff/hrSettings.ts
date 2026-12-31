/**
 * The HR settings forms (pure, tests/hrSettings.test.ts): the website's fields, limits and
 * examples. Only what HR changed is sent. The examples explain a setting with counts and
 * clock times; what anyone is paid is worked out on the server.
 */
import type { HrSettings, HrSettingsInput, ShiftRulesInput, ShiftSetup, SiteInput, SiteSetup } from '../api/hrSetup';
import { formatClock } from '../lib/dates';
import { formatPaise } from '../lib/format';

type Rule<K extends string> = { key: K; label: string; min: number; max: number };
export type Outcome<I> = { problem: string } | { input: I };
export const NOTHING = 'Nothing has changed.';

/** A whole number in range, or the sentence to show. */
export function wholeIn(text: string, r: { min: number; max: number; label: string }): number | string {
  const v = Number(text);
  return text.trim() === '' || !Number.isInteger(v) || v < r.min || v > r.max ? `${r.label}: enter a whole number from ${r.min} to ${r.max}.` : v;
}
function readNumbers<K extends string>(rules: readonly Rule<K>[], f: Record<K, string>): { problem: string } | { values: Record<K, number> } {
  const values = {} as Record<K, number>;
  for (const r of rules) {
    const v = wholeIn(f[r.key], r);
    if (typeof v === 'string') return { problem: v };
    values[r.key] = v;
  }
  return { values };
}
function onlyChanged<T extends object>(next: T, was: T): Partial<T> {
  return Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== was[k as keyof T])) as Partial<T>;
}
const orNothing = <I extends object>(input: I): Outcome<I> => (Object.keys(input).length ? { input } : { problem: NOTHING });

// ── day rules, per shift ─────────────────────────────────────────────────────

export type ShiftKey = 'graceMinutes' | 'earlyGraceMinutes' | 'absentBelowMinutes' | 'halfDayMinMinutes';
export const SHIFT_RULES: readonly Rule<ShiftKey>[] = [
  { key: 'graceMinutes', label: 'Late grace (minutes)', min: 0, max: 120 },
  { key: 'earlyGraceMinutes', label: 'Early-leaving grace (minutes)', min: 0, max: 120 },
  { key: 'absentBelowMinutes', label: 'Absent if worked under (minutes)', min: 0, max: 1440 },
  { key: 'halfDayMinMinutes', label: 'Half day if worked under (minutes)', min: 0, max: 1440 },
];
export type ShiftForm = Record<ShiftKey, string>;
/** What the shift holds now; an older record without a rule shows the server's own default. */
const shiftNow = (s: ShiftSetup): Record<ShiftKey, number> => ({
  graceMinutes: s.graceMinutes ?? 10, earlyGraceMinutes: s.earlyGraceMinutes ?? 10, absentBelowMinutes: s.absentBelowMinutes ?? 120, halfDayMinMinutes: s.halfDayMinMinutes ?? 270,
});
export const shiftForm = (s: ShiftSetup): ShiftForm => {
  const now = shiftNow(s);
  return { graceMinutes: String(now.graceMinutes), earlyGraceMinutes: String(now.earlyGraceMinutes), absentBelowMinutes: String(now.absentBelowMinutes), halfDayMinMinutes: String(now.halfDayMinMinutes) };
};
export function shiftInput(f: ShiftForm, s: ShiftSetup): Outcome<ShiftRulesInput> {
  const r = readNumbers(SHIFT_RULES, f);
  if ('problem' in r) return r;
  if (r.values.absentBelowMinutes > r.values.halfDayMinMinutes) return { problem: 'The absent limit must be lower than the half-day limit.' };
  return orNothing(onlyChanged(r.values, shiftNow(s)));
}

const count = (text: string) => { const v = Number(text); return Number.isFinite(v) ? v : 0; };
/** '19:00' and -10 as '6:50 pm'. */
function clockPlus(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const t = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return formatClock(`${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`);
}
/** 270 as '4 h 30 min'. */
export function hoursText(minutes: number): string {
  const all = Math.max(0, Math.round(minutes));
  const h = Math.floor(all / 60);
  const m = all % 60;
  return !h ? `${m} min` : m ? `${h} h ${m} min` : `${h} h`;
}
export const shiftExamples = (f: ShiftForm, s: Pick<ShiftSetup, 'start' | 'end'>): Record<ShiftKey, string> => ({
  graceMinutes: `Shift starts ${formatClock(s.start)}. Coming in after ${clockPlus(s.start, count(f.graceMinutes))} = 1 mark.`,
  earlyGraceMinutes: `Shift ends ${formatClock(s.end)}. Leaving before ${clockPlus(s.end, -count(f.earlyGraceMinutes))} = 1 mark.`,
  absentBelowMinutes: `Worked less than ${hoursText(count(f.absentBelowMinutes))} in a day = absent (full day salary cut).`,
  halfDayMinMinutes: `Worked ${hoursText(count(f.absentBelowMinutes))} to under ${hoursText(count(f.halfDayMinMinutes))} = half day. A short day is not also a mark.`,
});
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const weeklyOffText = (days: number[]) => (days.length ? days.map((d) => WEEKDAYS[d]).join(', ') : 'none');

// ── month rules, everyone ────────────────────────────────────────────────────

export type MonthKey = 'marksPerHalfDayLop' | 'bonusRupees' | 'punctualityFullMaxMarks' | 'punctualityHalfMaxMarks';
export const MONTH_RULES: readonly Rule<MonthKey>[] = [
  { key: 'marksPerHalfDayLop', label: 'Marks per ½ day cut', min: 0, max: 31 },
  { key: 'bonusRupees', label: 'Punctuality bonus (₹ a month)', min: 0, max: 100000 },
  { key: 'punctualityFullMaxMarks', label: 'Full bonus up to (marks)', min: 0, max: 62 },
  { key: 'punctualityHalfMaxMarks', label: 'Half bonus up to (marks)', min: 0, max: 62 },
];
export type MonthForm = Record<MonthKey, string>;
export const monthForm = (s: HrSettings): MonthForm => ({
  marksPerHalfDayLop: String(s.marksPerHalfDayLop), bonusRupees: String(s.punctualityBonusPaise / 100),
  punctualityFullMaxMarks: String(s.punctualityFullMaxMarks), punctualityHalfMaxMarks: String(s.punctualityHalfMaxMarks),
});
export function monthInput(f: MonthForm, s: HrSettings): Outcome<HrSettingsInput> {
  const r = readNumbers(MONTH_RULES, f);
  if ('problem' in r) return r;
  const { bonusRupees, ...marks } = r.values;
  if (marks.punctualityHalfMaxMarks < marks.punctualityFullMaxMarks) return { problem: 'Half bonus limit must be the same as or above the full bonus limit.' };
  // Typed in rupees, kept in paise.
  const next = { ...marks, punctualityBonusPaise: bonusRupees * 100 };
  return orNothing(onlyChanged(next, {
    marksPerHalfDayLop: s.marksPerHalfDayLop, punctualityBonusPaise: s.punctualityBonusPaise, punctualityFullMaxMarks: s.punctualityFullMaxMarks, punctualityHalfMaxMarks: s.punctualityHalfMaxMarks,
  }));
}
export function monthExamples(f: MonthForm): Record<MonthKey, string> {
  const marks = count(f.marksPerHalfDayLop);
  const full = count(f.punctualityFullMaxMarks);
  const half = count(f.punctualityHalfMaxMarks);
  const halfBand = half > full ? ` Half for ${full + 1 === half ? half : `${full + 1}–${half}`} marks.` : '';
  return {
    marksPerHalfDayLop: marks <= 0 ? 'Marks never cut salary.' : `${marks} marks = ½ day salary cut. ${marks * 2} marks = 1 day. ${marks - 1} marks = no cut.`,
    bonusRupees: `${formatPaise(count(f.bonusRupees) * 100)} a month. Full for 0–${full} marks.${halfBand} None for ${Math.max(full, half) + 1}+ marks or any absence without approved leave.`,
    punctualityFullMaxMarks: `0–${full} marks: full bonus.`,
    punctualityHalfMaxMarks: `More than ${half} marks: no bonus.`,
  };
}

// ── the other settings ───────────────────────────────────────────────────────

type NumberKey = 'maxFaceAttempts' | 'offlineMaxHours' | 'gpsMaxAccuracyM' | 'payday' | 'compOffExpiryDays' | 'alarmRepeatMinutes' | 'alarmRepeatTimes' | 'breaksPerDay' | 'breakMinutes' | 'earlyLeaveMaxMinutes' | 'earlyLeavePerMonth';
export const GENERAL_NUMBERS: readonly Rule<NumberKey>[] = [
  { key: 'maxFaceAttempts', label: 'Face tries before HR review', min: 1, max: 10 },
  { key: 'offlineMaxHours', label: 'Offline clock-in allowed for (hours)', min: 1, max: 168 },
  { key: 'gpsMaxAccuracyM', label: 'Reject GPS weaker than (metres)', min: 10, max: 1000 },
  { key: 'payday', label: 'Payday (day of month)', min: 1, max: 28 },
  { key: 'compOffExpiryDays', label: 'Comp-off can be used within (days of the day worked)', min: 1, max: 365 },
  { key: 'earlyLeaveMaxMinutes', label: 'Leave early: at most (minutes before closing)', min: 15, max: 240 },
  { key: 'earlyLeavePerMonth', label: 'Leave early: times a month (0 = off)', min: 0, max: 31 },
];
export const ALARM_NUMBERS: readonly Rule<NumberKey>[] = [
  { key: 'alarmRepeatMinutes', label: 'Unanswered alarm rings again every (minutes)', min: 1, max: 30 },
  { key: 'alarmRepeatTimes', label: 'Rings in all, then the team head is told', min: 1, max: 10 },
  { key: 'breaksPerDay', label: 'Breaks a day (0 = no limit)', min: 0, max: 6 },
  { key: 'breakMinutes', label: 'Each break (minutes)', min: 5, max: 180 },
];
type SwitchKey = 'punchMovementCheck' | 'leaveHeadStep' | 'includeIncentives' | 'clockInReminder' | 'clockOutReminder' | 'alarmClockIn' | 'alarmClockOut' | 'alarmLeftArea' | 'alarmBreakOver';
export const GENERAL_SWITCHES: { key: SwitchKey; label: string; hint: string }[] = [
  { key: 'punchMovementCheck', label: 'Head movement at clock-in', hint: 'Off: one quick look at the camera. On: staff also turn their head or move closer, which a photo of a face cannot do.' },
  { key: 'leaveHeadStep', label: 'Team head approves leave first', hint: 'Then it comes to HR.' },
  { key: 'includeIncentives', label: 'Roav Points on payslips', hint: 'Shows approved Roav Points on payslips.' },
  { key: 'clockInReminder', label: 'Reminder to clock in', hint: '“You haven’t clocked in”, 15 min after shift start + grace.' },
  { key: 'clockOutReminder', label: 'Reminder to clock out', hint: '“Forgot to clock out?”, 1 hour after shift end.' },
];
export const ALARM_SWITCHES: { key: SwitchKey; label: string; hint: string }[] = [
  { key: 'alarmClockIn', label: 'Not clocked in', hint: 'By shift start + grace.' },
  { key: 'alarmClockOut', label: 'Still clocked in', hint: 'At shift end.' },
  { key: 'alarmLeftArea', label: 'Left the work site', hint: 'While clocked in and not on a break.' },
  { key: 'alarmBreakOver', label: 'Break time is over', hint: 'When the break has used its minutes.' },
];
export type SettingsForm = Record<NumberKey, string> & Record<SwitchKey, boolean>;
type SettingsNow = Record<NumberKey, number> & Record<SwitchKey, boolean>;
/** What the server holds now; anything it leaves out shows the server's default. */
const settingsNow = (s: HrSettings): SettingsNow => ({
  maxFaceAttempts: s.maxFaceAttempts, offlineMaxHours: s.offlineMaxHours, gpsMaxAccuracyM: s.gpsMaxAccuracyM, payday: s.payday, compOffExpiryDays: s.compOffExpiryDays ?? 60,
  alarmRepeatMinutes: s.alarmRepeatMinutes ?? 5, alarmRepeatTimes: s.alarmRepeatTimes ?? 3, breaksPerDay: s.breaksPerDay ?? 2, breakMinutes: s.breakMinutes ?? 30,
  earlyLeaveMaxMinutes: s.earlyLeaveMaxMinutes ?? 120, earlyLeavePerMonth: s.earlyLeavePerMonth ?? 2,
  punchMovementCheck: s.punchMovementCheck === true, leaveHeadStep: s.leaveHeadStep, includeIncentives: s.includeIncentives,
  clockInReminder: s.clockInReminder !== false, clockOutReminder: s.clockOutReminder !== false,
  alarmClockIn: s.alarmClockIn !== false, alarmClockOut: s.alarmClockOut !== false, alarmLeftArea: s.alarmLeftArea !== false, alarmBreakOver: s.alarmBreakOver !== false,
});
export const settingsForm = (s: HrSettings): SettingsForm =>
  Object.fromEntries(Object.entries(settingsNow(s)).map(([k, v]) => [k, typeof v === 'number' ? String(v) : v])) as SettingsForm;
export function settingsInput(f: SettingsForm, s: HrSettings): Outcome<HrSettingsInput> {
  const r = readNumbers([...GENERAL_NUMBERS, ...ALARM_NUMBERS], f);
  if ('problem' in r) return r;
  return orNothing(onlyChanged<SettingsNow>({ ...f, ...r.values }, settingsNow(s)));
}

// ── work sites ───────────────────────────────────────────────────────────────

export type LatLng = { lat: number; lng: number };
export type SiteForm = { name: string; address: string; lat: string; lng: string; radiusM: string };
export const siteForm = (s?: SiteSetup): SiteForm => ({
  name: s?.name ?? '', address: s?.address ?? '', lat: s ? String(s.lat) : '', lng: s ? String(s.lng) : '', radiusM: String(s?.radiusM ?? 150),
});
/** 6 decimals is about 11 cm. */
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
export const placeText = (p: LatLng): Pick<SiteForm, 'lat' | 'lng'> => ({ lat: String(round6(p.lat)), lng: String(round6(p.lng)) });

export function parsePlace(lat: string, lng: string): LatLng | null {
  if (!lat.trim() || !lng.trim()) return null;
  const p = { lat: Number(lat), lng: Number(lng) };
  return Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180 ? p : null;
}
/** The place in what HR pastes: "9.98, 76.29", or a Google Maps link that carries the numbers. */
export function placeFromText(text: string): LatLng | null {
  const t = text.trim();
  const n = '(-?\\d+(?:\\.\\d+)?)';
  const m = t.match(new RegExp(`@${n},\\s*${n}`)) ?? t.match(new RegExp(`[?&](?:q|query|ll)=${n},\\s*${n}`)) ?? t.match(new RegExp(`^${n}\\s*,\\s*${n}$`));
  return m ? parsePlace(m[1], m[2]) : null;
}
/** The server's own limits (config/hr.js SITE_RADIUS_MIN_M and MAX_M). */
const RADIUS = { label: 'Clock-in allowed within (metres)', min: 50, max: 2000 };
/** What the map can draw while the form is being filled in. */
export function siteOnMap(f: SiteForm): { id: string; name: string; lat: number; lng: number; radiusM: number } | null {
  const p = parsePlace(f.lat, f.lng);
  const r = wholeIn(f.radiusM, RADIUS);
  return p ? { id: 'draft', name: f.name.trim() || 'Work site', ...p, radiusM: typeof r === 'number' ? r : RADIUS.min } : null;
}
export function siteInput(f: SiteForm): Outcome<SiteInput> {
  if (!f.name.trim()) return { problem: 'Give the site a name.' };
  const p = parsePlace(f.lat, f.lng);
  if (!p) return { problem: 'Place the site on the map, or type its latitude and longitude.' };
  const radiusM = wholeIn(f.radiusM, RADIUS);
  return typeof radiusM === 'string' ? { problem: radiusM } : { input: { name: f.name.trim(), address: f.address.trim(), ...p, radiusM } };
}
