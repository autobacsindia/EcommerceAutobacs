'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Phone } from 'lucide-react';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import { longDayLabel } from '@/lib/monthGrid';
import { errorMessage, rupees } from '@/components/staff/sales/types';
import { noteCallTap } from '@/components/staff/salesActivity/salesActivity';
import FollowUpRecorder, { type FollowUpDeadline } from '@/components/staff/leads/FollowUpRecorder';
import { MoveDeadline } from '@/components/staff/leads/MetaLeadDeadline';
import { CLOSING_STATUSES } from '@/components/staff/leads/metaLeadTypes';
import { FOLLOW_UP_NOTE_MAX, FOLLOW_UP_OPTIONS, type FollowUpStatus } from '@/components/staff/leads/followUpStatus';
import { conflictOf, deleteEvent, setEventDone, useEventDetail, useLeadDetail } from './api';
import EventForm from './EventForm';
import { DANGER, FIELD, LABEL, PLAIN, PRIMARY, Problem } from './Popup';
import {
  CATEGORIES, colourOf, reminderLabel, whenOf, whoOf,
  type CalendarCategory, type CalendarItem, type CalendarMonth, type Colour, type EventDetail, type EventWrite, type HistoryLine, type LeadDetail,
} from './types';
import type { ActionMessageInput } from '@/components/ui/ActionMessage';
import { calendarMessage, type CalendarAct } from './calendarMessages';

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="grid grid-cols-[6.5rem_1fr] gap-2 text-sm"><dt className="text-gray-600">{label}</dt><dd className="min-w-0 break-words text-gray-900">{children}</dd></div>
);
const Kind = ({ item }: { item: { category: CalendarCategory; colour?: Colour | null } }) => (
  <p className="flex items-center gap-2 text-sm font-semibold text-gray-800">
    <span aria-hidden className="h-3 w-3 rounded" style={{ background: colourOf(item).main }} />{CATEGORIES[item.category].one}
  </p>
);
const When = ({ day, item }: { day: string; item: { time: string | null; endTime?: string | null } }) => <>{longDayLabel(day)}, {item.time ? whenOf(item) : 'all day'}</>;
const Loading = () => <p className="flex items-center gap-2 py-6 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>;
const Failed = ({ error, retry }: { error: unknown; retry: () => void }) => (
  <div className="space-y-3"><Problem>{errorMessage(error, 'Could not open this. Try again.')}</Problem><button type="button" className={PLAIN} onClick={retry}>Try again</button></div>
);
const ACTIONS: Record<string, string> = { created: 'Added', edited: 'Changed', moved: 'Moved', done: 'Marked done', reopened: 'Opened again' };
function History({ lines }: { lines: HistoryLine[] }) {
  if (!lines.length) return null;
  return (
    <details className="text-sm"><summary className="cursor-pointer font-medium text-gray-700">History</summary>
      <ul className="mt-2 space-y-1.5 text-gray-700">
        {lines.map((h, i) => <li key={`${h.at}-${i}`}><span className="text-gray-500">{formatDateTimeIST(h.at)}</span> · {h.label ?? ACTIONS[h.action ?? ''] ?? 'Update'}{h.who && `, ${h.who}`}{(h.notes || h.note) && <span className="block break-words text-gray-600">{h.notes || h.note}</span>}</li>)}
      </ul>
    </details>
  );
}

type Shared = { you: CalendarMonth['you']; people: CalendarMonth['people']; isAdmin: boolean; onChanged: (message: ActionMessageInput | null, leads?: boolean) => void; onDirty: (dirty: boolean) => void; onClose: () => void };

/** Whatever was clicked: an event of the calendar's own, a lead, a due or a task. */
export default function ItemPopup({ item, ...shared }: Shared & { item: CalendarItem }) {
  if (item.kind === 'event') return <EventPopup id={item.id} {...shared} />;
  if (item.kind === 'due') return <DuePopup item={item} isAdmin={shared.isAdmin} />;
  if (item.kind === 'task') return <TaskPopup item={item} isAdmin={shared.isAdmin} />;
  return <LeadPopup kind={item.kind} id={item.id} {...shared} />;
}

