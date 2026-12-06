/**
 * One past member (RV web: /team/past-members/:id) — the work they did, their
 * handover note, and the team's own notes about them.
 *   GET /staff/past-members/:id            profile (sales numbers only where the server sends them)
 *   GET …/:id/tasks, …/:id/orders          keyset pages, read on demand
 *   GET …/:id/notes                        team notes + canWrite
 *   POST …/:id/notes { body }, PATCH …/notes/:noteId { body, rev }, DELETE …/notes/:noteId
 * Note buttons follow the server's `canWrite` / `can.edit` / `can.delete`; an
 * edit sends the note's `rev`, and after any change (or refusal) the notes are
 * read again. Amounts are the server's own numbers.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, peopleApi, type PastMemberNote, type PastMemberProfile } from '../../src/api';
import { formatWhen } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { isRichText, richTextToPlain } from '../../src/lib/richText';
import { dayWithYear, pastOrderStatusLabel, pastTrainingLabel, timeOnTeam } from '../../src/lib/people';
import { pastMemberKey } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Empty, PagedList, Section } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';

const MOVE_KIND = { task: 'Task', lead: 'Lead', quotation: 'Quotation', lesson: 'Lesson' } as const;
const NOTE_MAX = 5000;

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
      <T kind="small">{label}</T>
      <T kind="bodyBold" style={{ flexShrink: 1, textAlign: 'right' }}>{value}</T>
    </View>
  );
}

function NoteCard({ id, n }: { id: string; n: PastMemberNote }) {
  const qc = useQueryClient();
  const reload = () => void qc.invalidateQueries({ queryKey: [...pastMemberKey(id), 'notes'] });
  const [text, setText] = useState<string | null>(null);
  const edit = useMutation({ mutationFn: (body: string) => peopleApi.editPastNote(id, n.id, body, n.rev), onSuccess: () => setText(null), onSettled: reload });
  const remove = useMutation({ mutationFn: () => peopleApi.deletePastNote(id, n.id), onSettled: reload });
  const error = edit.error ?? remove.error;
  return (
    <View style={{ gap: spacing.xs, borderBottomWidth: 1, borderBottomColor: colors.line, paddingBottom: spacing.sm }}>
      <T kind="caption">{n.authorName} · {formatWhen(n.createdAt)}{n.editedAt ? ' · edited' : ''}</T>
      {text === null ? <T>{richTextToPlain(n.body)}</T> : (
        <>
          <Field label="Note" value={text} onChangeText={setText} multiline maxLength={NOTE_MAX} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" onPress={() => setText(null)} disabled={edit.isPending} style={{ flex: 1 }} />
            <Button label="Save" variant="primary" onPress={() => edit.mutate(text.trim())} loading={edit.isPending} disabled={!text.trim()} style={{ flex: 1 }} />
          </View>
        </>
      )}
      {text === null && n.can.edit && isRichText(n.body) ? <T kind="caption">This note has formatting: edit it on RV web so it is kept.</T> : null}
      {text === null && n.can.edit && !isRichText(n.body) ? <Button label="Edit" onPress={() => { edit.reset(); setText(n.body); }} disabled={remove.isPending} /> : null}
      {text === null && n.can.delete ? (
        <ConfirmButton label="Delete note" variant="outline" question="Delete this note? This can't be undone." confirmLabel="Yes, delete"
          onConfirm={() => remove.mutate()} loading={remove.isPending} />
      ) : null}
      {error ? <T style={{ color: colors.bad }}>{errorMessage(error)}</T> : null}
    </View>
  );
}

function Notes({ id }: { id: string }) {
  const qc = useQueryClient();
  const key = [...pastMemberKey(id), 'notes'];
  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => peopleApi.pastNotes(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
  });
  const [text, setText] = useState('');
  const add = useMutation({
    mutationFn: (body: string) => peopleApi.addPastNote(id, body),
    onSuccess: () => setText(''),
    onSettled: () => void qc.invalidateQueries({ queryKey: key }),
  });
  const canWrite = query.data?.pages[0]?.canWrite === true;
  return (
    <Section title="Team notes">
      {canWrite ? (
        <>
          <Field label="Add a note for the team" value={text} onChangeText={(v) => { add.reset(); setText(v); }} multiline maxLength={NOTE_MAX}
            placeholder="Something the team should know about their customers or work" />
          {add.error ? <T style={{ color: colors.bad }}>{errorMessage(add.error)}</T> : null}
          <Button label="Add note" variant="primary" onPress={() => add.mutate(text.trim())} loading={add.isPending} disabled={!text.trim()} />
        </>
      ) : null}
      <PagedList query={query} what="Team notes" rowsOf={(p) => p.notes}
        empty={<T kind="small">No notes yet.</T>}
        render={(rows) => rows.map((n) => <NoteCard key={`${n.id}:${n.rev}`} id={id} n={n} />)} />
    </Section>
  );
}

function Tasks({ id }: { id: string }) {
  const query = useInfiniteQuery({
    queryKey: [...pastMemberKey(id), 'tasks'],
    queryFn: ({ pageParam }) => peopleApi.pastTasks(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
  });
  return (
    <PagedList query={query} what="Their tasks" rowsOf={(p) => p.tasks} empty={<T kind="small">No finished tasks.</T>}
      render={(rows) => rows.map((t) => <T key={t.id} kind="small">T-{t.number} {t.title}{t.completedAt ? ` · ${formatWhen(t.completedAt)}` : ''}</T>)} />
  );
}

function Orders({ id }: { id: string }) {
  const query = useInfiniteQuery({
    queryKey: [...pastMemberKey(id), 'orders'],
    queryFn: ({ pageParam }) => peopleApi.pastOrders(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
  });
  return (
    <PagedList query={query} what="Their orders" rowsOf={(p) => p.orders} empty={<T kind="small">No orders.</T>}
      render={(rows) => rows.map((o) => (
        <T key={o.id} kind="small">{o.number} · {rupees(o.totalAmount)} · {pastOrderStatusLabel(o.status)} · {formatWhen(o.createdAt)}</T>
      ))} />
  );
}

function Body({ m }: { m: PastMemberProfile }) {
  const [show, setShow] = useState<{ tasks: boolean; orders: boolean }>({ tasks: false, orders: false });
  const s = m.sales;
  return (
    <>
      <Card style={{ gap: spacing.xs }}>
        <T kind="h2">{m.name || 'Name not saved'}</T>
        <T kind="small">{m.teamLabel} · {m.roleLabel}</T>
        <Fact label="Joined" value={m.joinedOn ? dayWithYear(m.joinedOn) : 'Not known'} />
        <Fact label="Last day" value={m.lastDay ? dayWithYear(m.lastDay) : 'Not known'} />
        <Fact label="On the team" value={timeOnTeam(m.daysOnTeam)} />
        {m.takenOverBy ? <Fact label="Work taken over by" value={m.takenOverBy} /> : null}
        <Fact label="Tasks finished" value={String(m.tasksDone)} />
      </Card>
      {s ? (
        <Section title="Sales">
          <Fact label="Paid orders" value={`${s.orders.paid} · ${rupees(s.orders.paidValue)}`} />
          <Fact label="Not paid / returned / cancelled" value={`${s.orders.notPaid} / ${s.orders.returned} / ${s.orders.cancelled}`} />
          <Fact label="Quotations sent / accepted" value={`${s.quotations.sent} / ${s.quotations.accepted}`} />
          <Fact label="Leads total / won / lost" value={`${s.leads.total} / ${s.leads.won} / ${s.leads.lost}`} />
        </Section>
      ) : null}
      <Section title="Handover">
        {m.handover ? (
          <>
            <T>{richTextToPlain(m.handover.note) || 'No handover note was written.'}</T>
            {m.handover.noteByName ? <T kind="caption">{m.handover.noteByName}{m.handover.noteAt ? ` · ${formatWhen(m.handover.noteAt)}` : ''}</T> : null}
            {m.handover.moved.map((x, i) => <T key={`${x.label}-${i}`} kind="small">{MOVE_KIND[x.kind] ?? x.kind}: {x.label} → {x.toName}</T>)}
          </>
        ) : <T kind="small">No handover was recorded.</T>}
      </Section>
      {m.training.length ? (
        <Section title="Training">
          {m.training.map((t) => <T key={t.id} kind="small">{t.title} · {pastTrainingLabel(t.status)}{t.signedOffByName ? ` by ${t.signedOffByName}` : ''}</T>)}
        </Section>
      ) : null}
      {m.lessons.length ? (
        <Section title="Lessons they wrote">
          {m.lessons.map((l) => <T key={l.id} kind="small">{l.title}</T>)}
        </Section>
      ) : null}
      <Section title="Tasks they finished">
        {show.tasks ? <Tasks id={m.id} /> : <Button label="Show tasks" onPress={() => setShow({ ...show, tasks: true })} />}
      </Section>
      {s ? (
        <Section title="Their orders">
          {show.orders ? <Orders id={m.id} /> : <Button label="Show orders" onPress={() => setShow({ ...show, orders: true })} />}
        </Section>
      ) : null}
      <Notes id={m.id} />
    </>
  );
}

export default function PastMemberScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: pastMemberKey(id), queryFn: () => peopleApi.pastMember(id) });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: pastMemberKey(id) }));
  return (
    <Screen {...pull}>
      {q.isPending ? <DetailSkeleton /> : q.error || !q.data ? (
        q.error ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <Empty title="Not found" />
      ) : <Body m={q.data} />}
    </Screen>
  );
}
