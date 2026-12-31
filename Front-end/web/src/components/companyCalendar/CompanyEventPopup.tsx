'use client';

import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Loader2 } from 'lucide-react';
import { DANGER, FIELD, LABEL, PLAIN, PRIMARY, Problem } from '@/components/staff/calendar/Popup';
import { errorMessage } from '@/components/staff/sales/types';
import { formatDueTime, todayIST } from '@/components/tasks/types';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { dayLabel, longDayLabel } from '@/lib/monthGrid';
import { cancelCompanyEvent, conflictOf, restoreCompanyEvent, updateCompanyEvent, useCompanyEvent, useCompanyHistory } from './api';
import CompanyEventForm, { type Scope } from './CompanyEventForm';
import { Answers, ReplyBar } from './ReplyBar';
import { repeatText, ruleText } from './recurrence';
import { LAYERS, lookOfEvent, reminderText, remindersOf, whenText, type CompanyEvent, type CompanyFeed, type CompanyKind, type SharedCalendar, type CompanyOccurrence, type EventWrite, type HistoryRow, type Rule } from './types';
import { hereText } from './zone';

export const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid grid-cols-[6.5rem_1fr] gap-2 text-sm"><dt className="text-gray-600">{label}</dt><dd className="min-w-0 break-words text-gray-900">{children}</dd></div>
);
type Mode = 'view' | 'edit' | 'ask-edit' | 'cancel';
export type Undo = () => Promise<Pick<EventWrite, 'outcome'>>;

/** Typed text, with its web links working. Only http(s), so nothing typed can run as a script. */
export function WithLinks({ text }: { text: string }) {
  return <>{text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)])/).map((part, n) => (n % 2
    ? <a key={n} href={part} target="_blank" rel="noopener noreferrer" className="break-all font-medium text-[#0a6b3b] underline">{part}</a> : part))}</>;
}
const isLink = (text: string) => /https?:\/\//.test(text);

/** How a cancel is taken back, when it can be in one step. */
function undoOf(before: CompanyEvent, after: CompanyEvent, onDay?: string): Undo | undefined {
  if (after.cancelled) return () => restoreCompanyEvent(after.id, { rev: after.rev });
  const ended = (after.repeatUntil ?? '') !== (before.repeatUntil ?? '');
  if (!ended) return onDay ? () => restoreCompanyEvent(after.id, { rev: after.rev, onDay }) : undefined;
  // A later date that had been moved is gone from the series: putting the end back would show it unmoved.
  if (before.exceptions.length !== after.exceptions.length) return undefined;
  return () => updateCompanyEvent(after.id, { rev: after.rev, repeatUntil: before.repeatUntil ?? '', ...(before.rule ? { rule: before.rule } : {}) });
}

