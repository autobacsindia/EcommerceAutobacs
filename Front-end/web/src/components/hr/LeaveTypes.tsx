'use client';

/**
 * HR → Leave types (routes/hr/leave.js). Lists every type (inactive too), seeds
 * the standard set when there are none, adds and edits types, and turns a type
 * off instead of deleting it (requests and the ledger keep pointing at it).
 *
 * Quotas travel as HALF-days; this screen shows and takes DAYS (0.5 steps) and
 * converts only at the edge. Nothing is optimistic: the list changes after the
 * server answers, and every server refusal is shown as-is.
 */
import { useState, type FormEvent, type ReactNode } from 'react';
import { CalendarPlus, Pencil, Plus, Sparkles } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { currentMonthIST, halfDaysLabel, monthLabel } from '@/lib/hr/format';
import type { LeaveAccrual, LeaveType, LeaveTypeInput } from '@/lib/hr/types';
import YearEndClose from './YearEndClose';
import StatusChip from './StatusChip';
import {
  HrEmpty, HrErrorState, HrLoading, HrPageHeader, hrBtnGhost, hrBtnPrimary, hrCard, hrInput, hrTable, hrTd, hrTh,
} from './HrStates';

// Model bounds (models/hr/LeaveType.js). The PATCH path may skip schema
// validators, so the form enforces them before sending.
const MAX_QUOTA_DAYS = 365;
const MAX_NOTICE_DAYS = 90;
const MAX_DOCUMENT_DAYS = 60;

const ACCRUAL_LABEL: Record<LeaveAccrual, string> = {
  yearly_upfront: 'All at the start of the year',
  monthly: 'A little each month',
  comp_off: 'Earned by working a day off',
};

/** What "Add standard leave types" creates — mirrors DEFAULT_LEAVE_TYPES on the server. */
export const STANDARD_TYPES: ReadonlyArray<{ name: string; code: string; days: string; note: string }> = [
  { name: 'Casual leave', code: 'CL', days: '8 days a year', note: 'Paid. Given at the start of the year. Apply 1 day ahead.' },
  { name: 'Sick leave', code: 'SL', days: '6 days a year', note: 'Paid. Given at the start of the year. Doctor’s note after 2 days.' },
  { name: 'Earned leave', code: 'EL', days: '12 days a year', note: 'Paid. 1 day added each month. Up to 30 days carry over. Apply 7 days ahead.' },
  { name: 'Leave without pay', code: 'LOP', days: 'No limit', note: 'Unpaid. Used when someone has no paid leave left.' },
  { name: 'Comp-off', code: 'COMP', days: 'Earned', note: 'Paid. 1 day for each weekly off or holiday worked (½ for a short day). Use within 60 days.' },
];

// ── Form state (strings while typing; converted on submit) ────────────────────
type FormState = {
  code: string;
  name: string;
  days: string;
  paid: boolean;
  accrual: LeaveAccrual;
  carryDays: string;
  minNoticeDays: string;
  documentAfterDays: string;
  allowHalfDay: boolean;
  sandwich: boolean;
  encashable: boolean;
  allowNegative: boolean;
};

const NEW_FORM: FormState = {
  code: '', name: '', days: '0', paid: true, accrual: 'yearly_upfront', carryDays: '0', minNoticeDays: '0', documentAfterDays: '0',
  allowHalfDay: true, sandwich: false, encashable: false, allowNegative: false,
};

const daysText = (halfDays: number) => String(halfDays / 2);

const fromType = (t: LeaveType): FormState => ({
  code: t.code,
  name: t.name,
  days: daysText(t.annualQuotaHalfDays),
  paid: t.paid,
  accrual: t.accrual,
  carryDays: daysText(t.carryForwardMaxHalfDays),
  minNoticeDays: String(t.minNoticeDays),
  documentAfterDays: String(t.documentAfterDays),
  allowHalfDay: t.allowHalfDay,
  sandwich: t.sandwich,
  encashable: t.encashable,
  allowNegative: t.allowNegative,
});

/** "4.5" days → 9 half-days; null when not a 0.5 step within 0..max. */
export function daysToHalfDays(text: string, max = MAX_QUOTA_DAYS): number | null {
  const s = text.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const half = Number(s) * 2;
  if (!Number.isInteger(half) || half < 0 || half > max * 2) return null;
  return half;
}

function wholeNumber(text: string, max: number): number | null {
  const s = text.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return n <= max ? n : null;
}

