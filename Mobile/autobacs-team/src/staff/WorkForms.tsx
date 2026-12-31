/** HR records something for one person: a clock-in, leave, a balance correction, home days. Same rules as the website. */
import { useState } from 'react';
import { View } from 'react-native';
import { useMutation, useQuery } from '@tanstack/react-query';
import { errorMessage, staffAdminApi, type LeaveType, type OnDutyRequest, type OnDutySession, type PunchType } from '../api';
import { OptionField } from '../calendar/OptionField';
import { Note } from '../calendar/ui';
import { formatDay, istDate, istInstant } from '../lib/dates';
import { useHoursOn } from '../hooks/useOfficeHours';
import { newClientId } from '../lib/device';
import { leaveChip } from '../lib/labels';
import { earlyWhen } from '../lib/earlyLeave';
import { AWAY_LABEL, awayKind, onDutyWhen } from '../lib/onDutyForm';
import { usePages } from '../lib/usePages';
import { spacing } from '../theme';
import { Button, Card, Chip, ErrorState, Field, Li, Row, SkeletonList, T } from '../ui';
import { DateField } from '../ui/DateField';
import { ShowMore } from '../ui/ShowMore';
import { useStaffChanged } from './changed';
import {
  adjustProblem, canCancel, daysToHalfDays, HALF_OPTIONS, homeBody, homeProblem, homeSavedText, PUNCH_OPTIONS, punchProblem, requestIds, staffLeaveBody, staffLeaveProblem,
  type HalfDay, type HomeForm, type StaffLeaveForm,
} from './forms';

/** One id per filled-in form, kept while this form is open. */
const useIds = () => useState(() => requestIds(newClientId))[0];

function Ends({ problem, error, busy, save, onSave, onClose }: { problem: string; error: unknown; busy: boolean; save: string; onSave: () => void; onClose: () => void }) {
  return (
    <>
      {problem ? <Note tone="bad">{problem}</Note> : error ? <Note tone="bad">{errorMessage(error)}</Note> : null}
      <Row>
        <Button label="Cancel" onPress={onClose} disabled={busy} style={{ flex: 1 }} />
        <Button label={save} variant="primary" onPress={onSave} loading={busy} style={{ flex: 1.4 }} />
      </Row>
    </>
  );
}

export function AddPunch({ id, onClose }: { id: string; onClose: () => void }) {
  const [form, setF] = useState({ date: istDate(), type: 'in' as PunchType, time: '', note: '' });
  const opens = useHoursOn(form.date)?.start ?? '';
  // Until HR picks a time: the opening time of the day chosen.
  const f = { ...form, time: form.time || opens };
  const [problem, setProblem] = useState('');
  const ids = useIds();
  const changed = useStaffChanged(id);
  const m = useMutation({
    meta: { haptic: true },
    mutationFn: () => staffAdminApi.addPunch(id, {
      clientPunchId: ids([f.date, f.type, f.time]), type: f.type, date: f.date, at: istInstant(f.date, f.time), note: f.note.trim(),
    }),
    onSuccess: () => { changed(); onClose(); },
  });
  const save = () => { const p = punchProblem(f, istDate()); setProblem(p); if (!p && !m.isPending) m.mutate(); };
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Add a clock-in or clock-out</T>
      <DateField label="Day" value={f.date} max={istDate()} onChange={(date) => setF({ ...form, date })} />
      <OptionField label="What" value={f.type} options={PUNCH_OPTIONS} onChange={(type) => setF({ ...form, type })} />
      <DateField label="Time (India)" mode="time" value={f.time} onChange={(time) => setF({ ...form, time })} />
      <Field label="Why (kept in the audit log)" value={f.note} onChangeText={(note) => setF({ ...form, note })} maxLength={500} />
      <Ends problem={problem} error={m.error} busy={m.isPending} save="Save" onSave={save} onClose={onClose} />
    </Card>
  );
}

const typeOptions = (types: LeaveType[]) => types.map((t) => ({ value: t.id, label: t.name }));

