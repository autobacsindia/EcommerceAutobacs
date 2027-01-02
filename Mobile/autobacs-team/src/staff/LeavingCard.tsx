/**
 * Someone leaving, on their page: record it, tick what is handed back, move the last day, "they
 * are staying", and mark as left. No money is entered here: the last month is paid by payroll.
 */
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { controlApi, errorMessage, exitsApi, type Employee } from '../api';
import type { ExitCase, ExitInput, ExitType } from '../api/exits';
import { OptionField } from '../calendar/OptionField';
import { Note, Pick, Picks } from '../calendar/ui';
import { istDate } from '../lib/dates';
import { spacing } from '../theme';
import { Button, Card, Chip, ErrorState, Field, SkeletonList, T } from '../ui';
import { DateField } from '../ui/DateField';
import { useStaffChanged } from './changed';
import { Confirm } from './Confirm';
import { canComplete, EXIT_TYPE_LABEL, exitInput, exitTypeLabel, moveProblem, notReturned, type ExitForm } from './exits';
import { dateWithYear } from './profile';
import { useSend } from './useSend';

export function LeavingCard({ employee }: { employee: Employee }) {
  const id = employee.id;
  const key = ['staff', id, 'exit'];
  const q = useQuery({ queryKey: key, queryFn: () => exitsApi.forEmployee(id) });
  const qc = useQueryClient();
  const changed = useStaffChanged(id);
  /** The answer carries the new version, so the next step is not refused as out of date. */
  const done = (exit?: ExitCase) => { if (exit) qc.setQueryData(key, exit); changed(); };

  if (q.isPending) return <Card style={{ gap: spacing.sm }}><T kind="label">Leaving</T><SkeletonList rows={1} /></Card>;
  if (q.data === undefined) return <Card style={{ gap: spacing.sm }}><T kind="label">Leaving</T><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Card>;
  if (q.data?.open) return <OpenExit exit={q.data} onDone={done} />;
  if (employee.status === 'exited') {
    return (
      <Card style={{ gap: spacing.sm }}>
        <T kind="label">Leaving</T>
        <T>{`${employee.exitDate ? `Left on ${dateWithYear(employee.exitDate)}.` : 'Left.'}${q.data ? ` ${exitTypeLabel(q.data.type)}.` : ''} This profile is read-only now.`}</T>
        <CameBack id={id} onDone={changed} />
      </Card>
    );
  }
  return employee.status === 'active' || employee.status === 'onboarding' ? <Record id={id} onDone={done} /> : null;
}

/** The same record goes on: the days away are neither absent nor paid. */
function CameBack({ id, onDone }: { id: string; onDone: (saved?: Employee) => void }) {
  const [show, setShow] = useState(false);
  const [day, setDay] = useState(istDate);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const save = useSend(() => controlApi.rejoin(id, day, reason.trim()), { success: onDone });
  const submit = () => { const p = reason.trim().length < 3 ? 'Say why (at least a few words).' : ''; setProblem(p); if (!p) save.send(); };
  if (!show) return <Button label="They came back to work" onPress={() => setShow(true)} />;
  return (
    <>
      <DateField label="First day back" value={day} max={istDate()} show={dateWithYear} onChange={setDay} />
      <Field label="Why" value={reason} onChangeText={setReason} maxLength={400} placeholder="For example: joined again" />
      <T kind="caption">The days away are not counted as absent and are not paid. Their login stays off: give access back under HR tools, Logins.</T>
      {problem ? <Note tone="bad">{problem}</Note> : save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label="Open the record again" variant="primary" loading={save.busy} onPress={submit} />
      <Button label="Cancel" disabled={save.busy} onPress={() => setShow(false)} />
    </>
  );
}

type Done = (exit?: ExitCase) => void;

function Record({ id, onDone }: { id: string; onDone: Done }) {
  const [show, setShow] = useState(false);
  const [f, setF] = useState<ExitForm>(() => ({ type: 'resignation', resignedOn: istDate(), lastDay: '', reason: '', assets: '' }));
  const [problem, setProblem] = useState('');
  const save = useSend((input: ExitInput) => exitsApi.record(id, input), { success: (x) => onDone(x), error: () => onDone() });
  const set = (patch: Partial<ExitForm>) => setF((was) => ({ ...was, ...patch }));
  const submit = () => {
    const out = exitInput(f);
    setProblem('problem' in out ? out.problem : '');
    if ('input' in out) save.send(out.input);
  };
  if (!show) {
    return (
      <Card style={{ gap: spacing.sm }}>
        <T kind="label">Leaving</T>
        <T kind="small">When someone resigns, record it here with their last working day.</T>
        <Button label="Record a resignation" onPress={() => setShow(true)} />
      </Card>
    );
  }
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Leaving</T>
      <OptionField<ExitType> label="Why are they leaving?" value={f.type} options={(Object.keys(EXIT_TYPE_LABEL) as ExitType[]).map((value) => ({ value, label: EXIT_TYPE_LABEL[value] }))} onChange={(type) => set({ type })} />
      <DateField label="Told us on" value={f.resignedOn} show={dateWithYear} onChange={(resignedOn) => set({ resignedOn })} />
      <DateField label="Last working day" value={f.lastDay} min={f.resignedOn} show={dateWithYear} onChange={(lastDay) => set({ lastDay })} />
      <Field label="Note (optional)" value={f.reason} onChangeText={(reason) => set({ reason })} maxLength={1000} placeholder="For example: moving to another city" />
      <Field label="Things to hand back (optional, comma between)" value={f.assets} onChangeText={(assets) => set({ assets })} placeholder="Laptop, ID card, shop keys" />
      <T kind="caption">They show as “On notice” until the last day. Their last month’s pay counts only the days up to the last day. You can still change the day, or say they are staying.</T>
      {problem ? <Note tone="bad">{problem}</Note> : save.error ? <Note tone="bad">{errorMessage(save.error)}</Note> : null}
      <Button label="Save" variant="primary" loading={save.busy} onPress={submit} />
      <Button label="Cancel" disabled={save.busy} onPress={() => setShow(false)} />
    </Card>
  );
}