export function EventPopup({ id, you, people, onChanged, onDirty, onClose }: Shared & { id: string }) {
  const q = useEventDetail(id);
  const qc = useQueryClient();
  const [mode, setMode] = useState<'view' | 'edit' | 'done' | 'delete'>('view');
  const [error, setError] = useState('');
  const show = (event: EventDetail) => qc.setQueryData(staffKeys.calendarItem(`event:${id}`), event);
  const act = useMutation({
    mutationFn: ({ run }: { does: CalendarAct; run: () => Promise<EventWrite> }) => run(),
    onSuccess: (res, { does }) => {
      if (res.event?.kind === 'event') show(res.event);
      setMode('view'); setError('');
      onChanged(calendarMessage(does, res, q.data));
      if (res.outcome === 'deleted') onClose();
    },
    onError: (e) => {
      const now = conflictOf(e);
      if (now) { show(now); setMode('view'); }
      setError(errorMessage(e, 'Could not save. Check your internet and try again.'));
    },
  });
  if (q.isPending) return <Loading />;
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => q.refetch()} />;
  const e = q.data;
  const view = () => { setMode('view'); onDirty(false); };

  if (mode === 'edit') {
    return <EventForm day={e.day} you={you} people={people} existing={e} moveOnly={!e.can.edit} onDirty={() => onDirty(true)}
      onCancel={() => { view(); void q.refetch(); }}
      onSaved={(res) => { if (res.event?.kind === 'event') show(res.event); view(); onChanged(calendarMessage('changed', res, e)); }} />;
  }
  const asksOutcome = e.category === 'follow_up' || e.category === 'lead';
  return (
    <div className="space-y-4">
      <Kind item={e} />
      <dl className="space-y-2">
        <Row label="When"><When day={e.day} item={e} />{e.late && <span className="ml-2 font-semibold text-red-700">Late</span>}</Row>
        <Row label="Assigned to">{whoOf(e)}</Row>
        {e.customer && <Row label="Customer">{e.customer.name}{e.customer.phone && <> <a href={`tel:${e.customer.phone}`} className="font-medium text-blue-700 underline">{e.customer.phone}</a></>}</Row>}
        <Row label="Reminder">{reminderLabel(e.reminderMin)}</Row>
        {e.description && <Row label="Details"><span className="whitespace-pre-wrap">{e.description}</span></Row>}
        {e.detailsHidden && <Row label="Details">Only the sales team sees the customer and notes.</Row>}
        <Row label="Added by">{e.createdByName || 'Someone'}</Row>
        {e.done && <Row label="Done">{formatDateTimeIST(e.doneAt)}{e.doneByName && `, ${e.doneByName}`}{e.outcome && <span className="block">{e.outcome.label}{e.outcome.note && `: ${e.outcome.note}`}</span>}</Row>}
      </dl>
      <Problem>{error}</Problem>
      {mode === 'done' && <OutcomeForm busy={act.isPending} onCancel={view} onSave={(outcome, note) => act.mutate({ does: 'done', run: () => setEventDone(id, { rev: e.rev, done: true, outcome, note }) })} />}
      {mode === 'delete' && (
        <div className="space-y-2 rounded-lg bg-red-50 p-3">
          <p className="text-sm text-red-900">Delete “{e.title}” from the calendar{e.wholeTeam || e.people.length > 1 ? ' for everyone on it' : ''}?</p>
          <div className="flex gap-2">
            <button type="button" className={DANGER} disabled={act.isPending} onClick={() => act.mutate({ does: 'deleted', run: () => deleteEvent(id, e.rev) })}>Yes, delete</button>
            <button type="button" className={PLAIN} onClick={view}>No, keep it</button>
          </div>
        </div>
      )}
      {mode === 'view' && e.can.work && (
        <div className="flex flex-wrap gap-2">
          {e.done
            ? <button type="button" className={PLAIN} disabled={act.isPending} onClick={() => act.mutate({ does: 'reopened', run: () => setEventDone(id, { rev: e.rev, done: false }) })}>Mark not done</button>
            : <button type="button" className={PRIMARY} disabled={act.isPending} onClick={() => (asksOutcome ? setMode('done') : act.mutate({ does: 'done', run: () => setEventDone(id, { rev: e.rev, done: true }) }))}>{act.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Mark done</button>}
          <button type="button" className={PLAIN} onClick={() => setMode('edit')}>{e.can.edit ? 'Edit' : 'Change date'}</button>
          {e.can.edit && <button type="button" className={DANGER} onClick={() => setMode('delete')}>Delete</button>}
        </div>
      )}
      <History lines={e.history} />
    </div>
  );
}