export function ApplyForThem({ id, types, onClose }: { id: string; types: LeaveType[]; onClose: (sent: boolean) => void }) {
  const [f, setF] = useState<StaffLeaveForm>({ leaveType: types[0]?.id ?? '', from: istDate(), to: istDate(), half: 'full', reason: '' });
  const [problem, setProblem] = useState('');
  const ids = useIds();
  const changed = useStaffChanged(id);
  const halves = types.find((t) => t.id === f.leaveType)?.allowHalfDay !== false;
  const m = useMutation({
    meta: { haptic: true },
    mutationFn: () => {
      const { reason, ...what } = staffLeaveBody(f, halves);
      return staffAdminApi.applyLeave(id, { clientRequestId: ids(what), ...what, reason });
    },
    onSuccess: () => { changed(); onClose(true); },
  });
  const save = () => { const p = staffLeaveProblem(f); setProblem(p); if (!p && !m.isPending) m.mutate(); };
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Apply leave for them</T>
      <OptionField label="Leave type" value={f.leaveType} options={typeOptions(types)} onChange={(leaveType) => setF({ ...f, leaveType })} />
      <DateField label="From" value={f.from} onChange={(from) => setF({ ...f, from, to: f.to < from ? from : f.to })} />
      <DateField label="To" value={f.to} min={f.from} onChange={(to) => setF({ ...f, to })} />
      {f.from === f.to && halves ? <OptionField<HalfDay> label="Part of the day" value={f.half} options={HALF_OPTIONS} onChange={(half) => setF({ ...f, half })} /> : null}
      <Field label="Reason" value={f.reason} onChangeText={(reason) => setF({ ...f, reason })} maxLength={1000} placeholder="Phoned in sick" multiline />
      <T kind="caption">The server works out the days (weekly offs and holidays are not charged). Approve it on the Approve tab.</T>
      <Ends problem={problem} error={m.error} busy={m.isPending} save="Send for approval" onSave={save} onClose={() => onClose(false)} />
    </Card>
  );
}

export function CorrectBalance({ id, types, onClose }: { id: string; types: LeaveType[]; onClose: (saved: boolean) => void }) {
  const year = Number(istDate().slice(0, 4));
  const [f, setF] = useState({ leaveType: types[0]?.id ?? '', days: '', reason: '' });
  const [problem, setProblem] = useState('');
  const ids = useIds();
  const changed = useStaffChanged(id);
  const m = useMutation({
    meta: { haptic: true },
    mutationFn: () => {
      const what = { leaveType: f.leaveType, year, deltaHalfDays: daysToHalfDays(f.days)! };
      return staffAdminApi.adjustLeave(id, { ...what, reason: f.reason.trim(), clientRequestId: ids(what) });
    },
    onSuccess: () => { changed(); onClose(true); },
  });
  const save = () => { const p = adjustProblem(f); setProblem(p); if (!p && !m.isPending) m.mutate(); };
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Correct a balance</T>
      <OptionField label={`Leave type (${year})`} value={f.leaveType} options={typeOptions(types)} onChange={(leaveType) => setF({ ...f, leaveType })} />
      <Field label="Days to add, or a minus number to take away" value={f.days} onChangeText={(days) => setF({ ...f, days })} placeholder="4 or -2" keyboardType="numbers-and-punctuation" maxLength={6} />
      <Field label="Why" value={f.reason} onChangeText={(reason) => setF({ ...f, reason })} placeholder="Opening balance from the old system" maxLength={500} />
      <Ends problem={problem} error={m.error} busy={m.isPending} save="Save correction" onSave={save} onClose={() => onClose(false)} />
    </Card>
  );
}