type Mode = 'none' | 'move' | 'stay' | 'left';

function OpenExit({ exit, onDone }: { exit: ExitCase; onDone: Done }) {
  const [mode, setMode] = useState<Mode>('none');
  const [lastDay, setLastDay] = useState(exit.lastDay);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  // One sender for every step, so no two of them can be on their way together.
  const act = useSend((step: () => Promise<ExitCase>) => step(), {
    success: (x) => { setMode('none'); setReason(''); onDone(x); },
    error: () => onDone(),
  });
  const go = (to: Mode) => { act.reset(); setProblem(''); setReason(''); setLastDay(exit.lastDay); setMode(to); };
  const send = (bad: string, step: () => Promise<ExitCase>) => { setProblem(bad); if (!bad) act.send(step); };
  const missing = notReturned(exit.assets);
  const bad = problem || (act.error ? errorMessage(act.error) : '');

  return (
    <>
      <Card style={{ gap: spacing.md }}>
        <T kind="label">Leaving</T>
        <Picks><Chip label="On notice" tone="warn" /></Picks>
        <T kind="small">{`${exitTypeLabel(exit.type)} on ${dateWithYear(exit.resignedOn)}`}</T>
        <T kind="bodyBold">{`Last working day: ${dateWithYear(exit.lastDay)}`}</T>
        <T kind="small">{`${exit.noticeDays} days’ notice`}</T>
        {exit.reason ? <T kind="small">{exit.reason}</T> : null}
        {exit.assets.length ? (
          <>
            <T kind="small">Handed back (tick what you have received)</T>
            <Picks>
              {exit.assets.map((a, i) => (
                <Pick key={`${a.label}-${i}`} box label={a.label} on={a.returned} disabled={act.busy || mode === 'left'}
                  onPress={() => act.send(() => exitsApi.change(exit.id, exit.rev, { assets: exit.assets.map((x, j) => (j === i ? { ...x, returned: !x.returned } : x)) }))} />
              ))}
            </Picks>
          </>
        ) : null}
        {mode === 'move' ? (
          <>
            <DateField label="New last working day" value={lastDay} min={exit.resignedOn} show={dateWithYear} onChange={setLastDay} />
            <Field label="Why the change?" value={reason} onChangeText={setReason} maxLength={1000} />
            {bad ? <Note tone="bad">{bad}</Note> : null}
            <Button label="Save new day" variant="primary" loading={act.busy} onPress={() => send(moveProblem(exit, lastDay, reason), () => exitsApi.change(exit.id, exit.rev, { lastDay, reason: reason.trim() }))} />
            <Button label="Cancel" disabled={act.busy} onPress={() => go('none')} />
          </>
        ) : mode === 'stay' ? (
          <>
            <T>They go back to active and the last working day is removed. The record is kept as withdrawn. If they leave later, record it again.</T>
            <Field label="They are staying. Why? (kept in the history)" value={reason} onChangeText={setReason} maxLength={1000} />
            {bad ? <Note tone="bad">{bad}</Note> : null}
            <Button label="Yes, they are staying" variant="primary" loading={act.busy} onPress={() => send(reason.trim().length < 3 ? 'Say why (at least a few words).' : '', () => exitsApi.withdraw(exit.id, exit.rev, reason.trim()))} />
            <Button label="Cancel" disabled={act.busy} onPress={() => go('none')} />
          </>
        ) : mode === 'left' ? null : (
          <>
            {bad ? <Note tone="bad">{bad}</Note> : null}
            {canComplete(exit, istDate()) ? <Button label="Mark as left" variant="danger" disabled={act.busy} onPress={() => go('left')} /> : <T kind="caption">{`You can mark them as left from ${dateWithYear(exit.lastDay)}.`}</T>}
            <Button label="Change last day" disabled={act.busy} onPress={() => go('move')} />
            <Button label="They are staying" disabled={act.busy} onPress={() => go('stay')} />
          </>
        )}
      </Card>
      {/* Below the card, where HR pressed: in its place the warning could open above the screen. */}
      {mode === 'left' ? (
        <Confirm title="Mark them as left?" yes="Yes, mark as left" danger busy={act.busy} error={act.error} onYes={() => act.send(() => exitsApi.complete(exit.id, exit.rev))} onNo={() => go('none')}>
          <T>Their profile becomes read-only and their phone can no longer clock in. This cannot be undone.</T>
          <T kind="small">Their last month is paid by that month’s payroll, up to the last day. Their staff login is not switched off here.</T>
          {missing.length ? <Note>{`Not handed back yet: ${missing.join(', ')}.`}</Note> : null}
        </Confirm>
      ) : null}
    </>
  );
}
