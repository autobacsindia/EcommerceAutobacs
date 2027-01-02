'use client';

import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import type { Employee, EmployeeInput, EmploymentType } from '@/lib/hr/types';
import { hrBtnGhost, hrBtnPrimary, hrInput } from './HrStates';
import { LoginPicker } from './LoginLink';
import { DateField } from '@/components/ui/DateField';

export const EMPLOYMENT_LABEL: Record<EmploymentType, string> = { full_time: 'Full time', part_time: 'Part time', intern: 'Intern', contract: 'Contract' };
export const GENDER_LABEL: Record<Employee['gender'], string> = { '': '', male: 'Male', female: 'Female', other: 'Other' };
export const MARITAL_LABEL: Record<NonNullable<Employee['maritalStatus']>, string> = { '': '', single: 'Single', married: 'Married', divorced: 'Divorced', widowed: 'Widowed' };
const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
/** How this person clocks in: one choice on screen, two switches on the server. */
export type ClockMode = 'sites' | 'anywhere' | 'hr';
export const CLOCK_LABEL: Record<ClockMode, string> = { sites: 'In the app, at work sites', anywhere: 'In the app, from anywhere (field staff)', hr: 'HR records it by hand' };
export const clockMode = (e?: Pick<Employee, 'manualAttendance' | 'anywhereAllowed'>): ClockMode => (e?.manualAttendance ? 'hr' : e?.anywhereAllowed ? 'anywhere' : 'sites');

type Fields = {
  name: string; designation: string; phone: string; workEmail: string; joinDate: string; confirmationDate: string;
  employmentType: EmploymentType; status: 'onboarding' | 'active';
  manager: string; managerName: string;
  personalEmail: string; altPhone: string; dob: string; gender: Employee['gender']; bloodGroup: string;
  maritalStatus: NonNullable<Employee['maritalStatus']>; guardianName: string; address: string; permanentAddress: string;
  emergencyName: string; emergencyRelation: string; emergencyPhone: string;
  education: string; experience: string;
  shift: string; shiftFrom: string; workSites: string[]; clock: ClockMode;
  pan: string; aadhaar: string; uan: string; esicNumber: string; taxRegime: Employee['taxRegime'];
  bankHolder: string; bankAccount: string; bankIfsc: string; upi: string;
};

const fromEmployee = (e?: Employee): Fields => ({
  name: e?.name ?? '', designation: e?.designation ?? '', phone: e?.phone ?? '', workEmail: e?.workEmail ?? '',
  joinDate: e?.joinDate ?? '', confirmationDate: e?.confirmationDate ?? '', employmentType: e?.employmentType ?? 'full_time',
  status: e?.status === 'active' ? 'active' : 'onboarding',
  manager: e?.manager ?? '', managerName: e?.managerName ?? '',
  personalEmail: e?.personalEmail ?? '', altPhone: e?.altPhone ?? '', dob: e?.dob ?? '', gender: e?.gender ?? '', bloodGroup: e?.bloodGroup ?? '',
  maritalStatus: e?.maritalStatus ?? '', guardianName: e?.guardianName ?? '', address: e?.address ?? '', permanentAddress: e?.permanentAddress ?? '',
  emergencyName: e?.emergencyContact?.name ?? '', emergencyRelation: e?.emergencyContact?.relation ?? '', emergencyPhone: e?.emergencyContact?.phone ?? '',
  education: e?.education ?? '', experience: e?.experience ?? '',
  shift: e?.shift ?? '', shiftFrom: '', workSites: e?.workSites ?? [], clock: clockMode(e),
  // Write-only: never pre-filled, the server only ever sends the last four.
  pan: '', aadhaar: '', uan: e?.uan ?? '', esicNumber: e?.esicNumber ?? '', taxRegime: e?.taxRegime ?? 'new',
  bankHolder: e?.bank.holderName ?? '', bankAccount: '', bankIfsc: e?.bank.ifsc ?? '', upi: '',
});

const TEXT = [
  'name', 'designation', 'phone', 'workEmail', 'personalEmail', 'altPhone', 'guardianName', 'address', 'permanentAddress', 'education', 'experience', 'uan', 'esicNumber',
] as const;

/**
 * Turn the form into the API body. Only CHANGED fields are sent (on a new
 * employee: only what was filled in), and the write-only numbers (PAN, Aadhaar,
 * account, UPI) only when typed — so opening and saving a profile never wipes
 * what is on file.
 */
