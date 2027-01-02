'use client';

/**
 * For Admins and HR only: whether an Admin has to clock in, and which optional
 * alerts reach their phone. An Admin sets anyone's; HR set their own alerts.
 */
import { useState } from 'react';
import { BellRing } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/context/AuthContext';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { hrErrorText } from '@/lib/hr/errors';
import type { AlertChoices, Employee } from '@/lib/hr/types';
import { HrErrorState, HrLoading, hrCard } from './HrStates';

const ALERTS: { key: keyof AlertChoices; label: string; hint: string }[] = [
  { key: 'clock', label: 'My clock-in and clock-out reminders', hint: 'The alarm and reminder everyone else gets.' },
  { key: 'team', label: 'Staff who did not answer an alarm', hint: 'For example: someone has not clocked in and gave no reason.' },
  { key: 'tasks', label: 'Tasks given to me, and mentions', hint: '' },
  { key: 'news', label: 'Announcements', hint: '' },
];

export default function OfficeChoices({ employee }: { employee: Employee }) {
  const { user } = useAuth();
  const byAdmin = user?.role === 'admin';
  const login = useQuery({
    queryKey: hrKeys.employeeLogin(employee.id), queryFn: () => hrApi.employeeLogin(employee.id), enabled: !!employee.user, retry: false,
  }).data?.login;
  const isAdminLogin = login?.role === 'admin';
  if (!login || employee.status === 'exited' || !(isAdminLogin || (login.team === 'hr' && login.active))) return null;
  const showAlerts = byAdmin || employee.user === user?._id;
  if (!isAdminLogin && !showAlerts) return null;
  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-office">
      <h2 id="hr-office" className="mb-2 flex items-center gap-2 font-bold text-gray-900"><BellRing className="h-4 w-4 text-gray-500" aria-hidden="true" /> Clock-in and alerts</h2>
      {isAdminLogin
        ? <ClockNeeded employee={employee} readOnly={!byAdmin} />
        : <p className="text-sm text-gray-600">HR clocks in as usual, from anywhere. Reminders and alarms stay off unless switched on here.</p>}
      {showAlerts && <Alerts employeeId={employee.id} />}
    </section>
  );
}

function ClockNeeded({ employee, readOnly }: { employee: Employee; readOnly: boolean }) {
  const qc = useQueryClient();
  const needed = employee.clockNeeded !== false;
  const save = useMutation({
    mutationFn: (clockNeeded: boolean) => hrApi.updateEmployee(employee.id, employee.rev, { clockNeeded }),
    onSuccess: ({ employee: e }) => { qc.setQueryData(hrKeys.employee(employee.id), { employee: e }); qc.invalidateQueries({ queryKey: hrKeys.employees() }); },
  });
  return (
    <>
      <Check label="Has to clock in" checked={needed} disabled={readOnly || save.isPending} onChange={save.mutate}
        hint={needed ? 'Switched off: from today every working day counts as a full day, with no late marks. Earlier days stay as they are.' : 'Working days count as full days. Switched on again, it starts tomorrow.'} />
      {save.isError && <p role="alert" className="text-sm text-red-700">{hrErrorText(save.error)}</p>}
    </>
  );
}

function Alerts({ employeeId }: { employeeId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: hrKeys.alerts(employeeId), queryFn: () => hrApi.alerts(employeeId), retry: false });
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (input: Partial<AlertChoices>) => hrApi.setAlerts(employeeId, input),
    onSuccess: (out) => { setError(null); qc.setQueryData(hrKeys.alerts(employeeId), out); },
    onError: (err) => setError(hrErrorText(err)),
  });
  if (q.isError) return <HrErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (q.isPending) return <HrLoading />;
  return (
    <fieldset className="mt-3 border-t border-gray-100 pt-3">
      <legend className="sr-only">Phone alerts</legend>
      <p className="text-sm font-semibold text-gray-900">Phone alerts</p>
      {ALERTS.map((a) => <Check key={a.key} label={a.label} hint={a.hint} checked={q.data.alerts[a.key]} disabled={save.isPending} onChange={(on) => save.mutate({ [a.key]: on })} />)}
      <p className="mt-1 text-xs text-gray-500">Requests waiting for an answer, answers to your own requests and payslips always come.</p>
      {error && <p role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
    </fieldset>
  );
}

function Check({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-start gap-2 py-1.5 text-sm text-gray-900">
      <input type="checkbox" className="mt-0.5" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}{hint && <span className="block text-xs text-gray-500">{hint}</span>}</span>
    </label>
  );
}
