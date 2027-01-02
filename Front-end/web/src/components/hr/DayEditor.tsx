'use client';

/**
 * HR or an Admin puts one day's clock-ins right: change a time, take one off, add
 * one. One save for the whole day. The server keeps the first entries, checks the
 * day still makes sense, works out marks again and tells the employee.
 */
import { useRef, useState, type FormEvent } from 'react';
import { Plus, RotateCcw, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError, hrErrorText } from '@/lib/hr/errors';
import { dayLabel } from '@/lib/hr/format';
import type { DayChange, DayPunch, ManualPunchType } from '@/lib/hr/types';
import { HrErrorState, HrLoading, hrBtnGhost, hrBtnPrimary, hrInput } from './HrStates';

export const PUNCH_LABEL: Record<ManualPunchType, string> = { in: 'Clock in', out: 'Clock out', break_start: 'Break start', break_end: 'Break end' };
export const PUNCH_TYPES = Object.keys(PUNCH_LABEL) as ManualPunchType[];

/** An instant → India 'YYYY-MM-DD' and 'HH:MM'. */
const ist = (at: string) => {
  const s = new Date(new Date(at).getTime() + 5.5 * 3600_000).toISOString();
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
};
const toIso = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`).toISOString();

export type Line = { key: string; punch?: DayPunch; type: ManualPunchType; time: string; removed?: boolean };

/** Only what was changed. An entry after midnight (a late clock-out) stays on its own date. */
export function dayChanges(date: string, lines: Line[]): DayChange[] {
  return lines.flatMap((l): DayChange[] => {
    if (!l.punch) return l.removed ? [] : [{ type: l.type, at: toIso(date, l.time) }];
    if (l.removed) return [{ id: l.punch.id, remove: true }];
    const was = ist(l.punch.at);
    return was.time === l.time ? [] : [{ id: l.punch.id, at: toIso(was.date, l.time) }];
  });
}

const newId = () => `day-${(globalThis.crypto?.randomUUID?.() ?? `${Date.now()}${Math.random()}`).replace(/[^A-Za-z0-9-]/g, '')}`.slice(0, 50);

export default function DayEditor({ employeeId, date, onClose, onSaved }: { employeeId: string; date: string; onClose: () => void; onSaved: () => void }) {
  const q = useQuery({ queryKey: hrKeys.day(employeeId, date), queryFn: () => hrApi.employeeDay(employeeId, date), retry: false, gcTime: 0, refetchOnWindowFocus: false });
  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3" role="group" aria-label={`Times on ${dayLabel(date)}`}>
      {q.isError ? <HrErrorState error={q.error} onRetry={() => q.refetch()} /> : q.isPending ? <HrLoading /> : (
        <Editor key={q.dataUpdatedAt} employeeId={employeeId} date={date} punches={q.data.punches} onClose={onClose} onSaved={onSaved} onReload={() => q.refetch()} />
      )}
    </div>
  );
}

function Editor({ employeeId, date, punches, onClose, onSaved, onReload }: {
  employeeId: string; date: string; punches: DayPunch[]; onClose: () => void; onSaved: () => void; onReload: () => void;
}) {
  const qc = useQueryClient();
  const [lines, setLines] = useState<Line[]>(() => punches.filter((p) => p.status === 'accepted').map((p) => ({ key: p.id, punch: p, type: p.type, time: ist(p.at).time })));
  const held = punches.filter((p) => p.status === 'pending_review').length;
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const n = useRef(0);
  // One id per set of changes: a double click or a retry saves once.
  const editId = useRef(newId());
  const change = (next: Line[]) => { editId.current = newId(); setError(null); setLines(next); };
  const patch = (key: string, p: Partial<Line>) => change(lines.map((l) => (l.key === key ? { ...l, ...p } : l)));

  const save = useMutation({
    mutationFn: (changes: DayChange[]) => hrApi.editDay(employeeId, date, { changes, reason: reason.trim(), clientEditId: editId.current }),
    onSuccess: () => {
      // Only what a clock-in changes, not the whole page: HR may put many days right in a row.
      qc.invalidateQueries({ queryKey: hrKeys.employeeMonths(employeeId) });
      qc.invalidateQueries({ queryKey: hrKeys.history(employeeId) });
      for (const k of ['today', 'teamToday', 'teamTodayPeople']) qc.invalidateQueries({ queryKey: [...hrKeys.all, k] });
      onSaved();
    },
    onError: (err) => { setError(hrErrorText(err)); setStale(describeHrError(err).kind === 'conflict'); },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (lines.some((l) => !l.removed && !/^\d{2}:\d{2}$/.test(l.time))) { setError('Give every entry a time.'); return; }
    const changes = dayChanges(date, lines);
    if (!changes.length) { setError('Nothing has changed.'); return; }
    if (reason.trim().length < 3) { setError('Say why. The employee and the history both show it.'); return; }
    setError(null);
    save.mutate(changes);
  };
  const busy = save.isPending;
  return (
    <form noValidate onSubmit={submit} className="space-y-3">
      <p className="text-sm font-semibold text-gray-900">{dayLabel(date)}</p>
      {!lines.length && <p className="text-sm text-gray-500">No clock-in on this day.</p>}
      <ul className="space-y-2">
        {lines.map((l) => (
          <li key={l.key} className="flex flex-wrap items-center gap-2 text-sm">
            {l.punch ? <span className={`w-28 ${l.removed ? 'text-gray-400 line-through' : 'text-gray-900'}`}>{PUNCH_LABEL[l.type]}</span> : (
              <select aria-label="Entry" className={`${hrInput} !w-32`} value={l.type} disabled={busy} onChange={(e) => patch(l.key, { type: e.target.value as ManualPunchType })}>
                {PUNCH_TYPES.map((t) => <option key={t} value={t}>{PUNCH_LABEL[t]}</option>)}
              </select>
            )}
            <input type="time" aria-label={`${PUNCH_LABEL[l.type]} time`} className={`${hrInput} !w-32`} value={l.time} disabled={busy || l.removed} onChange={(e) => patch(l.key, { time: e.target.value })} />
            {l.removed
              ? <button type="button" className={hrBtnGhost} disabled={busy} onClick={() => patch(l.key, { removed: false })}><RotateCcw className="h-4 w-4" aria-hidden="true" /> Keep</button>
              : <button type="button" className={hrBtnGhost} disabled={busy} aria-label={`Take off ${PUNCH_LABEL[l.type]} ${l.time}`.trim()} onClick={() => (l.punch ? patch(l.key, { removed: true }) : change(lines.filter((x) => x.key !== l.key)))}><X className="h-4 w-4" aria-hidden="true" /> Take off</button>}
            {l.punch?.place?.name && <span className="text-xs text-gray-500">{l.punch.place.name}</span>}
          </li>
        ))}
      </ul>
      <button type="button" className={hrBtnGhost} disabled={busy} onClick={() => { n.current += 1; change([...lines, { key: `new-${n.current}`, type: lines.some((l) => l.type === 'in' && !l.removed) ? 'out' : 'in', time: '' }]); }}>
        <Plus className="h-4 w-4" aria-hidden="true" /> Add an entry
      </button>
      {held > 0 && <p className="text-sm text-amber-800">{held} entry on this day is waiting for a check. Accept or refuse it in Attendance fixes.</p>}
      <label className="block text-sm"><span className="mb-1 block font-medium text-gray-700">Why</span>
        <input className={hrInput} value={reason} maxLength={400} disabled={busy} onChange={(e) => setReason(e.target.value)} placeholder="For example: phone was off, came at 9" />
      </label>
      <p className="text-xs text-gray-500">The first entries are kept in the history. Late marks and the day count are worked out again. If payroll for this month is already closed, the difference goes into the next one.</p>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Saving…' : 'Save day'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onClose}>Cancel</button>
        {stale && <button type="button" className={hrBtnGhost} disabled={busy} onClick={onReload}>Reload this day</button>}
      </div>
    </form>
  );
}
