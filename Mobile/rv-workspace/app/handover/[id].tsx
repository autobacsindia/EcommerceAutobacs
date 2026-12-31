/**
 * One handover (RV web HandoverDetail + WorkPanel):
 *   GET   /staff/departures/:id         the record (the private reason only for HR, admins, the head)
 *   GET   /staff/departures/:id/work    what they still hold; where it goes
 *   PATCH /staff/departures/:id { rev, note, responsibilities }   when the server's can.writeNote
 *   POST  /staff/departures/:id/handover    "Start handover" — admins only (can.handover + canStart)
 *   POST  /staff/departures/:id/cancel      "They are staying" — when can.manage
 * Saves carry the `rev` on screen, so two people can't overwrite each other: a
 * 409 shows the server's message and the record is read again (your text stays
 * in the box).
 *   PATCH /staff/departures/:id { rev, lastDay, resignedOn, reason, successorId }   when can.manage
 * Removing their access is in My team on RV web.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { deskApi, errorMessage, type Departure, type DepartureInput, type HandoverMove, type WorkItem } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { dayLabel, departureProblem, itemsToMove, noteEditableOnPhone, timing } from '../../src/lib/handover';
import { richTextToPlain } from '../../src/lib/richText';
import { statusLabel } from '../../src/lib/format';
import { DepartureFields } from '../../src/handover/DepartureFields';
import { HANDOVER_KEY, HOME_KEY, handoverKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, T } from '../../src/ui';
import { Bone, DetailSkeleton, Section } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

const KIND: Record<HandoverMove['kind'], string> = { task: 'Task', lead: 'Lead', quotation: 'Quotation', lesson: 'Lesson' };
const MAX_NOTE = 20000;

function Group({ title, rows, note }: { title: string; rows: WorkItem[]; note?: string }) {
  if (!rows.length) return null;
  return (
    <View style={{ gap: 4 }}>
      <T kind="label">{title} ({rows.length})</T>
      {note ? <T kind="caption">{note}</T> : null}
      {rows.map((r) => <T key={r.id} kind="small">• {r.label}{r.status ? ` · ${statusLabel(r.status)}` : ''}</T>)}
    </View>
  );
}

function Work({ d }: { d: Departure }) {
  const qc = useQueryClient();
  const key = [...handoverKey(d.id), 'work'];
  const q = useQuery({ queryKey: key, queryFn: () => deskApi.handoverWork(d.id) });
  const [asking, setAsking] = useState(false);
  const start = useMutation({
    meta: { haptic: true },
    mutationFn: () => deskApi.startHandover(d.id),
    onSuccess: (r) => {
      qc.setQueryData(key, r);
      setAsking(false);
      showToast(r.result.failed
        ? { text: `${r.result.failed} could not be moved. See the list.`, tone: 'bad', icon: 'alert-circle-outline' }
        : { text: `${r.result.moved} moved`, tone: 'ok', icon: 'checkmark-circle-outline' });
    },
    onError: () => { setAsking(false); void qc.invalidateQueries({ queryKey: key }); },
  });
  const title = `What ${d.user.name} still has`;
  if (q.isPending) return <Section title={title}><Bone width="60%" /><Bone width="85%" /></Section>;
  if (q.error && !q.data) {
    return (
      <Section title={title}>
        <T kind="small" style={{ color: colors.bad }}>{errorMessage(q.error)}</T>
        <Button label="Try again" onPress={() => void q.refetch()} />
      </Section>
    );
  }
  const { work, goesTo, moves, canStart } = q.data;
  const canMove = d.can.handover === true;
  const toMove = itemsToMove(q.data);
  const failed = moves.filter((m) => m.state === 'failed');
  const moved = moves.filter((m) => m.state === 'moved');
  return (
    <Section title={title}>
      {!toMove && !work.orders.length ? <T kind="small">{canMove ? 'Nothing left to move.' : 'No open work.'}</T> : null}
      {!canMove && goesTo && toMove > 0 ? <T kind="small">{goesTo.name} is taking this over.</T> : null}
      <Group title="Open tasks" rows={work.tasks} />
      <Group title="Open leads" rows={work.leads} />
      <Group title="Open quotations" rows={work.quotations} />
      <Group title="Lessons they look after" rows={work.lessons} note="These go to the team head." />
      <Group title="Orders still in progress" rows={work.orders} note="These stay under their name. Please follow them up." />
      {start.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(start.error)}</T> : null}
      {toMove > 0 && canMove && canStart ? (
        !goesTo ? (
          <T kind="small" style={{ color: colors.bad }}>{d.can.manage ? 'Choose who takes over first, above.' : 'HR or an admin must choose who takes over first.'}</T>
        ) : asking ? (
          <View style={{ gap: spacing.sm }}>
            <T kind="bodyBold">
              Give {toMove} item{toMove === 1 ? '' : 's'} from {d.user.name} to {goesTo.name}? The team will see the tasks. Lessons go to the team head.
            </T>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button label="Back" onPress={() => setAsking(false)} disabled={start.isPending} style={{ flex: 1 }} />
              <Button label="Start handover" variant="primary" loading={start.isPending} onPress={() => start.mutate()} style={{ flex: 1 }} />
            </View>
          </View>
        ) : (
          <View style={{ gap: spacing.sm }}>
            <T kind="small">{toMove} item{toMove === 1 ? '' : 's'} will go to {goesTo.name}. Please do this before removing access.</T>
            <Button label="Start handover" variant="primary" onPress={() => { start.reset(); setAsking(true); }} />
          </View>
        )
      ) : null}
      {canMove && failed.length ? (
        <View style={{ gap: 2 }}>
          <T kind="label" style={{ color: colors.bad }}>Not moved yet. Fix the reason, then press Start handover again.</T>
          {failed.map((m) => <T key={m.id} kind="small" style={{ color: colors.bad }}>{KIND[m.kind]}: {m.label}: {m.error}</T>)}
        </View>
      ) : null}
      {moved.length ? (
        <View style={{ gap: 2 }}>
          <T kind="label">Moved so far ({moved.length})</T>
          {moved.slice(0, 30).map((m) => <T key={m.id} kind="caption">{KIND[m.kind]}: {m.label}, from {m.fromName} to {m.toName}, by {m.byName}</T>)}
          {moved.length > 30 ? <T kind="caption">…and {moved.length - 30} more (RV web shows all).</T> : null}
        </View>
      ) : null}
    </Section>
  );
}

function Notes({ d }: { d: Departure }) {
  const qc = useQueryClient();
  const editable = noteEditableOnPhone(d);
  const [note, setNote] = useState(d.note ?? '');
  const [duties, setDuties] = useState(d.responsibilities ?? '');
  // The server's text these boxes started from. If the record changes underneath
  // (someone else saved), the typed text is kept and the person chooses.
  const [base, setBase] = useState({ note: d.note ?? '', duties: d.responsibilities ?? '' });
  const changedElsewhere = (d.note ?? '') !== base.note || (d.responsibilities ?? '') !== base.duties;
  const useLatest = () => {
    setNote(d.note ?? '');
    setDuties(d.responsibilities ?? '');
    setBase({ note: d.note ?? '', duties: d.responsibilities ?? '' });
  };
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => deskApi.saveHandoverNote(d, { note, responsibilities: duties }),
    onSuccess: (next) => {
      qc.setQueryData(handoverKey(next.id), next);
      setNote(next.note ?? '');
      setDuties(next.responsibilities ?? '');
      setBase({ note: next.note ?? '', duties: next.responsibilities ?? '' });
      void qc.invalidateQueries({ queryKey: [...HANDOVER_KEY, 'list'] });
      void qc.invalidateQueries({ queryKey: [...HANDOVER_KEY, 'mine'] });
      showToast({ text: 'Saved', tone: 'ok', icon: 'checkmark-circle-outline' });
    },
    // Someone else saved first (409): read the record again; the typed text stays in the boxes.
    onError: () => void qc.invalidateQueries({ queryKey: handoverKey(d.id) }),
  });
  const updated = d.noteAt && d.noteByName ? <T kind="caption">Last updated by {d.noteByName} · {formatWhen(d.noteAt)}</T> : null;

  if (!editable) {
    const duty = richTextToPlain(d.responsibilities);
    const text = richTextToPlain(d.note);
    return (
      <>
        <Section title="Main responsibilities"><T>{duty || 'Nothing written yet.'}</T></Section>
        <Section title="Handover note">
          <T>{text || 'Nothing written yet.'}</T>
          {updated}
          {d.can.writeNote ? <T kind="caption">This note has formatting (lists, headings). Edit it on RV web so the formatting is kept.</T> : null}
        </Section>
      </>
    );
  }
  return (
    <Section title="Your handover">
      <T kind="small">Everyone on the {d.teamLabel} team can read this.</T>
      <Field
        label="Main responsibilities"
        placeholder="What you are responsible for: daily and weekly jobs, accounts, suppliers or customers you look after"
        value={duties} onChangeText={setDuties} multiline maxLength={MAX_NOTE}
      />
      <Field
        label="Handover note"
        placeholder="What is in progress, key suppliers or customers, what the next person must know"
        value={note} onChangeText={setNote} multiline maxLength={MAX_NOTE}
      />
      <T kind="caption">Never write passwords here.</T>
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)} Your text is still here.</T> : null}
      {changedElsewhere ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="small" style={{ color: colors.warn }}>
            This note was changed{d.noteByName ? ` by ${d.noteByName}` : ''} after you opened it. Saving now replaces their text with yours.
          </T>
          <Button label="Use the latest text instead" onPress={useLatest} disabled={save.isPending} />
        </View>
      ) : null}
      <Button label={changedElsewhere ? 'Save mine anyway' : 'Save note'} variant="primary" loading={save.isPending} onPress={() => save.mutate()} />
      {updated}
    </Section>
  );
}

function Details({ d }: { d: Departure }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState<DepartureInput>({ resignedOn: d.resignedOn ?? '', lastDay: d.lastDay, reason: d.reason ?? '', successorId: d.successor?.id ?? '' });
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => deskApi.updateDeparture(d, f),
    onSuccess: (next) => {
      qc.setQueryData(handoverKey(next.id), next);
      void qc.invalidateQueries({ queryKey: HANDOVER_KEY });
      void qc.invalidateQueries({ queryKey: HOME_KEY });
      showToast({ text: 'Saved', tone: 'ok', icon: 'checkmark-circle-outline' });
    },
    // Someone else saved first (409): say so and read the record again.
    onError: (e) => {
      showToast({ text: errorMessage(e), tone: 'bad', icon: 'alert-circle-outline' });
      void qc.invalidateQueries({ queryKey: handoverKey(d.id) });
    },
  });
  const problem = departureProblem(f, false);
  if (!open) return <Button label="Change the dates or who takes over" icon="create-outline" onPress={() => setOpen(true)} />;
  return (
    <Card style={{ gap: spacing.sm }}>
      <DepartureFields value={f} onChange={(p) => { save.reset(); setF({ ...f, ...p }); }} leaverId={d.user.id} named={d.successor} />
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Back" onPress={() => setOpen(false)} disabled={save.isPending} style={{ flex: 1 }} />
        <Button label="Save" variant="primary" disabled={!!problem} loading={save.isPending} onPress={() => save.mutate()} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

function Staying({ d }: { d: Departure }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const cancel = useMutation({
    meta: { haptic: true },
    mutationFn: () => deskApi.cancelDeparture(d.id),
    onSuccess: (next) => {
      qc.setQueryData(handoverKey(next.id), next);
      void qc.invalidateQueries({ queryKey: [...HANDOVER_KEY, 'list'] });
      void qc.invalidateQueries({ queryKey: [...HANDOVER_KEY, 'mine'] });
      setAsking(false);
    },
    onError: () => { setAsking(false); void qc.invalidateQueries({ queryKey: handoverKey(d.id) }); },
  });
  if (!d.can.manage || d.status !== 'open') return null;
  return (
    <Card style={{ gap: spacing.sm }}>
      {cancel.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(cancel.error)}</T> : null}
      {asking ? (
        <>
          <T kind="bodyBold">{d.user.name} is staying? This cancels the record (they withdrew their resignation).</T>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setAsking(false)} disabled={cancel.isPending} style={{ flex: 1 }} />
            <Button label="They are staying" variant="danger" loading={cancel.isPending} onPress={() => cancel.mutate()} style={{ flex: 1 }} />
          </View>
        </>
      ) : (
        <>
          <Button label="They are staying" onPress={() => { cancel.reset(); setAsking(true); }} />
          <T kind="caption">Their login switches off the day after the last day. Ending it sooner is on RV web.</T>
        </>
      )}
    </Card>
  );
}

export default function HandoverRecord() {
  const id = String(useLocalSearchParams<{ id: string }>().id ?? '');
  const qc = useQueryClient();
  const q = useQuery({ queryKey: handoverKey(id), queryFn: () => deskApi.departure(id) });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: handoverKey(id) }));
  if (q.isPending) return <DetailSkeleton />;
  if (q.error && !q.data) {
    return <Screen><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  }
  const d = q.data;
  const t = timing(d);
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: d.user.name }} />
      <Card style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: spacing.sm }}>
          <T kind="h2" style={{ flex: 1 }}>{d.user.name}</T>
          <Chip label={t.label} tone={t.tone} />
        </View>
        <T kind="small">
          {d.teamLabel}{d.resignedOn ? ` · Resigned ${dayLabel(d.resignedOn)}` : ''} · Last day {dayLabel(d.lastDay)} · Taking over: {d.successor?.name ?? 'not named yet'}
        </T>
        {d.createdByName ? (
          <T kind="caption">
            Recorded by {d.createdByName} · {formatWhen(d.createdAt)}{d.cancelledByName && d.cancelledAt ? ` · Cancelled by ${d.cancelledByName} · ${formatWhen(d.cancelledAt)}` : ''}
          </T>
        ) : null}
        {d.reason ? <T kind="small">Reason (private): {d.reason}</T> : null}
      </Card>
      {/* Keyed on rev: after a refusal the record is read again and the form starts from it. */}
      {d.can.manage && d.status === 'open' ? <Details key={d.rev} d={d} /> : null}
      <Staying d={d} />
      {d.status !== 'cancelled' ? <Work key={d.successor?.id ?? 'none'} d={d} /> : null}
      <Notes d={d} />
    </Screen>
  );
}