/** "Cancel" under one leave or home request, with the reason the person will see. */
export function CancelBox({ id, label, ask, cancel }: { id: string; label: string; ask: string; cancel: (reason: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState('');
  const [problem, setProblem] = useState('');
  const changed = useStaffChanged(id);
  const m = useMutation({ meta: { haptic: true }, mutationFn: () => cancel(why.trim()), onSuccess: () => setOpen(false), onSettled: () => changed() });
  if (!open) return <Button label={label} variant="ghost" onPress={() => setOpen(true)} />;
  const save = () => { const p = why.trim().length < 3 ? ask : ''; setProblem(p); if (!p && !m.isPending) m.mutate(); };
  return (
    <View style={{ gap: spacing.sm, paddingBottom: spacing.sm }}>
      <Field label="Why? (the employee sees this)" value={why} onChangeText={setWhy} maxLength={500} error={problem || undefined} />
      {m.error ? <Note tone="bad">{errorMessage(m.error)}</Note> : null}
      <Row>
        <Button label="Back" onPress={() => setOpen(false)} disabled={m.isPending} style={{ flex: 1 }} />
        <Button label={label} variant="danger" onPress={save} loading={m.isPending} style={{ flex: 1.4 }} />
      </Row>
    </View>
  );
}

const SESSIONS: { value: OnDutySession; label: string }[] = [
  { value: 'full', label: 'Full day' }, { value: 'first_half', label: 'First half' }, { value: 'second_half', label: 'Second half' },
];

function AddHomeDays({ id, onClose }: { id: string; onClose: (r: OnDutyRequest | null) => void }) {
  const [f, setF] = useState<HomeForm>({ from: istDate(), to: istDate(), session: 'full', reason: 'Working from home' });
  const [problem, setProblem] = useState('');
  const ids = useIds();
  const changed = useStaffChanged(id);
  const m = useMutation({
    meta: { haptic: true },
    mutationFn: () => { const body = homeBody(f); return staffAdminApi.addHomeDays(id, { clientRequestId: ids(body), ...body }); },
    onSuccess: (r) => { changed(); onClose(r); },
  });
  const save = () => { const p = homeProblem(f); setProblem(p); if (!p && !m.isPending) m.mutate(); };
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Add work from home</T>
      <DateField label="First day" value={f.from} onChange={(from) => setF({ ...f, from, to: f.to < from ? from : f.to })} />
      <DateField label="Last day" value={f.to} min={f.from} onChange={(to) => setF({ ...f, to })} />
      {f.from === f.to ? <OptionField label="Part of the day" value={f.session} options={SESSIONS} onChange={(session) => setF({ ...f, session })} /> : null}
      <Field label="What they will work on" value={f.reason} onChangeText={(reason) => setF({ ...f, reason })} maxLength={1000} />
      <T kind="caption">They clock in and out from home on these days. Late and half-day rules stay the same.</T>
      <Ends problem={problem} error={m.error} busy={m.isPending} save="Add work from home" onSave={save} onClose={() => onClose(null)} />
    </Card>
  );
}

/** One person's days worked away from the office. HR can add home days and cancel. */
export function AwaySection({ id, readOnly }: { id: string; readOnly: boolean }) {
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState<OnDutyRequest | null>(null);
  const q = usePages(['staff', id, 'away'], (c) => staffAdminApi.away(id, c));
  return (
    <>
      <T kind="h2">Work from home and on-duty</T>
      {adding ? <AddHomeDays id={id} onClose={(r) => { setAdding(false); setSaved(r); }} /> : readOnly ? null : (
        <Button label="Add work from home" icon="home-outline" onPress={() => { setSaved(null); setAdding(true); }} />
      )}
      {saved ? <Note tone="info">{homeSavedText(saved)}</Note> : null}
      {q.isPending ? <SkeletonList rows={2} /> : q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : !q.rows.length ? (
        <Card><T kind="small">None yet.</T></Card>
      ) : (
        <Card style={{ paddingVertical: 4 }}>
          {q.rows.map((r, i) => {
            const chip = leaveChip(r.status);
            const open = !readOnly && canCancel(r.status);
            return (
              <View key={r.id}>
                <Li last={i === q.rows.length - 1 || open}>
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold">{AWAY_LABEL[awayKind(r)]}</T>
                    <T kind="small">{onDutyWhen(r, formatDay)}</T>
                    <T kind="caption">{[r.place, r.reason].filter(Boolean).join(' · ')}</T>
                  </View>
                  <Chip label={chip.label} tone={chip.tone} />
                </Li>
                {open ? <CancelBox id={id} label="Cancel these days" ask="Say why it is being cancelled." cancel={(why) => staffAdminApi.cancelAway(r.id, why)} /> : null}
              </View>
            );
          })}
        </Card>
      )}
      <ShowMore q={q} />
    </>
  );
}

/** One person's leave early requests. HR can cancel one; the early mark then counts again. Hidden on a server without them. */
export function EarlyLeaveSection({ id, readOnly }: { id: string; readOnly: boolean }) {
  const q = usePages(['staff', id, 'early-leave'], (c) => staffAdminApi.earlyLeave(id, c));
  if ((q.error as { notAvailable?: boolean } | null)?.notAvailable) return null;
  return (
    <>
      <T kind="h2">Leave early</T>
      {q.isPending ? <SkeletonList rows={1} /> : q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : !q.rows.length ? (
        <Card><T kind="small">None yet.</T></Card>
      ) : (
        <Card style={{ paddingVertical: 4 }}>
          {q.rows.map((r, i) => {
            const chip = leaveChip(r.status);
            const open = !readOnly && canCancel(r.status);
            return (
              <View key={r.id}>
                <Li last={i === q.rows.length - 1 || open}>
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold">{earlyWhen(r, formatDay)}</T>
                    <T kind="caption">{r.reason}</T>
                  </View>
                  <Chip label={chip.label} tone={chip.tone} />
                </Li>
                {open ? <CancelBox id={id} label="Cancel this request" ask="Say why it is being cancelled." cancel={(why) => staffAdminApi.cancelEarlyLeave(r.id, why)} /> : null}
              </View>
            );
          })}
        </Card>
      )}
      <ShowMore q={q} />
    </>
  );
}

/** The leave types HR may use, for the two leave forms. */
export const useLeaveTypes = (enabled: boolean) => useQuery({ queryKey: ['leave-types', 'hr'], queryFn: () => staffAdminApi.leaveTypes(), enabled, retry: false, staleTime: 5 * 60_000 });
