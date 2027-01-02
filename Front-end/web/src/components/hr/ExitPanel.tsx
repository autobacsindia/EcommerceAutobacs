'use client';
/**
 * Resignation / exit for one employee (GET/POST /hr/employees/:id/exit,
 * PATCH /hr/exits/:id, POST /hr/exits/:id/withdraw|complete).
 *
 *   record   → "On notice" with a last working day
 *   change   → move the last day, tick returned items (laptop, ID card…)
 *   withdraw → they are staying: back to active
 *   complete → on/after the last day: "Left", profile becomes read-only
 *
 * No money is entered here. The final month is paid by that month's payroll,
 * which the server pro-rates to the last day; leave encashment or notice
 * recovery go in as payroll extra lines. Nothing is optimistic: the card
 * changes only after the server confirms.
 */
import { useState } from 'react';
import Link from 'next/link';
import { DoorOpen } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError, hrErrorText } from '@/lib/hr/errors';
import { dayLabel } from '@/lib/hr/format';
import type { Employee, ExitAsset, ExitCase, ExitType } from '@/lib/hr/types';
import StatusChip from './StatusChip';
import { HrErrorState, HrLoading, hrBtnDanger, hrBtnGhost, hrBtnPrimary, hrCard, hrInput } from './HrStates';

export const EXIT_TYPE_LABEL: Record<ExitType, string> = {
  resignation: 'Resigned',
  termination: 'Let go by the company',
  contract_end: 'Contract ended',
  absconding: 'Stopped coming (absconding)',
};

/** Today in India, YYYY-MM-DD. */
export const istToday = (now = new Date()) => new Date(now.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);

/** "Laptop, ID card" → items, blanks dropped, at most 30. */
export const parseAssets = (text: string): ExitAsset[] =>
  text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 30).map((label) => ({ label: label.slice(0, 80), returned: false }));

export default function ExitPanel({ employee }: { employee: Employee }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: hrKeys.exit(employee.id), queryFn: () => hrApi.employeeExit(employee.id), retry: false });
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: hrKeys.exit(employee.id) }),
    qc.invalidateQueries({ queryKey: hrKeys.employee(employee.id) }),
    qc.invalidateQueries({ queryKey: hrKeys.employees() }),
  ]);
  const open = q.data?.exit?.open ? q.data.exit : null;

  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-exit">
      <h2 id="hr-exit" className="mb-1 flex items-center gap-2 font-bold text-gray-900">
        <DoorOpen className="h-4 w-4 text-gray-500" aria-hidden="true" /> Leaving
      </h2>
      {q.isPending ? (
        <HrLoading />
      ) : q.isError ? (
        <HrErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : open ? (
        <OpenExit key={`${open.id}:${open.rev}`} exit={open} onDone={refresh} />
      ) : employee.status === 'exited' ? (
        <>
          <p className="text-sm text-gray-600">
            Left on {dayLabel(employee.exitDate)}.{q.data?.exit ? ` ${EXIT_TYPE_LABEL[q.data.exit.type]}.` : ''} This profile is read-only now.
          </p>
          <CameBack employee={employee} onDone={refresh} />
        </>
      ) : employee.status === 'active' || employee.status === 'onboarding' ? (
        <RecordExit employeeId={employee.id} onDone={refresh} />
      ) : (
        <p className="text-sm text-gray-500">Nothing to do here.</p>
      )}
    </section>
  );
}

/** Someone who left is working here again: the same record, code and history go on. */
function CameBack({ employee, onDone }: { employee: Employee; onDone: () => Promise<unknown> }) {
  const [show, setShow] = useState(false);
  const [date, setDate] = useState(istToday());
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => hrApi.rejoin(employee.id, date, reason.trim()),
    onSuccess: async () => { setShow(false); await onDone(); },
  });
  if (!show) return <button type="button" className={`${hrBtnGhost} mt-2`} onClick={() => setShow(true)}>They came back to work</button>;
  const bad = !date || reason.trim().length < 3;
  return (
    <form className="mt-2 space-y-2" aria-label="Came back to work" onSubmit={(ev) => { ev.preventDefault(); if (!bad) save.mutate(); }}>
      <label className="block text-sm"><span className="text-gray-700">First day back</span>
        <input type="date" className={hrInput} value={date} onChange={(e) => setDate(e.target.value)} required />
      </label>
      <label className="block text-sm"><span className="text-gray-700">Why</span>
        <input className={hrInput} value={reason} maxLength={400} onChange={(e) => setReason(e.target.value)} placeholder="For example: joined again" />
      </label>
      <p className="text-xs text-gray-500">The days away are not counted as absent and are not paid. Their login stays off: give access back on the <Link href="/hr/logins" className="font-semibold text-emerald-700 underline">Logins</Link> page.</p>
      {save.isError && <p role="alert" className="text-sm text-red-700">{hrErrorText(save.error)}</p>}
      <div className="flex gap-2">
        <button type="submit" className={hrBtnPrimary} disabled={bad || save.isPending}>{save.isPending ? 'Saving…' : 'Open the record again'}</button>
        <button type="button" className={hrBtnGhost} disabled={save.isPending} onClick={() => setShow(false)}>Cancel</button>
      </div>
    </form>
  );
}

