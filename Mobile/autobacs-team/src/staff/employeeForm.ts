/**
 * The add and change form for a person (pure — tests/employeeForm.test.ts). As on the
 * website, only what HR changed is sent, so saving never wipes what is on file. PAN, Aadhaar,
 * the account number and the UPI ID always start empty (the server never sends them back) and
 * are sent only when typed.
 */
import type { Employee, EmployeeInput } from '../api/types';
import { clockMode, type ClockMode } from './profile';

export type EmployeeFields = {
  name: string; designation: string; phone: string; workEmail: string; joinDate: string; confirmationDate: string;
  employmentType: string; status: 'onboarding' | 'active'; manager: string; managerName: string;
  shift: string; shiftFrom: string; workSites: string[]; clock: ClockMode;
  dob: string; gender: string; bloodGroup: string; maritalStatus: string; guardianName: string; altPhone: string; personalEmail: string;
  address: string; permanentAddress: string; education: string; experience: string;
  emergencyName: string; emergencyRelation: string; emergencyPhone: string;
  pan: string; aadhaar: string; uan: string; esicNumber: string; taxRegime: 'new' | 'old';
  bankHolder: string; bankAccount: string; bankIfsc: string; upi: string;
};

export const employeeFields = (e?: Employee): EmployeeFields => ({
  name: e?.name ?? '', designation: e?.designation ?? '', phone: e?.phone ?? '', workEmail: e?.workEmail ?? '',
  joinDate: e?.joinDate ?? '', confirmationDate: e?.confirmationDate ?? '', employmentType: e?.employmentType || 'full_time',
  status: e?.status === 'active' ? 'active' : 'onboarding', manager: e?.manager ?? '', managerName: e?.managerName ?? '',
  shift: e?.shift ?? '', shiftFrom: '', workSites: e?.workSites ?? [], clock: clockMode(e),
  dob: e?.dob ?? '', gender: e?.gender ?? '', bloodGroup: e?.bloodGroup ?? '', maritalStatus: e?.maritalStatus ?? '',
  guardianName: e?.guardianName ?? '', altPhone: e?.altPhone ?? '', personalEmail: e?.personalEmail ?? '',
  address: e?.address ?? '', permanentAddress: e?.permanentAddress ?? '', education: e?.education ?? '', experience: e?.experience ?? '',
  emergencyName: e?.emergencyContact?.name ?? '', emergencyRelation: e?.emergencyContact?.relation ?? '', emergencyPhone: e?.emergencyContact?.phone ?? '',
  pan: '', aadhaar: '', uan: e?.uan ?? '', esicNumber: e?.esicNumber ?? '', taxRegime: e?.taxRegime ?? 'new',
  bankHolder: e?.bank?.holderName ?? '', bankAccount: '', bankIfsc: e?.bank?.ifsc ?? '', upi: '',
});

/** Notice and leaving are set from the Leaving steps on the person's page, never here. */
export const canSetStatus = (e?: Pick<Employee, 'status'>) => !e || e.status === 'onboarding' || e.status === 'active';

const TEXT = ['name', 'designation', 'phone', 'workEmail', 'personalEmail', 'altPhone', 'guardianName', 'address', 'permanentAddress', 'education', 'experience', 'uan', 'esicNumber'] as const;
const OR_NULL = ['joinDate', 'confirmationDate', 'dob', 'manager', 'shift'] as const;
const CHOICES = ['gender', 'bloodGroup', 'maritalStatus'] as const;

export function employeeInput(f: EmployeeFields, before?: Employee): EmployeeInput {
  const base = employeeFields(before);
  const changed = (k: keyof EmployeeFields) => String(f[k]) !== String(base[k]);
  const out: EmployeeInput = {};
  for (const k of TEXT) if (changed(k)) out[k] = f[k].trim();
  for (const k of OR_NULL) if (changed(k)) out[k] = f[k] || null;
  if (before && changed('shift') && f.shiftFrom) out.shiftFrom = f.shiftFrom;
  for (const k of CHOICES) if (changed(k)) out[k] = f[k];
  if (!before || changed('employmentType')) out.employmentType = f.employmentType;
  if (!before || (changed('status') && canSetStatus(before))) out.status = f.status;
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
export function employeeProblem(f: EmployeeFields, before?: Employee): string {
  if (!f.name.trim()) return 'Name is required.';
  return before && !Object.keys(employeeInput(f, before)).length ? 'Nothing has changed.' : '';
}