/** One event: read, change, cancel, history. `on` = the date that was clicked; missing when opened from a notice. */
export default function CompanyEventPopup({ id, on, you, calendars = [], onChanged, onDuplicate, onDirty, onClose }: {
  id: string; on?: CompanyOccurrence; you: CompanyFeed['you']; calendars?: SharedCalendar[];
  onChanged: (text: string, undo?: Undo) => void; onDuplicate: (e: CompanyEvent) => void; onDirty: (dirty: boolean) => void; onClose: () => void;
}) {
  const q = useCompanyEvent(id);
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>('view');
  const [scope, setScope] = useState<Scope>('all');
  const [error, setError] = useState('');
  const put = (event: CompanyEvent) => qc.setQueryData(staffKeys.companyEvent(id), event);
  const cancel = useMutation({
    mutationFn: ({ e, onDay, following, note }: { e: CompanyEvent; onDay?: string; following?: boolean; note: string }) => cancelCompanyEvent(id, { rev: e.rev, note, ...(onDay ? { onDay } : {}), ...(following ? { following } : {}) }),
    onSuccess: (res, { e, onDay, following }) => {
      put(res.event);
      onDirty(false);
      const done = res.event.category === 'personal' ? 'deleted' : 'cancelled';
      onChanged(onDay && !following && !res.event.cancelled ? `That date is ${done}.` : `${done[0].toUpperCase()}${done.slice(1)}.`, res.outcome === 'saved' ? undoOf(e, res.event, following ? undefined : onDay) : undefined);
      onClose();
    },
    onError: (err) => {
      const now = conflictOf(err);
      if (now) { put(now); setMode('view'); }
      setError(errorMessage(err, 'Could not cancel. Check your internet and try again.'));
    },
  });

  if (q.isPending) return <p className="flex items-center gap-2 py-6 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
  if (q.isError && !q.data) return <div className="space-y-3"><Problem>{errorMessage(q.error, 'Could not open this. Try again.')}</Problem><button type="button" className={PLAIN} onClick={() => q.refetch()}>Try again</button></div>;
  const e = q.data;
  const cal = calendars.find((c) => c.id === e.calendar);
  const look = lookOfEvent({ category: e.category, colour: e.colour || cal?.colour });
  const personal = e.category === 'personal';
  const own = on && e.exceptions.find((x) => x.day === on.onDay);
  const location = on?.location ?? e.location;
  const description = own?.description ?? e.description;
  const here = hereText((on ?? e).day, (on ?? e).time);
  const view = () => { setMode('view'); onDirty(false); };
  const one = e.repeat && on ? on : undefined;
  const edit = (s: Scope) => { setScope(s); setMode('edit'); };

  if (mode === 'edit') {
    return <CompanyEventForm day={e.day} you={you} calendars={calendars} existing={e} on={one} scope={one ? scope : 'all'} onDirty={() => onDirty(true)}
      onCancel={() => { view(); void q.refetch(); }} onSaved={(res) => { put(res.event); onDirty(false); onChanged('Saved.'); onClose(); }} />;
  }
  return (
    <div className="space-y-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-gray-800"><span aria-hidden className="rounded p-1 text-[#ffffff]" style={{ background: look.main }}><look.icon className="h-4 w-4" /></span>{look.one}</p>
      <h3 className="break-words text-base font-semibold text-gray-900">{on?.title ?? e.title}</h3>
      {e.cancelled && <p role="status" className="rounded-lg bg-red-50 p-3 text-sm text-red-900">This event was cancelled{e.updatedByName && ` by ${e.updatedByName}`}.{e.cancelNote && ` Reason: ${e.cancelNote}`}</p>}
      <dl className="space-y-2">
        <Row label="When">{whenText(on ?? e)}{here && <span className="block text-xs text-gray-600">{here}</span>}{on?.moved && <span className="block text-xs text-gray-600">Moved from {dayLabel(on.onDay)}</span>}</Row>
        {e.repeat && <Row label="Repeats">{repeatText(e)}</Row>}
        {cal && <Row label="Calendar">{cal.name}</Row>}
        {location && <Row label="Where"><WithLinks text={location} />{!isLink(location) && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`} target="_blank" rel="noopener noreferrer" className="ml-2 inline-flex items-center gap-1 text-xs font-medium text-[#0a6b3b] underline">Map <ExternalLink aria-hidden className="h-3 w-3" /></a>}</Row>}
        <Row label="For">{personal ? 'Only you' : e.audience.people.length ? e.audience.people.map((p) => p.name).join(', ') : e.audience.mode === 'people' && !e.can.edit ? 'You' : e.audience.label}</Row>
        <Row label="Reminder">{remindersOf(e).map(reminderText).join(', ') || 'No reminder'}</Row>
        {e.free && <Row label="Shows as">Free</Row>}
        {description && <Row label="Details"><span className="whitespace-pre-wrap"><WithLinks text={description} /></span></Row>}
        {!personal && <Row label="Added by">{e.createdByName || 'Someone'}</Row>}
      </dl>
      {!personal && <Answers e={e} on={one} />}
      {mode === 'view' && e.asked && !e.cancelled && (on ?? e).endDay >= todayIST() && <ReplyBar e={e} on={one} me={you.id} onSaved={(event) => { put(event); onChanged(''); }} />}
      <Problem>{error}</Problem>
      {mode === 'ask-edit' && one && (
        <div className="space-y-2 rounded-lg bg-gray-50 p-3">
          <p className="text-sm text-gray-900">This repeats. What do you want to change?</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={PLAIN} onClick={() => edit('one')}>Only {dayLabel(one.day)}</button>
            <button type="button" className={PLAIN} onClick={() => edit('following')}>This and later dates</button>
            <button type="button" className={PLAIN} onClick={() => edit('all')}>All dates</button>
          </div>
        </div>
      )}
      {mode === 'cancel' && <CancelBox event={e} one={one} busy={cancel.isPending} onBack={view} onYes={(to, note) => cancel.mutate({ e, ...to, note })} />}
      {mode === 'view' && e.can.edit && !e.cancelled && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={PRIMARY} onClick={() => { setError(''); if (one) setMode('ask-edit'); else edit('all'); }}>Edit</button>
          <button type="button" className={PLAIN} onClick={() => onDuplicate(e)}>Duplicate</button>
          <button type="button" className={DANGER} onClick={() => { setError(''); setMode('cancel'); }}>{personal ? 'Delete' : 'Cancel event'}</button>
        </div>
      )}
      {e.can.edit && !personal && <History id={id} />}
    </div>
  );
}

function CancelBox({ event, one, busy, onYes, onBack }: { event: CompanyEvent; one?: CompanyOccurrence; busy: boolean; onYes: (to: { onDay?: string; following?: boolean }, note: string) => void; onBack: () => void }) {
  const [note, setNote] = useState('');
  const personal = event.category === 'personal';
  const verb = personal ? 'Delete' : 'Cancel';
  return (
    <div className="space-y-3 rounded-lg bg-red-50 p-3">
      <p className="text-sm text-red-900">{verb} “{one?.title ?? event.title}”?{!personal && ' It leaves the calendar for everyone on it.'}</p>
      {!personal && <div><label htmlFor="cc-why" className={LABEL}>Reason (optional, people on it can read this)</label>
        <input id="cc-why" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className={FIELD} /></div>}
      <div className="flex flex-wrap gap-2">
        {one && <button type="button" className={DANGER} disabled={busy} onClick={() => onYes({ onDay: one.onDay }, note)}>{verb} only {dayLabel(one.day)}</button>}
        {one && <button type="button" className={DANGER} disabled={busy} onClick={() => onYes({ onDay: one.onDay, following: true }, note)}>{verb} this and later dates</button>}
        <button type="button" className={DANGER} disabled={busy} onClick={() => onYes({}, note)}>{event.repeat ? `${verb} all coming dates` : `Yes, ${verb.toLowerCase()} it`}</button>
        <button type="button" className={PLAIN} onClick={onBack}>No, keep it</button>
      </div>
    </div>
  );
}

const ACTIONS: Record<HistoryRow['action'], string> = {
  removed: 'Removed', approved: 'Approved', created: 'Added', edited: 'Changed', date_changed: 'Moved one date', date_cancelled: 'Cancelled one date', ended: 'Ended the coming dates', cancelled: 'Cancelled', restored: 'Put back', date_restored: 'Put back one date',
};
const FIELDS: Record<string, string> = {
  location: 'Place', colour: 'Colour', free: 'People are free', rule: 'Repeat pattern', reminders: 'Reminders', kind: 'Type', title: 'Title', description: 'Details', day: 'Day', endDay: 'Last day', startTime: 'Start', endTime: 'End', repeat: 'Repeat', repeatUntil: 'Repeat until', reminderMin: 'Reminder', audience: 'For', date: 'Date', name: 'Name', optional: 'Type', sites: 'Where', salaryDate: 'Salary date',
};
const REPEAT_WORDS: Record<string, string> = { workdays: 'Every working day (Mon to Sat)', weekly: 'Every week', fortnightly: 'Every two weeks', monthly: 'Every month', custom: 'Own pattern' };
/** The history keeps a rule as [freq, every, weekdays, by, count] and not its start day, so a month's day is said loosely. */
function storedRule(raw: string): string {
  try {
    const [freq, every, weekdays, by, count] = JSON.parse(raw) as [Rule['freq'], number, number[], Rule['by'], number | null];
    const r: Rule = { freq, every, weekdays, by, count };
    const words = freq === 'month' || freq === 'year' ? `${ruleText({ ...r, by: 'date' }, '2026-01-01').split(' on ')[0]}${by === 'nth' ? ', same weekday' : by === 'last' ? ', last such weekday' : ''}` : ruleText(r, '2026-01-01');
    return `${words}${count ? `, ${count} times` : ''}`;
  } catch { return raw; }
}
/** A stored value in words. */
export function valueText(field: string, v: unknown): string {
  if (field === 'reminderMin') return reminderText(typeof v === 'number' ? v : null);
  if (field === 'reminders' && v) return String(v).split(',').map((m) => reminderText(Number(m))).join(', ');
  if (field === 'free') return v ? 'yes' : 'no';
  if (field === 'rule' && v) return storedRule(String(v));
  if (field === 'startTime' && !v) return 'all day';
  if (v == null || v === '') return field === 'repeat' ? 'Does not repeat' : 'nothing';
  const s = String(v);
  if (field === 'kind') return LAYERS[s as CompanyKind]?.one ?? s;
  if (field === 'repeat') return REPEAT_WORDS[s] ?? s;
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
