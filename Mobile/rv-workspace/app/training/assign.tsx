/**
 * Assign a training (RV web: /team/training/paths → a training → "Assign to
 * someone") — team heads and the admin (the server's training meta lists the
 * teams they manage; it refuses everyone else).
 *   GET  /staff/training/paths?cursor                  the trainings, keyset pages
 *   GET  /staff/lessons/meta                           the people to choose from (as RV web does)
 *   POST /staff/training/paths/:id/assign { userId, buddyId }
 * Person = someone on the training's team; buddy = anyone else. A training
 * with no lesson or no question cannot be assigned yet. Asked first, since the
 * person is told. Writing or changing a training: app/training/paths.
 */
import { useState } from 'react';
import { router } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, learnApi, type PathSummary } from '../../src/api';
import { buddiesFor, learnersFor, pathReady } from '../../src/lib/learn';
import { Choice } from '../../src/returns/ReturnForms';
import { LESSONS_KEY, TRAINING_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { Empty, PagedList } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { FeatureScreen } from '../../src/featureFlags';

function PathCard({ p, open, onToggle }: { p: PathSummary; open: boolean; onToggle: () => void }) {
  const qc = useQueryClient();
  const meta = useQuery({ queryKey: [...LESSONS_KEY, 'meta'], queryFn: () => learnApi.lessonMeta(), staleTime: 60_000, enabled: open });
  const [userId, setUserId] = useState('');
  const [buddyId, setBuddyId] = useState('');
  const assign = useMutation({
    meta: { haptic: true },
    mutationFn: () => learnApi.assignPath(p.id, userId, buddyId),
    onSuccess: (a) => {
      void qc.invalidateQueries({ queryKey: [...TRAINING_KEY, 'list'] });
      router.replace(`/training/${a.id}`);
    },
  });
  const people = meta.data?.people ?? [];
  const learners = learnersFor(people, p.team);
  const ready = pathReady(p);
  const name = (id: string) => people.find((x) => x.id === id)?.name ?? '';
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{p.title}</T>
      <T kind="small">{p.teamLabel} · {p.lessonCount} {p.lessonCount === 1 ? 'lesson' : 'lessons'} · {p.questionCount} {p.questionCount === 1 ? 'question' : 'questions'}</T>
      {!ready ? <Chip label="Needs a lesson and a question first (Set up training)" tone="warn" /> : !open ? <Button label="Assign to someone" onPress={onToggle} /> : (
        <>
          {meta.isPending ? <T kind="small">Loading people…</T> : null}
          {meta.error ? <T style={{ color: colors.bad }}>{errorMessage(meta.error)}</T> : null}
          <T kind="label">Person</T>
          {learners.length ? (
            <Choice value={userId} options={learners.map((x) => ({ value: x.id, label: x.name }))}
              onChange={(v) => { assign.reset(); setUserId(v); if (v === buddyId) setBuddyId(''); }} />
          ) : meta.data ? <T kind="small">Nobody on this team to assign.</T> : null}
          <T kind="label">Buddy</T>
          <Choice value={buddyId} options={buddiesFor(people, userId).map((x) => ({ value: x.id, label: x.name }))}
            onChange={(v) => { assign.reset(); setBuddyId(v); }} />
          {assign.error ? <T style={{ color: colors.bad }}>{errorMessage(assign.error)}</T> : null}
          <ConfirmButton label="Assign" confirmLabel="Yes, assign" disabled={!userId || !buddyId} loading={assign.isPending}
            question={`Assign "${p.title}" to ${name(userId)}, with ${name(buddyId)} as the buddy? They are both told.`}
            onConfirm={() => assign.mutate()} />
          <Button label="Close" onPress={onToggle} disabled={assign.isPending} />
        </>
      )}
    </Card>
  );
}

function AssignTrainingContent() {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const query = useInfiniteQuery({
    queryKey: [...TRAINING_KEY, 'paths'],
    queryFn: ({ pageParam }) => learnApi.paths(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: [...TRAINING_KEY, 'paths'] }));
  return (
    <Screen {...pull}>
      <T kind="small">Pick a training, then the person and their buddy. To write or change a training, use Set up training.</T>
      <PagedList
        query={query}
        what="Trainings"
        rowsOf={(p) => p.paths}
        empty={<Empty icon="school-outline" title="No trainings set up yet" hint="Set one up first: Training → Set up training." />}
        render={(rows) => rows.map((p) => <PathCard key={p.id} p={p} open={openId === p.id} onToggle={() => setOpenId(openId === p.id ? null : p.id)} />)}
      />
    </Screen>
  );
}

/** Feature switch "Training" (Developer head, staff panel → Feature switches). */
export default function AssignTraining() {
  return <FeatureScreen feature="training" name="Training"><AssignTrainingContent /></FeatureScreen>;
}
