'use client';

import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { DANGER, FIELD, LABEL, PLAIN, PRIMARY, Problem } from '@/components/staff/calendar/Popup';
import { reminderLabel } from '@/components/staff/calendar/types';
import { errorMessage } from '@/components/staff/sales/types';
import { formatDueTime } from '@/components/tasks/types';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { dayLabel, longDayLabel } from '@/lib/monthGrid';
import { cancelCompanyEvent, conflictOf, useCompanyEvent, useCompanyHistory } from './api';
import CompanyEventForm from './CompanyEventForm';
import { LAYERS, repeatLabel, whenText, type Change, type CompanyEvent, type CompanyFeed, type CompanyKind, type CompanyOccurrence, type HistoryRow, type Repeat } from './types';

export const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid grid-cols-[6.5rem_1fr] gap-2 text-sm"><dt className="text-gray-600">{label}</dt><dd className="min-w-0 break-words text-gray-900">{children}</dd></div>
);
type Mode = 'view' | 'edit-one' | 'edit-all' | 'ask-edit' | 'cancel';

/** One event: read, change, cancel, history. `on` = the date that was clicked; missing when opened from a notice. */
export default function CompanyEventPopup({ id, on, you, onChanged, onDirty, onClose }: {
  id: string; on?: CompanyOccurrence; you: CompanyFeed['you'];
  onChanged: (text: string) => void; onDirty: (dirty: boolean) => void; onClose: () => void;
}) {
  const q = useCompanyEvent(id);
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>('view');
  const [error, setError] = useState('');
  const put = (event: CompanyEvent) => qc.setQueryData(staffKeys.companyEvent(id), event);
  const cancel = useMutation({
    mutationFn: ({ e, onDay, note }: { e: CompanyEvent; onDay?: string; note: string }) => cancelCompanyEvent(id, { rev: e.rev, note, ...(onDay ? { onDay } : {}) }),
    onSuccess: (res, { onDay }) => { put(res.event); onDirty(false); onChanged(onDay && !res.event.cancelled ? 'That date is cancelled.' : 'Cancelled.'); onClose(); },
    onError: (err) => {
      const now = conflictOf(err);
      if (now) { put(now); setMode('view'); }
      setError(errorMessage(err, 'Could not cancel. Check your internet and try again.'));
    },
  });

  if (q.isPending) return <p className="flex items-center gap-2 py-6 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (q.isError && !q.data) return <div className="space-y-3"><Problem>{errorMessage(q.error, 'Could not open this. Try again.')}</Problem><button type="button" className={PLAIN} onClick={() => q.refetch()}>Try again</button></div>;
  const e = q.data;
  const look = LAYERS[e.category];
  const view = () => { setMode('view'); onDirty(false); };
  const one = e.repeat && on ? on : undefined;

  if (mode === 'edit-one' || mode === 'edit-all') {
    return <CompanyEventForm day={e.day} you={you} existing={e} only={mode === 'edit-one' ? one : undefined} onDirty={() => onDirty(true)}
      onCancel={() => { view(); void q.refetch(); }} onSaved={(res) => { put(res.event); onDirty(false); onChanged('Saved.'); onClose(); }} />;
  }
  return (
    <div className="space-y-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-gray-800"><span aria-hidden className="rounded p-1 text-[#ffffff]" style={{ background: look.main }}><look.icon className="h-4 w-4" /></span>{look.one}</p>
      <h3 className="break-words text-base font-semibold text-gray-900">{e.title}</h3>
      {e.cancelled && <p role="status" className="rounded-lg bg-red-50 p-3 text-sm text-red-900">This event was cancelled{e.updatedByName && ` by ${e.updatedByName}`}.{e.cancelNote && ` Reason: ${e.cancelNote}`}</p>}
      <dl className="space-y-2">
        <Row label="When">{whenText(on ?? e)}{on?.moved && <span className="block text-xs text-gray-600">Moved from {dayLabel(on.onDay)}</span>}</Row>
        {e.repeat && <Row label="Repeats">{repeatLabel(e.repeat)}{e.repeatUntil && `, until ${dayLabel(e.repeatUntil)}`}</Row>}
        <Row label="For">{e.audience.people.length ? e.audience.people.map((p) => p.name).join(', ') : e.audience.mode === 'people' && !e.can.edit ? 'You' : e.audience.label}</Row>
        <Row label="Reminder">{reminderLabel(e.reminderMin)}</Row>
        {e.description && <Row label="Details"><span className="whitespace-pre-wrap">{e.description}</span></Row>}
        <Row label="Added by">{e.createdByName || 'Someone'}</Row>
      </dl>
      <Problem>{error}</Problem>
      {mode === 'ask-edit' && one && (
        <div className="space-y-2 rounded-lg bg-gray-50 p-3">
          <p className="text-sm text-gray-900">This repeats. What do you want to change?</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={PLAIN} onClick={() => setMode('edit-one')}>Only {dayLabel(one.day)}</button>
            <button type="button" className={PLAIN} onClick={() => setMode('edit-all')}>All dates</button>
          </div>
        </div>
      )}
      {mode === 'cancel' && <CancelBox event={e} one={one} busy={cancel.isPending} onBack={view} onYes={(onDay, note) => cancel.mutate({ e, onDay, note })} />}
      {mode === 'view' && e.can.edit && !e.cancelled && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={PRIMARY} onClick={() => { setError(''); setMode(one ? 'ask-edit' : 'edit-all'); }}>Edit</button>
          <button type="button" className={DANGER} onClick={() => { setError(''); setMode('cancel'); }}>Cancel event</button>
        </div>
      )}
      {e.can.edit && <History id={id} />}
    </div>
  );
}