export function buildEmployeeInput(f: Fields, before?: Employee): EmployeeInput {
  const base = fromEmployee(before);
  const out: EmployeeInput = {};
  const changed = (k: keyof Fields) => String(f[k]) !== String(base[k]);
  for (const k of TEXT) if (changed(k)) out[k] = f[k].trim();
  for (const k of ['joinDate', 'confirmationDate', 'dob', 'manager', 'shift'] as const) if (changed(k)) out[k] = f[k] || null;
  if (before && changed('shift') && f.shiftFrom) out.shiftFrom = f.shiftFrom;
  if (!before || changed('employmentType')) out.employmentType = f.employmentType;
  if (!before || (changed('status') && (before.status === 'onboarding' || before.status === 'active'))) out.status = f.status;
  if (changed('gender')) out.gender = f.gender;
  if (changed('bloodGroup')) out.bloodGroup = f.bloodGroup;
  if (changed('maritalStatus')) out.maritalStatus = f.maritalStatus;
  if (changed('taxRegime')) out.taxRegime = f.taxRegime;
  if (changed('workSites')) out.workSites = f.workSites;
  if (changed('clock')) Object.assign(out, { manualAttendance: f.clock === 'hr', anywhereAllowed: f.clock === 'anywhere' });
  if (changed('emergencyName') || changed('emergencyRelation') || changed('emergencyPhone')) {
    out.emergencyContact = { name: f.emergencyName.trim(), relation: f.emergencyRelation.trim(), phone: f.emergencyPhone.trim() };
  }
  if (f.pan.trim()) out.pan = f.pan.trim().toUpperCase();
  if (f.aadhaar.trim()) out.aadhaar = f.aadhaar.replace(/\s/g, '');
  const bank: NonNullable<EmployeeInput['bank']> = {};
  if (changed('bankHolder')) bank.holderName = f.bankHolder.trim();
  if (changed('bankIfsc')) bank.ifsc = f.bankIfsc.trim().toUpperCase();
  if (f.bankAccount.trim()) bank.accountNumber = f.bankAccount.replace(/\s/g, '');
  if (f.upi.trim()) bank.upi = f.upi.trim();
  if (Object.keys(bank).length) out.bank = bank;
  return out;
}

function Field({ label, children, hint, wide }: { label: string; children: React.ReactNode; hint?: string; wide?: boolean }) {
  return (
    <label className={`block text-sm ${wide ? 'sm:col-span-2' : ''}`}>
      <span className="mb-1 block font-medium text-gray-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-gray-500">{hint}</span>}
    </label>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="grid gap-4 sm:grid-cols-2">
      <legend className="mb-2 text-sm font-bold text-gray-900">{title}</legend>
      {children}
    </fieldset>
  );
}

/** Shifts and work sites HR has set up (small lists; the current one stays listed even if switched off). */
export function useAttendanceChoices() {
  const shifts = useQuery({ queryKey: [...hrKeys.shifts(), 'choices'], queryFn: () => hrApi.listShifts(), retry: false });
  const sites = useQuery({ queryKey: [...hrKeys.sites(), 'choices'], queryFn: () => hrApi.listSites(), retry: false });
  return { shifts: shifts.data?.items ?? [], sites: sites.data?.items ?? [], failed: shifts.isError || sites.isError };
}

