/** What HR holds about a person, as rows to read (pure — tests/staffProfile.test.ts). An empty value reads "Not added". */
import type { Employee, HrShift, HrSite } from '../api/types';
import { formatClock } from '../lib/dates';
import { masked, teamLabel } from '../lib/staff';

export const EMPLOYMENT_LABEL: Record<string, string> = { full_time: 'Full time', part_time: 'Part time', intern: 'Intern', contract: 'Contract' };
export const GENDER_LABEL: Record<string, string> = { male: 'Male', female: 'Female', other: 'Other' };
export const MARITAL_LABEL: Record<string, string> = { single: 'Single', married: 'Married', divorced: 'Divorced', widowed: 'Widowed' };
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

/** How this person clocks in: one choice on screen, two switches on the server. */
export type ClockMode = 'sites' | 'anywhere' | 'hr';
export const CLOCK_LABEL: Record<ClockMode, string> = {
  sites: 'In the app, at work sites', anywhere: 'In the app, from anywhere (field staff)', hr: 'HR records it by hand',
};
export const clockMode = (e?: Pick<Employee, 'manualAttendance' | 'anywhereAllowed'>): ClockMode =>
  e?.manualAttendance ? 'hr' : e?.anywhereAllowed ? 'anywhere' : 'sites';

/** 'YYYY-MM-DD' with its year: birth, joining and leaving dates. */
export function dateWithYear(date: string | null | undefined): string {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}
const last4 = (v: string | undefined) => (v ? masked(v) : '');
export const shiftLabel = (s: HrShift) => `${s.name} (${formatClock(s.start)} to ${formatClock(s.end)})`;

export type Section = { title: string; rows: [string, string][] };
export function profileSections(e: Employee, shifts: HrShift[], sites: HrSite[]): Section[] {
  const shiftText = (id: string | null | undefined) => {
    const s = shifts.find((x) => x.id === id);
    return !id ? 'The usual shift' : s ? shiftLabel(s) : 'Set';
  };
  const siteIds = e.workSites ?? [];
  const siteNames = siteIds.map((id) => sites.find((s) => s.id === id)?.name).filter(Boolean).join(', ');
  const c = e.emergencyContact;
  return [
    { title: 'Job', rows: [
      ['Employee code', e.employeeCode],
      ['Designation', e.designation],
      ['Team', teamLabel(e.team)],
      ['Reports to', e.manager ? e.managerName || 'Someone who has left' : 'Their team head'],
      ['Employment type', EMPLOYMENT_LABEL[e.employmentType ?? ''] ?? ''],
      ['Joined', dateWithYear(e.joinDate)],
      ['Confirmed', dateWithYear(e.confirmationDate)],
      ...(e.gaps ?? []).map((g): [string, string] => ['Was away', `${dateWithYear(g.from)} to ${dateWithYear(g.to)}`]),
      ...(e.exitDate ? ([['Last working day', dateWithYear(e.exitDate)]] as [string, string][]) : []),
      ['Phone', e.phone ?? ''],
      ['Work email', e.workEmail ?? ''],
    ] },
    { title: 'Attendance setup', rows: [
      ['Shift', shiftText(e.shift)],
      ...(e.shiftChanges ?? []).map((c): [string, string] => [`From ${dateWithYear(c.from)}`, shiftText(c.shift)]),
      ['Work sites', !siteIds.length ? 'Any active site' : siteNames || `${siteIds.length} set`],
      ['Clocking in', e.clockNeeded === false ? 'Not needed (Admin)' : CLOCK_LABEL[clockMode(e)]],
    ] },
    { title: 'Personal', rows: [
      ['Date of birth', dateWithYear(e.dob)],
      ['Gender', GENDER_LABEL[e.gender ?? ''] ?? ''],
      ['Blood group', e.bloodGroup ?? ''],
      ['Marital status', MARITAL_LABEL[e.maritalStatus ?? ''] ?? ''],
      ['Father, mother or spouse', e.guardianName ?? ''],
      ['Other phone', e.altPhone ?? ''],
      ['Personal email', e.personalEmail ?? ''],
      ['Current address', e.address ?? ''],
      ['Permanent address', e.permanentAddress ?? ''],
      ['Education', e.education ?? ''],
      ['Past experience', e.experience ?? ''],
      ['Emergency contact', [c?.name, c?.relation, c?.phone].filter(Boolean).join(' · ')],
    ] },
    { title: 'ID, PF and bank', rows: [
      ['PAN', last4(e.panLast4)],
      ['Aadhaar', last4(e.aadhaarLast4)],
      ['UAN (PF)', e.uan ?? ''],
      ['ESIC number', e.esicNumber ?? ''],
      ['Tax regime', e.taxRegime === 'old' ? 'Old' : 'New'],
      ['Account holder', e.bank?.holderName ?? ''],
      ['Bank account', last4(e.bank?.accountLast4)],
      ['IFSC', e.bank?.ifsc ?? ''],
      ['UPI', e.bank?.hasUpi ? 'On file' : ''],
    ] },
  ];
}