function RecordExit({ employeeId, onDone }: { employeeId: string; onDone: () => Promise<unknown> }) {
  const [show, setShow] = useState(false);
  const [type, setType] = useState<ExitType>('resignation');
  const [resignedOn, setResignedOn] = useState(istToday());
  const [lastDay, setLastDay] = useState('');
  const [reason, setReason] = useState('');
  const [assets, setAssets] = useState('');
  const save = useMutation({
    mutationFn: () => hrApi.recordExit(employeeId, { type, resignedOn, lastDay, reason: reason.trim(), assets: parseAssets(assets) }),
    onSuccess: async () => { setShow(false); await onDone(); },
  });

  if (!show) {
    return (
      <>
        <p className="mb-2 text-sm text-gray-600">When someone resigns, record it here with their last working day.</p>
        <button type="button" className={hrBtnGhost} onClick={() => setShow(true)}>Record a resignation</button>
      </>
    );
  }
  const bad = !lastDay || lastDay < resignedOn;
  return (
    <form
      className="space-y-2"
      onSubmit={(ev) => { ev.preventDefault(); if (!bad) save.mutate(); }}
    >
      <label className="block text-sm">
        <span className="text-gray-700">Why are they leaving?</span>
        <select className={hrInput} value={type} onChange={(e) => setType(e.target.value as ExitType)}>
          {(Object.keys(EXIT_TYPE_LABEL) as ExitType[]).map((k) => <option key={k} value={k}>{EXIT_TYPE_LABEL[k]}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm">
          <span className="text-gray-700">Told us on</span>
          <input type="date" className={hrInput} value={resignedOn} onChange={(e) => setResignedOn(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="text-gray-700">Last working day</span>
          <input type="date" className={hrInput} value={lastDay} min={resignedOn} onChange={(e) => setLastDay(e.target.value)} required />
        </label>
      </div>
      <label className="block text-sm">
        <span className="text-gray-700">Note (optional)</span>
        <input className={hrInput} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} placeholder="For example: moving to another city" />
      </label>
      <label className="block text-sm">
        <span className="text-gray-700">Things to hand back (optional, comma separated)</span>
        <input className={hrInput} value={assets} onChange={(e) => setAssets(e.target.value)} placeholder="Laptop, ID card, shop keys" />
      </label>
      <p className="text-xs text-gray-500">
        They show as &quot;On notice&quot; until the last day. Their last month&apos;s pay counts only the days up to the last day.
      </p>
      <div className="flex gap-2">
        <button type="submit" className={hrBtnPrimary} disabled={bad || save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
        <button type="button" className={hrBtnGhost} onClick={() => setShow(false)} disabled={save.isPending}>Cancel</button>
      </div>
      {save.isError && <p role="alert" className="text-sm text-red-700">{describeHrError(save.error).message}</p>}
    </form>
  );
}

function OpenExit({ exit, onDone }: { exit: ExitCase; onDone: () => Promise<unknown> }) {
  const [mode, setMode] = useState<'none' | 'move' | 'withdraw'>('none');
  const [lastDay, setLastDay] = useState(exit.lastDay);
  const [reason, setReason] = useState('');
  const today = istToday();
  const pastLastDay = exit.lastDay <= today;
  const reset = async () => { setMode('none'); setReason(''); await onDone(); };

  const tick = useMutation({
    mutationFn: (i: number) => hrApi.updateExit(exit.id, exit.rev, {
      assets: exit.assets.map((a, j) => (j === i ? { ...a, returned: !a.returned } : a)),
    }),
    onSuccess: onDone,
  });
  const move = useMutation({ mutationFn: () => hrApi.updateExit(exit.id, exit.rev, { lastDay, reason: reason.trim() }), onSuccess: reset });
  const withdraw = useMutation({ mutationFn: () => hrApi.withdrawExit(exit.id, exit.rev, reason.trim()), onSuccess: reset });
  const complete = useMutation({ mutationFn: () => hrApi.completeExit(exit.id, exit.rev), onSuccess: onDone });
  const busy = tick.isPending || move.isPending || withdraw.isPending || complete.isPending;
  const err = tick.error || move.error || withdraw.error || complete.error;
  const pending = exit.assets.filter((a) => !a.returned);

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip tone="warn">On notice</StatusChip>
        <span className="text-gray-700">{EXIT_TYPE_LABEL[exit.type]} on {dayLabel(exit.resignedOn)}</span>
      </div>
      <p className="text-gray-900">
        Last working day: <strong>{dayLabel(exit.lastDay)}</strong> <span className="text-gray-500">({exit.noticeDays} days&apos; notice)</span>
      </p>
      <p className="text-xs text-gray-500">Their staff login switches off by itself the day after.</p>
      {exit.reason && <p className="text-gray-600">{exit.reason}</p>}

      {exit.assets.length > 0 && (
        <fieldset>
          <legend className="mb-1 font-medium text-gray-700">Handed back</legend>
          <ul className="space-y-1">
            {exit.assets.map((a, i) => (
              <li key={`${a.label}-${i}`}>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={a.returned} disabled={busy} onChange={() => tick.mutate(i)} />
                  <span className={a.returned ? 'text-gray-500 line-through' : 'text-gray-900'}>{a.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      {mode === 'move' && (
        <form className="space-y-2" onSubmit={(ev) => { ev.preventDefault(); move.mutate(); }}>
          <label className="block">
            <span className="text-gray-700">New last working day</span>
            <input type="date" className={hrInput} value={lastDay} min={exit.resignedOn} onChange={(e) => setLastDay(e.target.value)} required />
          </label>
          <label className="block">
            <span className="text-gray-700">Why the change?</span>
            <input className={hrInput} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} />
          </label>
          <div className="flex gap-2">
            <button type="submit" className={hrBtnPrimary} disabled={busy || reason.trim().length < 3 || lastDay === exit.lastDay}>Save new day</button>
            <button type="button" className={hrBtnGhost} onClick={() => setMode('none')}>Cancel</button>
          </div>
        </form>
      )}

      {mode === 'withdraw' && (
        <form className="space-y-2" onSubmit={(ev) => { ev.preventDefault(); withdraw.mutate(); }}>
          <label className="block">
            <span className="text-gray-700">They are staying. Why? (kept in the history)</span>
            <input className={hrInput} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} />
          </label>
          <div className="flex gap-2">
            <button type="submit" className={hrBtnPrimary} disabled={busy || reason.trim().length < 3}>Yes, they are staying</button>
            <button type="button" className={hrBtnGhost} onClick={() => setMode('none')}>Cancel</button>
          </div>
        </form>
      )}

      {mode === 'none' && (
        <div className="flex flex-wrap gap-2">
          {pastLastDay && (
            <button
              type="button"
              className={hrBtnDanger}
              disabled={busy}
              onClick={() => {
                const warn = pending.length ? `\n\nNot handed back yet: ${pending.map((a) => a.label).join(', ')}.` : '';
                if (window.confirm(`Mark them as left? Their profile becomes read-only and their phone can no longer clock in.${warn}`)) complete.mutate();
              }}
            >
              {complete.isPending ? 'Saving…' : 'Mark as left'}
            </button>
          )}
          <button type="button" className={hrBtnGhost} disabled={busy} onClick={() => { setLastDay(exit.lastDay); setMode('move'); }}>Change last day</button>
          <button type="button" className={hrBtnGhost} disabled={busy} onClick={() => setMode('withdraw')}>They are staying</button>
        </div>
      )}
      {!pastLastDay && mode === 'none' && (
        <p className="text-xs text-gray-500">You can mark them as left from {dayLabel(exit.lastDay)}.</p>
      )}
      {err && <p role="alert" className="text-red-700">{describeHrError(err).message}</p>}
    </div>
  );
}