function OutcomeForm({ busy, onSave, onCancel }: { busy: boolean; onSave: (outcome: FollowUpStatus, note: string) => void; onCancel: () => void }) {
  const [status, setStatus] = useState<FollowUpStatus | ''>('');
  const [note, setNote] = useState('');
  const missing = !status || (status === 'other' && !note.trim());
  return (
    <form className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3" onSubmit={(e) => { e.preventDefault(); if (status && !missing && !busy) onSave(status, note.trim()); }}>
      <p className={LABEL} id="cal-how">How did it go?</p>
      <div role="radiogroup" aria-labelledby="cal-how" className="flex flex-wrap gap-2">
        {FOLLOW_UP_OPTIONS.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={status === o.value} onClick={() => setStatus(o.value)}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium ${status === o.value ? `${o.tone} ring-2 ring-blue-500` : 'border-gray-300 bg-white text-gray-700'}`}>{o.label}</button>
        ))}
      </div>
      <div><label htmlFor="cal-note" className={LABEL}>{status === 'other' ? 'What happened? (required)' : 'Note (optional)'}</label>
        <textarea id="cal-note" rows={2} maxLength={FOLLOW_UP_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} className={FIELD} /></div>
      <div className="flex gap-2"><button type="submit" className={PRIMARY} disabled={missing || busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save follow-up</button><button type="button" className={PLAIN} onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

function LeadPopup({ kind, id, isAdmin, onChanged, onDirty }: Shared & { kind: 'lead' | 'meta'; id: string }) {
  const q = useLeadDetail(kind, id);
  const qc = useQueryClient();
  const [mode, setMode] = useState<'view' | 'record' | 'move'>('view');
  const [note, setNote] = useState('');
  if (q.isPending) return <Loading />;
  if (q.isError && !q.data) return <Failed error={q.error} retry={() => q.refetch()} />;
  const l: LeadDetail = q.data;
  const path = kind === 'meta' ? `/staff/meta-leads/${id}` : `/staff/leads/${id}`;
  const deadline: FollowUpDeadline = { closing: CLOSING_STATUSES, lateReasonNeeded: l.lateReasonNeeded, dueAt: l.day ? `${l.day}T${l.time}:00+05:30` : null };
  const saved = (res: { success: boolean; warning?: string }, moved = false) => {
    setMode('view'); onDirty(false);
    setNote(res.warning ?? ''); // not saved (the lead moved on), or saved with a caution
    onChanged(res.success ? {
      id: `lead:${id}`, title: `Follow-up ${moved ? 'moved' : 'saved'} for ${l.customer.name || 'this lead'}`, detail: 'It is kept in the lead’s history.',
    } : null, true);
  };
  const open = (m: 'record' | 'move') => { setNote(''); setMode(m); onDirty(true); };
  const href = `${isAdmin ? '/admin' : '/team'}/${kind === 'meta' ? 'meta-leads' : 'leads'}${isAdmin && kind === 'lead' ? '' : `?id=${id}`}`;
  return (
    <div className="space-y-4">
      <Kind item={l} />
      <dl className="space-y-2">
        <Row label="When">{l.day ? <When day={l.day} item={l} /> : 'No date set'}{l.late && <span className="ml-2 font-semibold text-red-700">Late</span>}</Row>
        <Row label="Assigned to">{l.holder?.name ?? 'Nobody'}</Row>
        <Row label="Customer">{l.customer.name}{l.about && ` · ${l.about}`}</Row>
        {l.customer.phone && <Row label="Phone"><a href={`tel:${l.customer.phone}`} onClick={() => noteCallTap(kind === 'meta' ? 'meta_lead' : 'lead', id, () => qc.invalidateQueries({ queryKey: staffKeys.salesActivity() }))} className="inline-flex items-center gap-1 font-medium text-blue-700 underline"><Phone className="h-3.5 w-3.5" /> {l.customer.phone}</a></Row>}
        <Row label="From">{l.from}</Row>
      </dl>
      <Problem>{note}</Problem>
      {mode === 'record' && <FollowUpRecorder path={path} deadline={deadline} onSaved={(res) => saved(res)} onClose={() => { setMode('view'); onDirty(false); }} />}
      {mode === 'move' && <MoveDeadline lead={{ id, nextFollowUp: { lateReasonNeeded: l.lateReasonNeeded } }} path={path} onSaved={(res) => saved(res, true)}
        onError={(e) => setNote(errorMessage(e, 'Could not move the follow-up.'))} onClose={() => { setMode('view'); onDirty(false); }} />}
      {mode === 'view' && (
        <div className="flex flex-wrap gap-2">
          {l.can.work && <><button type="button" className={PRIMARY} onClick={() => open('record')}>How did it go?</button><button type="button" className={PLAIN} onClick={() => open('move')}>Change date</button></>}
          <Link href={href} className={PLAIN}>Open lead</Link>
        </div>
      )}
      <History lines={l.history} />
    </div>
  );
}

function DuePopup({ item, isAdmin }: { item: CalendarItem; isAdmin: boolean }) {
  return (
    <div className="space-y-4">
      <Kind item={item} />
      <dl className="space-y-2">
        <Row label="Due">{longDayLabel(item.day)}{item.late && <span className="ml-2 font-semibold text-red-700">Late</span>}</Row>
        <Row label="Order">{item.order?.number}</Row>
        <Row label="To collect">{item.order?.amount == null ? 'Part of this order was cancelled. Open the order for the amount.' : <b>{rupees(item.order.amount)}</b>}</Row>
        <Row label="Salesperson">{whoOf(item)}</Row>
      </dl>
      <p className="text-xs text-gray-600">Money is view only here. It leaves the calendar when the order is paid.</p>
      <Link href={`${isAdmin ? '/admin/orders' : '/team/sales/orders'}/${item.id}`} className={PRIMARY}>Open order</Link>
    </div>
  );
}

function TaskPopup({ item, isAdmin }: { item: CalendarItem; isAdmin: boolean }) {
  return (
    <div className="space-y-4">
      <Kind item={item} />
      <dl className="space-y-2"><Row label="Due"><When day={item.day} item={item} />{item.late && <span className="ml-2 font-semibold text-red-700">Late</span>}</Row><Row label="Task">{item.code}</Row></dl>
      <Link href={`${isAdmin ? '/admin' : '/team'}/tasks?task=${item.id}`} className={PRIMARY}>Open task</Link>
    </div>
  );
}
