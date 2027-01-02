'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Circle, Pencil } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { dateInWords } from '@/lib/dayFirstDate';
import { halfDaysNumber } from '@/lib/hr/format';
import type { Employee, EmployeeInput } from '@/lib/hr/types';
import EmployeeForm, { CLOCK_LABEL, EMPLOYMENT_LABEL, GENDER_LABEL, MARITAL_LABEL, clockMode, useAttendanceChoices } from './EmployeeForm';
import SalaryPanel from './SalaryPanel';
import EmployeeLeave from './EmployeeLeave';
import EmployeeAway from './EmployeeAway';
import { EmployeeEarlyLeave } from './EarlyLeave';
import { EmployeeDocuments, EmployeePayslips } from './EmployeeFiles';
import LoginLink from './LoginLink';
import DevicesPanel from './DevicesPanel';
import CompOffPanel from './CompOffPanel';
import OfficeChoices from './OfficeChoices';
import ExitPanel from './ExitPanel';
import { EmployeeAttendance, FacePanel } from './EmployeeAttendance';
import StatusChip from './StatusChip';
import Initials from './Initials';
import { STATUS_CHIP, teamLabel } from './EmployeesList';
import { HrHistoryList } from './HrHistory';
import { HrErrorState, HrLoading, hrBtnGhost, hrCard } from './HrStates';

const last4 = (v: string | undefined) => (v ? `•••• ${v}` : '');
/** With the year: these are birth, joining and leaving dates. */
const day = (v: string | null | undefined) => (v ? dateInWords(v) : '');

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-gray-100 py-2 text-sm last:border-0">
      <dt className="shrink-0 text-gray-500">{label}</dt>
      <dd className={`min-w-0 break-words text-right ${value ? 'font-medium text-gray-900' : 'text-gray-400'}`}>{value || 'Not added'}</dd>
    </div>
  );
}

