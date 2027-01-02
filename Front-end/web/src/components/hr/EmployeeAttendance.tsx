'use client';

import { Fragment, useRef, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Plus, ScanFace } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { hoursOn, useOfficeHours } from '@/hooks/queries/useOfficeHours';
import { describeHrError } from '@/lib/hr/errors';
import { currentMonthIST, dayLabel, minutesLabel, monthLabel, shiftMonth, timeLabel, todayIST } from '@/lib/hr/format';
import type { AttendanceDay, FaceStatus, ManualPunchType } from '@/lib/hr/types';
import DayEditor, { PUNCH_LABEL, PUNCH_TYPES } from './DayEditor';
import StatusChip, { type ChipTone } from './StatusChip';
import { HrErrorState, HrLoading, hrBtnGhost, hrBtnPrimary, hrCard, hrInput, hrTable, hrTd, hrTh } from './HrStates';

const DAY_LABEL: Record<string, { label: string; tone: ChipTone }> = {
  present: { label: 'Present', tone: 'ok' },
  holiday_worked: { label: 'Worked a holiday', tone: 'ok' },
  half_day: { label: 'Half day', tone: 'warn' },
  absent: { label: 'Absent', tone: 'bad' },
  leave: { label: 'On leave', tone: 'info' },
  half_leave: { label: 'Half-day leave', tone: 'info' },
  holiday: { label: 'Holiday', tone: 'muted' },
  weekly_off: { label: 'Weekly off', tone: 'muted' },
};

export function dayChip(d: AttendanceDay): { label: string; tone: ChipTone } {
  if (d.needsReview) return { label: 'Needs review', tone: 'warn' };
  if (d.noClock && d.status === 'present' && !d.firstIn) return { label: 'Counted as present', tone: 'muted' };
  const base = DAY_LABEL[d.status] ?? { label: d.status, tone: 'muted' as ChipTone };
  const worked = d.status === 'present' || d.status === 'half_day';
  if (worked && d.workFromHome) return { ...base, label: `${base.label} · from home` };
  if (worked && d.onDuty) return { ...base, label: `${base.label} · on-duty` };
  return base;
}

/** 'YYYY-MM-DD' + 'HH:MM' (India time) → an ISO instant. */
export const istToIso = (date: string, time: string): string => new Date(`${date}T${time}:00+05:30`).toISOString();

const newPunchId = () => `hrm-${(globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9-]/g, '')}`.slice(0, 64);

/**
 * HR adds a clock-in/out for someone (their attendance is recorded by HR, or
 * they forgot and phoned in). The same entry keeps one id until it is saved, so
 * a double click or a retry after a network error stores ONE punch (server replay).
 */