function CancelBox({ event, one, busy, onYes, onBack }: { event: CompanyEvent; one?: CompanyOccurrence; busy: boolean; onYes: (onDay: string | undefined, note: string) => void; onBack: () => void }) {
  const [note, setNote] = useState('');
  return (
    <div className="space-y-3 rounded-lg bg-red-50 p-3">
      <p className="text-sm text-red-900">Cancel “{event.title}”? It leaves the calendar for everyone on it.</p>
      <div><label htmlFor="cc-why" className={LABEL}>Reason (optional, people on it can read this)</label>
        <input id="cc-why" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className={FIELD} /></div>
      <div className="flex flex-wrap gap-2">
        {one && <button type="button" className={DANGER} disabled={busy} onClick={() => onYes(one.onDay, note)}>Cancel only {dayLabel(one.day)}</button>}
        <button type="button" className={DANGER} disabled={busy} onClick={() => onYes(undefined, note)}>{event.repeat ? 'Cancel all coming dates' : 'Yes, cancel it'}</button>
        <button type="button" className={PLAIN} onClick={onBack}>No, keep it</button>
      </div>
    </div>
  );
}

const ACTIONS: Record<HistoryRow['action'], string> = {
  removed: 'Removed', approved: 'Approved', created: 'Added', edited: 'Changed', date_changed: 'Moved one date', date_cancelled: 'Cancelled one date', ended: 'Cancelled the coming dates', cancelled: 'Cancelled',
};
const FIELDS: Record<string, string> = {
  kind: 'Type', title: 'Title', description: 'Details', day: 'Day', endDay: 'Last day', startTime: 'Start', endTime: 'End', repeat: 'Repeat', repeatUntil: 'Repeat until', reminderMin: 'Reminder', audience: 'For', date: 'Date', name: 'Name', optional: 'Type', sites: 'Where', salaryDate: 'Salary date',
};
/** A stored value in words. */
export function valueText(field: string, v: unknown): string {
  if (field === 'reminderMin') return reminderLabel(typeof v === 'number' ? v : null);
  if (field === 'startTime' && !v) return 'all day';
  if (v == null || v === '') return field === 'repeat' ? 'Does not repeat' : 'nothing';
  const s = String(v);
  if (field === 'kind') return LAYERS[s as CompanyKind]?.one ?? s;
  if (field === 'repeat') return repeatLabel(s as Repeat) || s;
  if (/^\d{2}:\d{2}$/.test(s)) return formatDueTime(s);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return longDayLabel(s);
  if (field === 'date') return s.split(' ').map((w) => (/^\d{4}-/.test(w) ? dayLabel(w) : /^\d{2}:\d{2}$/.test(w) ? formatDueTime(w) : w)).join(' ');
  return s;
}
/** When, what and who, then the reason and each value before and after. */
export const ChangeText = ({ c }: { c: Pick<HistoryRow, 'at' | 'who' | 'action' | 'note' | 'changes'> }) => (
  <>
    <span className="text-gray-600">{formatDateTimeIST(c.at)}</span> · <b>{ACTIONS[c.action]}</b>, {c.who || 'Someone'}
    {c.note && <span className="block text-gray-700">Reason: {c.note}</span>}
    {c.action !== 'created' && c.changes.map((x) => <span key={x.field} className="block break-words text-gray-700">{FIELDS[x.field] ?? x.field}: {valueText(x.field, x.from)} → {x.to == null && x.field === 'date' ? 'cancelled' : valueText(x.field, x.to)}</span>)}
  </>
);
function History({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const q = useCompanyHistory(id, open);
  return (
    <details className="text-sm" onToggle={(ev) => setOpen(ev.currentTarget.open)}>
      <summary className="cursor-pointer font-medium text-gray-700">History of changes</summary>
      {open && q.isPending && <p className="mt-2 text-gray-600">Loading…</p>}
      {q.isError && <Problem>Could not load the history.</Problem>}
      <ul className="mt-2 space-y-2.5 text-gray-800">
        {q.data?.changes.map((c) => (
          <li key={c.rev}>
            <ChangeText c={c} />
          </li>
        ))}
      </ul>
    </details>
  );
}