export default function EmployeeForm({
  employee, defaults, onSubmit, onCancel, submitLabel,
}: {
  employee?: Employee;
  /** New employee only: starting values, e.g. from a picked staff login. */
  defaults?: Partial<Pick<Fields, 'name' | 'workEmail' | 'phone'>>;
  onSubmit: (input: EmployeeInput) => Promise<unknown>;
  onCancel?: () => void;
  submitLabel: string;
}) {
  const [f, setF] = useState<Fields>(() => ({ ...fromEmployee(employee), ...(employee ? {} : defaults) }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickingManager, setPickingManager] = useState(false);
  const choices = useAttendanceChoices();
  const patch = (p: Partial<Fields>) => setF((cur) => ({ ...cur, ...p }));
  const set = <K extends keyof Fields>(k: K) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((p) => ({ ...p, [k]: e.target.value as Fields[K] }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.name.trim()) { setError('Name is required.'); return; }
    const input = buildEmployeeInput(f, employee);
    if (employee && !Object.keys(input).length) { setError('Nothing has changed.'); return; }
    setSaving(true);
    setError(null);
    try {
      await onSubmit(input);
    } catch (err) {
      setError(describeHrError(err).message);
    } finally {
      setSaving(false);
    }
  };
  const onFile = (last4: string | undefined) => (last4 ? `On file: •••• ${last4}. Type a new one only to replace it.` : 'Not added yet.');
  const editableStatus = !employee || employee.status === 'onboarding' || employee.status === 'active';
  const sites = choices.sites.filter((s) => s.active || f.workSites.includes(s.id));
  const shifts = choices.shifts.filter((s) => s.active || s.id === f.shift);

  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      <Group title="Job">
        <Field label="Full name *"><input required value={f.name} onChange={set('name')} className={hrInput} autoComplete="off" /></Field>
        <Field label="Designation"><input value={f.designation} onChange={set('designation')} className={hrInput} /></Field>
        <Field label="Phone"><input value={f.phone} onChange={set('phone')} inputMode="tel" className={hrInput} /></Field>
        <Field label="Work email"><input type="email" value={f.workEmail} onChange={set('workEmail')} className={hrInput} /></Field>
        <Field label="Joining date"><DateField value={f.joinDate} onChange={(v) => patch({ joinDate: v })} className={hrInput} /></Field>
        <Field label="Confirmation date" hint="When probation ended or will end."><DateField value={f.confirmationDate} onChange={(v) => patch({ confirmationDate: v })} className={hrInput} /></Field>
        <Field label="Employment type">
          <select value={f.employmentType} onChange={set('employmentType')} className={hrInput}>
            {Object.entries(EMPLOYMENT_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </Field>
        {editableStatus && (
          <Field label="Status" hint="Notice and leaving are set from the exit steps, not here.">
            <select value={f.status} onChange={set('status')} className={hrInput}>
              <option value="onboarding">Joining (onboarding)</option><option value="active">Active</option>
            </select>
          </Field>
        )}
        <div className="text-sm sm:col-span-2">
          <span className="mb-1 block font-medium text-gray-700">Reports to</span>
          {pickingManager ? (
            <LoginPicker anyLogin busy={false} onPick={(l) => { patch({ manager: l.id, managerName: l.name }); setPickingManager(false); }} onCancel={() => setPickingManager(false)} />
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-gray-900">{f.manager ? f.managerName || 'Someone who has left' : 'Their team head'}</span>
              <button type="button" className={hrBtnGhost} onClick={() => setPickingManager(true)}>Choose manager</button>
              {f.manager && <button type="button" className={hrBtnGhost} onClick={() => patch({ manager: '', managerName: '' })}>Clear manager</button>}
            </span>
          )}
        </div>
      </Group>

      <Group title="Attendance">
        <Field label="Shift">
          <select value={f.shift} onChange={set('shift')} className={hrInput}>
            <option value="">The usual shift</option>
            {f.shift && !shifts.some((s) => s.id === f.shift) && <option value={f.shift}>Current shift</option>}
            {shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.start}–{s.end})</option>)}
          </select>
        </Field>
        {employee && f.shift !== (employee.shift ?? '') && (
          <Field label="First day on this shift" hint="Empty = today. Up to a month back: late marks since then are worked out again.">
            <input type="date" value={f.shiftFrom} onChange={set('shiftFrom')} className={hrInput} />
          </Field>
        )}
        <Field label="How they clock in" hint="For a work-from-home day, add it on their page instead.">
          <select value={f.clock} onChange={set('clock')} className={hrInput}>
            {Object.entries(CLOCK_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
          </select>
        </Field>
        <div className="text-sm sm:col-span-2" role="group" aria-label="Work sites">
          <span className="mb-1 block font-medium text-gray-700">Work sites</span>
          {choices.failed ? <span className="text-xs text-red-700">Could not load the sites and shifts. What is set now stays as it is.</span> : (
            <span className="flex flex-wrap gap-x-4 gap-y-2">
              {sites.map((s) => (
                <label key={s.id} className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={f.workSites.includes(s.id)}
                    onChange={(e) => patch({ workSites: e.target.checked ? [...f.workSites, s.id] : f.workSites.filter((x) => x !== s.id) })}
                  />
                  {s.name}
                </label>
              ))}
            </span>
          )}
          <span className="mt-1 block text-xs text-gray-500">None ticked = any active site.</span>
        </div>
      </Group>

      <Group title="Personal">
        <Field label="Date of birth"><DateField value={f.dob} onChange={(v) => patch({ dob: v })} className={hrInput} /></Field>
        <Field label="Gender">
          <select value={f.gender} onChange={set('gender')} className={hrInput}>
            <option value="">Not added</option>
            {(['male', 'female', 'other'] as const).map((v) => <option key={v} value={v}>{GENDER_LABEL[v]}</option>)}
          </select>
        </Field>
        <Field label="Blood group">
          <select value={f.bloodGroup} onChange={set('bloodGroup')} className={hrInput}>
            <option value="">Not added</option>
            {BLOOD_GROUPS.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </Field>
        <Field label="Marital status">
          <select value={f.maritalStatus} onChange={set('maritalStatus')} className={hrInput}>
            <option value="">Not added</option>
            {(['single', 'married', 'divorced', 'widowed'] as const).map((v) => <option key={v} value={v}>{MARITAL_LABEL[v]}</option>)}
          </select>
        </Field>
        <Field label="Father’s, mother’s or spouse’s name"><input value={f.guardianName} onChange={set('guardianName')} maxLength={120} className={hrInput} /></Field>
        <Field label="Other phone"><input value={f.altPhone} onChange={set('altPhone')} inputMode="tel" className={hrInput} /></Field>
        <Field label="Personal email" wide><input type="email" value={f.personalEmail} onChange={set('personalEmail')} className={hrInput} /></Field>
        <Field label="Current address" wide><textarea rows={2} value={f.address} onChange={set('address')} maxLength={500} className={hrInput} /></Field>
        <Field label="Permanent address" wide><textarea rows={2} value={f.permanentAddress} onChange={set('permanentAddress')} maxLength={500} className={hrInput} /></Field>
        <Field label="Education"><input value={f.education} onChange={set('education')} maxLength={300} className={hrInput} /></Field>
        <Field label="Past experience"><input value={f.experience} onChange={set('experience')} maxLength={1000} className={hrInput} /></Field>
      </Group>

      <Group title="Emergency contact">
        <Field label="Contact name"><input value={f.emergencyName} onChange={set('emergencyName')} maxLength={120} className={hrInput} /></Field>
        <Field label="Relation"><input value={f.emergencyRelation} onChange={set('emergencyRelation')} maxLength={40} className={hrInput} /></Field>
        <Field label="Contact phone"><input value={f.emergencyPhone} onChange={set('emergencyPhone')} inputMode="tel" maxLength={20} className={hrInput} /></Field>
      </Group>

      <Group title="ID, PF and bank (PAN, account and UPI are stored encrypted)">
        <Field label="PAN" hint={onFile(employee?.panLast4)}><input value={f.pan} onChange={set('pan')} autoComplete="off" className={hrInput} placeholder={employee?.panLast4 ? `•••• ${employee.panLast4}` : 'ABCDE1234F'} /></Field>
        <Field label="Aadhaar" hint={employee?.aadhaarLast4 ? `On file: •••• ${employee.aadhaarLast4}. Only the last 4 digits are kept.` : 'Only the last 4 digits are kept.'}><input value={f.aadhaar} onChange={set('aadhaar')} inputMode="numeric" autoComplete="off" className={hrInput} /></Field>
        <Field label="UAN (PF)"><input value={f.uan} onChange={set('uan')} inputMode="numeric" className={hrInput} /></Field>
        <Field label="ESIC number"><input value={f.esicNumber} onChange={set('esicNumber')} inputMode="numeric" className={hrInput} /></Field>
        <Field label="Income tax regime">
          <select value={f.taxRegime} onChange={set('taxRegime')} className={hrInput}><option value="new">New</option><option value="old">Old</option></select>
        </Field>
        <Field label="Account holder name"><input value={f.bankHolder} onChange={set('bankHolder')} className={hrInput} /></Field>
        <Field label="Bank account number" hint={onFile(employee?.bank.accountLast4)}><input value={f.bankAccount} onChange={set('bankAccount')} inputMode="numeric" autoComplete="off" className={hrInput} placeholder={employee?.bank.accountLast4 ? `•••• ${employee.bank.accountLast4}` : ''} /></Field>
        <Field label="IFSC"><input value={f.bankIfsc} onChange={set('bankIfsc')} className={hrInput} /></Field>
        <Field label="UPI ID" hint={employee?.bank.hasUpi ? 'A UPI ID is on file. Type a new one only to replace it.' : undefined}><input value={f.upi} onChange={set('upi')} autoComplete="off" className={hrInput} /></Field>
      </Group>

      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className={hrBtnPrimary} disabled={saving}>{saving ? 'Saving…' : submitLabel}</button>
        {onCancel && <button type="button" className={hrBtnGhost} onClick={onCancel} disabled={saving}>Cancel</button>}
      </div>
    </form>
  );
}