/** Validates and converts the form; returns a plain-English error or the payload. */
export function toInput(f: FormState, isNew: boolean): { error: string } | { input: LeaveTypeInput } {
  const code = f.code.trim().toUpperCase();
  if (isNew && !/^[A-Z0-9]{1,10}$/.test(code)) return { error: 'Code is 1–10 letters or numbers, e.g. CL.' };
  const name = f.name.trim();
  if (!name) return { error: 'Give the leave type a name.' };
  const quota = daysToHalfDays(f.days);
  if (quota === null) return { error: `Days per year must be 0 to ${MAX_QUOTA_DAYS}, in steps of 0.5.` };
  const carry = daysToHalfDays(f.carryDays);
  if (carry === null) return { error: `Carry over must be 0 to ${MAX_QUOTA_DAYS} days, in steps of 0.5.` };
  const notice = wholeNumber(f.minNoticeDays, MAX_NOTICE_DAYS);
  if (notice === null) return { error: `Days of notice must be a whole number from 0 to ${MAX_NOTICE_DAYS}.` };
  const doc = wholeNumber(f.documentAfterDays, MAX_DOCUMENT_DAYS);
  if (doc === null) return { error: `"Ask for a document after" must be a whole number from 0 to ${MAX_DOCUMENT_DAYS}.` };
  const input: LeaveTypeInput = {
    name,
    paid: f.paid,
    annualQuotaHalfDays: quota,
    accrual: f.accrual,
    carryForwardMaxHalfDays: carry,
    minNoticeDays: notice,
    documentAfterDays: doc,
    allowHalfDay: f.allowHalfDay,
    sandwich: f.sandwich,
    encashable: f.encashable,
    allowNegative: f.allowNegative,
  };
  if (isNew) input.code = code;
  return { input };
}

// ── Form ─────────────────────────────────────────────────────────────────────
function Check({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 accent-emerald-700" />
      <span>
        <span className="font-medium text-gray-800">{label}</span>
        <span className="block text-xs text-gray-500">{hint}</span>
      </span>
    </label>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-gray-700">{label}</span>
      {children}
      {hint && <span className="mt-0.5 block text-xs text-gray-500">{hint}</span>}
    </label>
  );
}

function LeaveTypeForm({ existing, onDone }: { existing?: LeaveType; onDone: () => void }) {
  const qc = useQueryClient();
  const isNew = !existing;
  const [f, setF] = useState<FormState>(() => (existing ? fromType(existing) : NEW_FORM));
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));

  const save = useMutation({
    mutationFn: (input: LeaveTypeInput) => (existing
      ? hrApi.updateLeaveType(existing.id, existing.rev, input)
      : hrApi.createLeaveType(input)),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: hrKeys.leaveTypes() }); onDone(); },
    onError: (err) => setError(describeHrError(err).message),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const out = toInput(f, isNew);
    if ('error' in out) { setError(out.error); return; }
    setError(null);
    save.mutate(out.input);
  };

  const num = (k: 'days' | 'carryDays' | 'minNoticeDays' | 'documentAfterDays', step: string) => ({
    value: f[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value),
    type: 'number',
    min: 0,
    step,
    inputMode: (step === '1' ? 'numeric' : 'decimal') as 'numeric' | 'decimal',
    className: hrInput,
  });

  return (
    <form noValidate onSubmit={submit} aria-label={isNew ? 'Add leave type' : `Edit ${existing.name}`} className={`${hrCard} mb-4 p-4`}>
      <h2 className="mb-3 font-bold text-gray-900">{isNew ? 'Add leave type' : `Edit ${existing.name} (${existing.code})`}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {isNew && (
          <Field label="Code" hint="Short, e.g. CL. Can’t be changed later.">
            <input value={f.code} onChange={(e) => set('code', e.target.value)} maxLength={10} className={`${hrInput} uppercase`} />
          </Field>
        )}
        <Field label="Name">
          <input value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={60} className={hrInput} />
        </Field>
        <Field label="Days per year" hint="Half days allowed, e.g. 7.5. Use 0 for unpaid leave.">
          <input {...num('days', '0.5')} max={MAX_QUOTA_DAYS} />
        </Field>
        <Field label="How it’s given">
          {/* Comp-off is one fixed type (added with the standard types); a type can't switch to or from it. */}
          <select value={f.accrual} disabled={f.accrual === 'comp_off'} onChange={(e) => set('accrual', e.target.value as LeaveAccrual)} className={hrInput}>
            {(Object.keys(ACCRUAL_LABEL) as LeaveAccrual[])
              .filter((a) => a !== 'comp_off' || f.accrual === 'comp_off')
              .map((a) => <option key={a} value={a}>{ACCRUAL_LABEL[a]}</option>)}
          </select>
        </Field>
        <Field label="Carry over to next year (days)" hint="0 = unused days lapse at year end.">
          <input {...num('carryDays', '0.5')} max={MAX_QUOTA_DAYS} />
        </Field>
        <Field label="Days of notice needed" hint="0 = can apply for today.">
          <input {...num('minNoticeDays', '1')} max={MAX_NOTICE_DAYS} />
        </Field>
        <Field label="Ask for a document after (days)" hint="e.g. a doctor’s note. 0 = never.">
          <input {...num('documentAfterDays', '1')} max={MAX_DOCUMENT_DAYS} />
        </Field>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Check checked={f.paid} onChange={(v) => set('paid', v)} label="Paid leave" hint="Untick for leave without pay — it cuts a day’s salary." />
        <Check checked={f.allowHalfDay} onChange={(v) => set('allowHalfDay', v)} label="Half days allowed" hint="Staff can take half a day." />
        <Check checked={f.sandwich} onChange={(v) => set('sandwich', v)} label="Count weekends in between" hint="A Sunday or holiday between two leave days counts as leave." />
        <Check checked={f.encashable} onChange={(v) => set('encashable', v)} label="Can be paid out" hint="Unused days can be turned into money." />
        <Check checked={f.allowNegative} onChange={(v) => set('allowNegative', v)} label="Can go below zero" hint="Usually only for leave without pay." />
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}
      <div className="mt-4 flex gap-2">
        <button type="submit" className={hrBtnPrimary} disabled={save.isPending}>
          {save.isPending ? 'Saving…' : isNew ? 'Add leave type' : 'Save changes'}
        </button>
        <button type="button" className={hrBtnGhost} onClick={onDone} disabled={save.isPending}>Cancel</button>
      </div>
    </form>
  );
}