function AddPunch({ employeeId, onDone }: { employeeId: string; onDone: () => void }) {
  const qc = useQueryClient();
  const [date, setDate] = useState(() => todayIST());
  const [type, setType] = useState<ManualPunchType>('in');
  // Until HR picks a time: the opening time of the day chosen.
  const [picked, setTime] = useState<string | null>(null);
  const officeHours = useOfficeHours();
  const time = picked ?? hoursOn(officeHours, date)?.start ?? '';
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(newPunchId());
  const m = useMutation({
    mutationFn: () => hrApi.addPunch(employeeId, { clientPunchId: idRef.current, type, date, at: istToIso(date, time), note: note.trim() }),
    onSuccess: () => {
      idRef.current = newPunchId();
      setError(null);
      setNote('');
      qc.invalidateQueries({ queryKey: hrKeys.employees() });
      onDone();
    },
    onError: (err) => setError(describeHrError(err).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) { setError('Pick a day and a time.'); return; }
    if (date > todayIST()) { setError('That day is in the future.'); return; }
    if (note.trim().length < 3) { setError('Say why HR is adding this (for example "worked at the customer site").'); return; }
    setError(null);
    m.mutate();
  };
  const busy = m.isPending;
  return (
    <form noValidate onSubmit={submit} className="mt-3 grid gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3 sm:grid-cols-4">
      <label className="text-xs text-gray-600">Day
        <input type="date" value={date} max={todayIST()} onChange={(e) => { setDate(e.target.value); idRef.current = newPunchId(); }} className={hrInput} disabled={busy} />
      </label>
      <label className="text-xs text-gray-600">Punch
        <select value={type} onChange={(e) => { setType(e.target.value as ManualPunchType); idRef.current = newPunchId(); }} className={hrInput} disabled={busy}>
          {PUNCH_TYPES.map((t) => <option key={t} value={t}>{PUNCH_LABEL[t]}</option>)}
        </select>
      </label>
      <label className="text-xs text-gray-600">Time (India)
        <input type="time" value={time} onChange={(e) => { setTime(e.target.value); idRef.current = newPunchId(); }} className={hrInput} disabled={busy} />
      </label>
      <label className="text-xs text-gray-600">Why
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason (kept in the audit log)" className={hrInput} disabled={busy} />
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-4">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save punch'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onDone}>Cancel</button>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
    </form>
  );
}

/** One employee's month, day by day, with the counts payroll uses. */
export function EmployeeAttendance({ employeeId, readOnly = false, manual = false }: { employeeId: string; readOnly?: boolean; manual?: boolean }) {
  const [month, setMonth] = useState(() => currentMonthIST());
  const [adding, setAdding] = useState(false);
  const [fixing, setFixing] = useState<string | null>(null);
  const q = useQuery({ queryKey: hrKeys.employeeMonth(employeeId, month), queryFn: () => hrApi.employeeMonth(employeeId, month), retry: false });
  const days = (q.data?.days ?? []).filter((d) => d.date <= todayIST());
  const s = q.data?.summary;
  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-attendance">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="hr-attendance" className="font-bold text-gray-900">Attendance · {monthLabel(month)}</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={hrBtnGhost} aria-label="Previous month" onClick={() => setMonth((m) => shiftMonth(m, -1))}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
          <button type="button" className={hrBtnGhost} aria-label="Next month" disabled={month >= currentMonthIST()} onClick={() => setMonth((m) => shiftMonth(m, 1))}><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
          {!readOnly && !adding && (
            <button type="button" className={hrBtnGhost} onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Add a punch</button>
          )}
        </div>
      </div>
      {manual && !readOnly && <p className="mb-2 text-sm text-amber-800">This person&rsquo;s attendance is recorded by HR. Add their clock-in and clock-out here each day.</p>}
      {adding && <AddPunch employeeId={employeeId} onDone={() => setAdding(false)} />}
      {q.isError ? <HrErrorState error={q.error} onRetry={() => q.refetch()} /> : q.isPending ? <HrLoading /> : (
        <>
          {s && (
            <p className="my-2 text-sm text-gray-700">
              Present <b>{s.presentDays}</b> · Half days <b>{s.halfDays}</b> · Absent <b>{s.absentDays}</b> · Leave <b>{s.leaveDays}</b>
              {s.lateCount !== undefined && <> · Late <b>{s.lateCount}</b></>}
              {s.earlyCount !== undefined && <> · Left early <b>{s.earlyCount}</b></>}
              {!!s.unresolvedDays && <> · <span className="text-amber-800">{s.unresolvedDays} day(s) need review</span></>}
            </p>
          )}
          {!days.length ? <p className="text-sm text-gray-500">No days recorded in this month yet.</p> : (
            <div className="overflow-x-auto">
              <table className={`${hrTable} min-w-[640px]`}>
                <thead><tr><th className={hrTh}>Day</th><th className={hrTh}>Status</th><th className={hrTh}>In – out</th><th className={hrTh}>Worked</th><th className={hrTh}>Late</th>{!readOnly && <th className={hrTh}><span className="sr-only">Change</span></th>}</tr></thead>
                <tbody>
                  {days.map((d) => {
                    const c = dayChip(d);
                    return (
                      <Fragment key={d.date}>
                      <tr>
                        <td className={`${hrTd} whitespace-nowrap`}>{dayLabel(d.date)}</td>
                        <td className={hrTd}><StatusChip tone={c.tone}>{c.label}</StatusChip>{d.autoClosed && <span className="ml-1 text-xs text-gray-500">auto-closed</span>}</td>
                        <td className={`${hrTd} whitespace-nowrap`}>{d.firstIn ? `${timeLabel(d.firstIn)} – ${d.lastOut ? timeLabel(d.lastOut) : '…'}` : '—'}</td>
                        <td className={`${hrTd} tabular-nums`}>{d.workedMinutes ? minutesLabel(d.workedMinutes) : '—'}</td>
                        <td className={`${hrTd} text-xs`}>
                          {d.isLate ? `Late ${d.lateMinutes}m` : ''}
                        </td>
                        {!readOnly && (
                          <td className={`${hrTd} text-right`}>
                            <button type="button" className={hrBtnGhost} aria-expanded={fixing === d.date} aria-label={`Change times on ${dayLabel(d.date)}`} onClick={() => setFixing(fixing === d.date ? null : d.date)}>Change</button>
                          </td>
                        )}
                      </tr>
                      {fixing === d.date && !readOnly && (
                        <tr><td colSpan={6} className={hrTd}><DayEditor employeeId={employeeId} date={d.date} onClose={() => setFixing(null)} onSaved={() => setFixing(null)} /></td></tr>
                      )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

const FACE_TEXT: Record<string, string> = {
  none: 'Not set up yet',
  enrolled: 'Set up',
  reenrol_allowed: 'Allowed to set up again (waiting for the person)',
  withdrawn: 'Consent withdrawn',
  deleted: 'Face data deleted',
};

/** Face clock-in status, and HR letting someone set their face up again (new phone, changed look). */
export function FacePanel({ employeeId, readOnly = false }: { employeeId: string; readOnly?: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: hrKeys.face(employeeId), queryFn: () => hrApi.employeeFace(employeeId), retry: false });
  const [confirming, setConfirming] = useState(false);
  const m = useMutation({
    mutationFn: () => hrApi.allowFaceReenrol(employeeId),
    onSuccess: (out) => { setConfirming(false); qc.setQueryData(hrKeys.face(employeeId), out); },
    onSettled: () => qc.invalidateQueries({ queryKey: hrKeys.face(employeeId) }),
  });
  const f: FaceStatus | undefined = q.data?.face;
  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-face">
      <h2 id="hr-face" className="mb-1 flex items-center gap-1.5 font-bold text-gray-900"><ScanFace className="h-4 w-4" aria-hidden="true" /> Face clock-in</h2>
      {q.isError ? <HrErrorState error={q.error} onRetry={() => q.refetch()} /> : q.isPending || !f ? <HrLoading /> : (
        <>
          <p className="text-sm text-gray-700">{FACE_TEXT[f.status] ?? f.status}{f.enrolledAt && f.status === 'enrolled' ? ` · since ${dayLabel(String(f.enrolledAt).slice(0, 10))}` : ''}</p>
          {f.needsReenrol && <p className="mt-1 text-sm text-amber-800">The app was upgraded; this person must set their face up again at their next clock-in.</p>}
          {!readOnly && f.status === 'enrolled' && (
            confirming ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-sm text-gray-700">They will be asked to scan their face again in the app. Continue?</span>
                <button type="button" className={hrBtnPrimary} disabled={m.isPending} onClick={() => m.mutate()}>{m.isPending ? 'Saving…' : 'Yes, allow'}</button>
                <button type="button" className={hrBtnGhost} disabled={m.isPending} onClick={() => setConfirming(false)}>No</button>
              </div>
            ) : (
              <button type="button" className={`${hrBtnGhost} mt-2`} onClick={() => setConfirming(true)}>Allow face set-up again</button>
            )
          )}
          {m.isError && <p role="alert" className="mt-1 text-sm text-red-700">{describeHrError(m.error).message}</p>}
        </>
      )}
    </section>
  );
}