export function OnboardingChecklist({ employee }: { employee: Employee }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const toggle = useMutation({
    mutationFn: ({ key, done }: { key: string; done: boolean }) => hrApi.setOnboardingItem(employee.id, key, done),
    onSuccess: ({ employee: updated }) => {
      setError(null);
      qc.setQueryData(hrKeys.employee(employee.id), { employee: updated });
      qc.invalidateQueries({ queryKey: hrKeys.employees() });
    },
    onError: (err) => setError(describeHrError(err).message),
  });
  const items = employee.onboarding;
  const done = items.filter((i) => i.done).length;
  const readOnly = employee.status === 'exited';

  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-onboarding">
      <div className="mb-2 flex items-center justify-between">
        <h2 id="hr-onboarding" className="font-bold text-gray-900">Onboarding</h2>
        <StatusChip tone={done === items.length ? 'ok' : 'warn'}>{done === items.length ? 'Done' : `${done} of ${items.length} done`}</StatusChip>
      </div>
      {!items.length ? <p className="text-sm text-gray-500">No checklist for this person.</p> : (
        <ul className="space-y-1">
          {items.map((i) => {
            const busy = toggle.isPending && toggle.variables?.key === i.key;
            return (
              <li key={i.key}>
                <button
                  type="button"
                  disabled={readOnly || toggle.isPending}
                  onClick={() => toggle.mutate({ key: i.key, done: !i.done })}
                  aria-pressed={i.done}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-gray-50 disabled:cursor-default"
                >
                  {i.done ? <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden="true" /> : <Circle className="h-5 w-5 text-gray-300" aria-hidden="true" />}
                  <span className={i.done ? 'text-gray-900' : 'text-gray-600'}>{i.label}</span>
                  {busy && <span className="ml-auto text-xs text-gray-400">Saving…</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </section>
  );
}

/** Everything HR holds about the person; blanks show as "Not added" so gaps are easy to see. */
export function EmployeeProfileCards({ e }: { e: Employee }) {
  const choices = useAttendanceChoices();
  const shiftText = (id: string | null) => {
    const s = choices.shifts.find((x) => x.id === id);
    return !id ? 'The usual shift' : s ? `${s.name} (${s.start}–${s.end})` : 'Set';
  };
  const siteNames = e.workSites.map((id) => choices.sites.find((s) => s.id === id)?.name).filter(Boolean).join(', ');
  const contact = e.emergencyContact;
  const card = (id: string, title: string, rows: React.ReactNode) => (
    <section className={`${hrCard} p-4`} aria-labelledby={id}>
      <h2 id={id} className="mb-1 font-bold text-gray-900">{title}</h2>
      <dl>{rows}</dl>
    </section>
  );
  return (
    <div className="space-y-4">
      {card('hr-profile', 'Job', <>
        <Row label="Employee code" value={e.employeeCode} />
        <Row label="Designation" value={e.designation} />
        <Row label="Team" value={e.team ? teamLabel(e.team) : ''} />
        <Row label="Reports to" value={e.manager ? e.managerName || 'Someone who has left' : 'Their team head'} />
        <Row label="Employment type" value={EMPLOYMENT_LABEL[e.employmentType]} />
        <Row label="Joined" value={day(e.joinDate)} />
        <Row label="Confirmed" value={day(e.confirmationDate)} />
        {e.gaps?.map((g) => <Row key={g.from} label="Was away" value={`${day(g.from)} – ${day(g.to)}`} />)}
        {e.exitDate && <Row label="Last working day" value={day(e.exitDate)} />}
        <Row label="Phone" value={e.phone} />
        <Row label="Work email" value={e.workEmail} />
        <Row label="Login linked" value={e.user ? 'Yes' : 'Not yet'} />
      </>)}
      {card('hr-att-setup', 'Attendance setup', <>
        <Row label="Shift" value={shiftText(e.shift)} />
        {e.shiftChanges?.map((c) => <Row key={c.from} label={`From ${day(c.from)}`} value={shiftText(c.shift)} />)}
        <Row label="Work sites" value={!e.workSites.length ? 'Any active site' : siteNames || `${e.workSites.length} set`} />
        <Row label="Clocking in" value={e.clockNeeded === false ? 'Not needed (Admin)' : CLOCK_LABEL[clockMode(e)]} />
      </>)}
      {card('hr-personal', 'Personal', <>
        <Row label="Date of birth" value={day(e.dob)} />
        <Row label="Gender" value={GENDER_LABEL[e.gender]} />
        <Row label="Blood group" value={e.bloodGroup} />
        <Row label="Marital status" value={MARITAL_LABEL[e.maritalStatus ?? '']} />
        <Row label="Father, mother or spouse" value={e.guardianName} />
        <Row label="Other phone" value={e.altPhone} />
        <Row label="Personal email" value={e.personalEmail} />
        <Row label="Current address" value={e.address} />
        <Row label="Permanent address" value={e.permanentAddress} />
        <Row label="Education" value={e.education} />
        <Row label="Past experience" value={e.experience} />
        <Row label="Emergency contact" value={[contact?.name, contact?.relation, contact?.phone].filter(Boolean).join(' · ')} />
      </>)}
      {card('hr-ids', 'ID, PF and bank', <>
        <Row label="PAN" value={last4(e.panLast4)} />
        <Row label="Aadhaar" value={last4(e.aadhaarLast4)} />
        <Row label="UAN (PF)" value={e.uan} />
        <Row label="ESIC number" value={e.esicNumber} />
        <Row label="Tax regime" value={e.taxRegime === 'old' ? 'Old' : 'New'} />
        <Row label="Account holder" value={e.bank.holderName} />
        <Row label="Bank account" value={last4(e.bank.accountLast4)} />
        <Row label="IFSC" value={e.bank.ifsc} />
        <Row label="UPI" value={e.bank.hasUpi ? 'On file' : ''} />
      </>)}
    </div>
  );
}

function LeaveBalances({ employeeId }: { employeeId: string }) {
  const year = new Date().getFullYear();
  const q = useQuery({ queryKey: hrKeys.balances(employeeId, year), queryFn: () => hrApi.employeeBalances(employeeId, year), retry: false });
  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-balances">
      <h2 id="hr-balances" className="mb-2 font-bold text-gray-900">Leave left in {year}</h2>
      {q.isPending ? <HrLoading /> : q.isError ? <HrErrorState error={q.error} /> : !q.data.items.length ? (
        <p className="text-sm text-gray-500">
          No leave types set up yet.{' '}
          <Link href="/hr/leave-types" className="font-semibold text-emerald-700 underline">Set up leave types</Link>
        </p>
      ) : (
        <ul className="grid grid-cols-3 gap-2">
          {q.data.items.map((b) => (
            <li key={b.leaveType.id} className="rounded-lg bg-gray-50 p-3 text-center">
              <p className="text-xl font-bold text-gray-900">{halfDaysNumber(b.available)}</p>
              <p className="text-xs text-gray-500">{b.leaveType.name}</p>
              {b.pending > 0 && <p className="text-[11px] text-amber-700">{halfDaysNumber(b.pending)} waiting</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function EmployeeDetail({ id }: { id: string }) {
  const qc = useQueryClient();
  // The record as it was when Edit was pressed. The page refreshes by itself when someone else
  // (HR or an admin) saves, and the form must not take their newer version as its own: saving
  // against the old one is refused (409) instead of quietly undoing their change.
  const [editing, setEditing] = useState<Employee | null>(null);
  const q = useQuery({ queryKey: hrKeys.employee(id), queryFn: () => hrApi.getEmployee(id), retry: false });

  const save = async (input: EmployeeInput) => {
    if (!editing) return;
    const { employee } = await hrApi.updateEmployee(id, editing.rev, input);
    qc.setQueryData(hrKeys.employee(id), { employee });
    // Under employees(): this page is read again too (the manager's name comes with the read).
    qc.invalidateQueries({ queryKey: hrKeys.employees() });
    setEditing(null);
  };

  const back = <Link href="/hr/employees" className="mb-3 inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> All employees</Link>;
  if (q.isPending) return <div className="max-w-5xl">{back}<HrLoading /></div>;
  // A failed refresh in the background keeps the page (and a half-filled form); only a first load shows the error.
  if (!q.data) return <div className="max-w-5xl">{back}<HrErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  const e = q.data.employee;
  const chip = STATUS_CHIP[e.status];

  return (
    <div className="max-w-5xl">
      {back}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Initials name={e.name} />
          <div>
            <h1 className="text-xl font-bold text-gray-900">{e.name}</h1>
            <p className="text-sm text-gray-500">{[e.designation, teamLabel(e.team), e.employeeCode].filter(Boolean).join(' · ')}</p>
          </div>
          <StatusChip tone={chip.tone}>{chip.label}</StatusChip>
        </div>
        {!editing && e.status !== 'exited' && (
          <button type="button" className={hrBtnGhost} onClick={() => setEditing(e)}><Pencil className="h-4 w-4" aria-hidden="true" /> Edit</button>
        )}
      </div>

      {editing ? (
        <div className={`${hrCard} p-4`}>
          <EmployeeForm employee={editing} submitLabel="Save changes" onSubmit={save} onCancel={() => setEditing(null)} />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <EmployeeProfileCards e={e} />
          <div className="space-y-4">
            <LoginLink employee={e} />
            <OfficeChoices employee={e} />
            <DevicesPanel employeeId={e.id} readOnly={e.status === 'exited'} />
            <FacePanel employeeId={e.id} readOnly={e.status === 'exited'} />
            <OnboardingChecklist employee={e} />
            <LeaveBalances employeeId={e.id} />
            <CompOffPanel employeeId={e.id} readOnly={e.status === 'exited'} />
            <ExitPanel employee={e} />
          </div>
          <div className="lg:col-span-2"><EmployeeAttendance employeeId={e.id} readOnly={e.status === 'exited'} manual={e.manualAttendance} /></div>
          <div className="lg:col-span-2"><EmployeeLeave employeeId={e.id} readOnly={e.status === 'exited'} /></div>
          <div className="lg:col-span-2"><EmployeeAway employeeId={e.id} readOnly={e.status === 'exited'} /></div>
          <div className="lg:col-span-2"><EmployeeEarlyLeave employeeId={e.id} readOnly={e.status === 'exited'} /></div>
          <div className="lg:col-span-2"><SalaryPanel employeeId={e.id} readOnly={e.status === 'exited'} /></div>
          <EmployeeDocuments employeeId={e.id} readOnly={e.status === 'exited'} />
          <EmployeePayslips employeeId={e.id} />
          <section className={`${hrCard} lg:col-span-2`}>
            <h2 className="px-4 pt-4 text-sm font-bold text-gray-900">History</h2>
            <HrHistoryList employeeId={e.id} />
          </section>
        </div>
      )}
    </div>
  );
}