// ── Empty state: one-press standard set ──────────────────────────────────────
function SeedDefaults({ onAddOwn }: { onAddOwn: () => void }) {
  const qc = useQueryClient();
  const seed = useMutation({
    mutationFn: () => hrApi.seedDefaultLeaveTypes(),
    onSuccess: () => qc.invalidateQueries({ queryKey: hrKeys.leaveTypes() }),
  });
  return (
    <HrEmpty title="No leave types set up yet">
      <p>Staff can’t apply for leave until there is at least one. Most companies start with the standard four:</p>
      <table className="mx-auto mt-3 max-w-xl text-left text-sm">
        <tbody>
          {STANDARD_TYPES.map((t) => (
            <tr key={t.code} className="border-t border-gray-100">
              <td className="py-1.5 pr-3 font-semibold text-gray-800">{t.name} <span className="text-gray-400">({t.code})</span></td>
              <td className="py-1.5 pr-3 whitespace-nowrap">{t.days}</td>
              <td className="py-1.5 text-xs text-gray-500">{t.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-gray-500">You can change any of these afterwards.</p>
      {seed.isError && <div className="mt-3 text-left"><HrErrorState error={seed.error} /></div>}
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        <button type="button" className={hrBtnPrimary} disabled={seed.isPending} onClick={() => seed.mutate()}>
          <Sparkles className="h-4 w-4" aria-hidden="true" /> {seed.isPending ? 'Adding…' : 'Add standard leave types'}
        </button>
        <button type="button" className={hrBtnGhost} disabled={seed.isPending} onClick={onAddOwn}>Add my own instead</button>
      </div>
    </HrEmpty>
  );
}

// ── Give out leave (the grant runs are idempotent; no scheduler runs them yet) ─
function GiveOutLeave() {
  const month = currentMonthIST();
  const year = Number(month.slice(0, 4));
  const [done, setDone] = useState<string | null>(null);
  const grant = useMutation({
    mutationFn: (period: { year: number } | { month: string }) => hrApi.grantLeave(period),
    onSuccess: (res, period) => {
      const what = 'year' in period ? `${period.year} yearly leave` : `${monthLabel(period.month)} monthly leave`;
      setDone(res.inserted ? `Done — ${what} added (${res.inserted} ${res.inserted === 1 ? 'entry' : 'entries'}).` : `Nothing new — ${what} was already given.`);
    },
    onError: () => setDone(null),
  });
  return (
    <section aria-labelledby="hr-give-leave" className={`${hrCard} mt-6 p-4`}>
      <h2 id="hr-give-leave" className="font-bold text-gray-900">Give out leave</h2>
      <p className="mt-1 text-sm text-gray-600">
        Adds each type’s days to every current employee’s balance. Safe to press again — anyone who already has it is skipped,
        so press it again after adding a new employee.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={hrBtnGhost} disabled={grant.isPending} onClick={() => { setDone(null); grant.mutate({ year }); }}>
          <CalendarPlus className="h-4 w-4" aria-hidden="true" /> Give {year} yearly leave
        </button>
        <button type="button" className={hrBtnGhost} disabled={grant.isPending} onClick={() => { setDone(null); grant.mutate({ month }); }}>
          <CalendarPlus className="h-4 w-4" aria-hidden="true" /> Add {monthLabel(month)} monthly leave
        </button>
      </div>
      {grant.isPending && <HrLoading label="Giving out leave…" />}
      {done && <p role="status" className="mt-2 text-sm text-emerald-800">{done}</p>}
      {grant.isError && <div className="mt-3"><HrErrorState error={grant.error} /></div>}
    </section>
  );
}

// ── List ─────────────────────────────────────────────────────────────────────
function ActiveToggle({ type }: { type: LeaveType }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: () => hrApi.updateLeaveType(type.id, type.rev, { active: !type.active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: hrKeys.leaveTypes() }),
  });
  const label = type.active ? 'Turn off' : 'Turn on';
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button
        type="button"
        className={hrBtnGhost}
        disabled={toggle.isPending}
        aria-label={`${label} ${type.name}`}
        onClick={() => toggle.mutate()}
      >
        {toggle.isPending ? 'Saving…' : label}
      </button>
      {toggle.isError && <span role="alert" className="max-w-[14rem] text-xs text-red-700">{describeHrError(toggle.error).message}</span>}
    </span>
  );
}

export default function LeaveTypes() {
  const [editing, setEditing] = useState<'new' | string | null>(null);
  const list = useQuery({ queryKey: hrKeys.leaveTypes(), queryFn: () => hrApi.listLeaveTypes(), retry: false });
  const items = list.data?.items ?? [];
  const editingType = editing && editing !== 'new' ? items.find((t) => t.id === editing) : undefined;

  return (
    <div>
      <HrPageHeader
        title="Leave types"
        sub="The kinds of leave staff can apply for in the app. Turn a type off instead of deleting it — past leave keeps its history."
        actions={items.length > 0 && editing === null ? (
          <button type="button" className={hrBtnPrimary} onClick={() => setEditing('new')}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Add leave type
          </button>
        ) : undefined}
      />

      {editing === 'new' && <LeaveTypeForm onDone={() => setEditing(null)} />}
      {editingType && <LeaveTypeForm key={`${editingType.id}:${editingType.rev}`} existing={editingType} onDone={() => setEditing(null)} />}

      {list.isPending ? <HrLoading /> : list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : !items.length ? (
        editing === 'new' ? null : <SeedDefaults onAddOwn={() => setEditing('new')} />
      ) : (
        <div className={`${hrCard} overflow-x-auto`}>
          <table className={hrTable}>
            <thead>
              <tr>
                <th className={hrTh}>Name</th>
                <th className={hrTh}>Code</th>
                <th className={hrTh}>Days per year</th>
                <th className={hrTh}>How it’s given</th>
                <th className={hrTh}>Pay</th>
                <th className={hrTh}>Status</th>
                <th className={hrTh}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map((t) => (
                <tr key={t.id} className={t.active ? '' : 'bg-gray-50 text-gray-500'}>
                  <td className={`${hrTd} font-semibold`}>{t.name}</td>
                  <td className={hrTd}>{t.code}</td>
                  <td className={hrTd}>{t.annualQuotaHalfDays ? halfDaysLabel(t.annualQuotaHalfDays) : t.allowNegative ? 'No limit' : '0 days'}</td>
                  <td className={hrTd}>{ACCRUAL_LABEL[t.accrual] ?? t.accrual}</td>
                  <td className={hrTd}><StatusChip tone={t.paid ? 'ok' : 'warn'}>{t.paid ? 'Paid' : 'Unpaid'}</StatusChip></td>
                  <td className={hrTd}><StatusChip tone={t.active ? 'ok' : 'muted'}>{t.active ? 'On' : 'Off'}</StatusChip></td>
                  <td className={`${hrTd} whitespace-nowrap`}>
                    <span className="flex items-start gap-2">
                      <button
                        type="button"
                        className={hrBtnGhost}
                        aria-label={`Edit ${t.name}`}
                        disabled={editing !== null}
                        onClick={() => setEditing(t.id)}
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" /> Edit
                      </button>
                      <ActiveToggle type={t} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {items.some((t) => t.active) && <GiveOutLeave />}
      {items.length > 0 && <YearEndClose />}
    </div>
  );
}
