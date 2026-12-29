/**
 * Training (RV web: /team/training) — every team: lessons in order, a test at
 * the end, then your head signs you off.
 *   GET /staff/training/meta                       teams this person manages (empty = not a head)
 *   GET /staff/training/assignments?view&cursor    My training · I am the buddy · Team (heads)
 * Heads also get "Assign a training" and "Set up training" (its lessons and
 * questions: app/training/paths).
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { learnApi, type AssignmentSummary, type TrainingView } from '../../src/api';
import { useAccess } from '../../src/auth/session';
import { TRAINING_EMPTY, trainingStatus } from '../../src/lib/learn';
import { TRAINING_KEY } from '../../src/work/keys';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, Screen, Segmented, T } from '../../src/ui';
import { Empty, PagedList } from '../../src/ui/kit';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { FeatureScreen } from '../../src/featureFlags';
import { Pressable } from '../../src/ui/selectable';

function Row({ a, showPerson }: { a: AssignmentSummary; showPerson: boolean }) {
  const st = trainingStatus(a.status);
  const pct = a.lessonsTotal ? Math.round((a.lessonsDone / a.lessonsTotal) * 100) : 0;
  return (
    <Pressable onPress={() => router.push(`/training/${a.id}`)} accessibilityRole="button" accessibilityLabel={`${a.pathTitle}, ${st.label}`}>
      <Card style={{ gap: spacing.xs }}>
        <T kind="bodyBold">{showPerson ? `${a.user.name} · ${a.pathTitle}` : a.pathTitle}</T>
        <View style={{ flexDirection: 'row' }}><Chip label={st.label} tone={st.tone} /></View>
        <T kind="small">Buddy: {a.buddy.name} · {a.lessonsDone} of {a.lessonsTotal} lessons</T>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.line }} accessibilityElementsHidden>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.green, width: `${pct}%` }} />
        </View>
      </Card>
    </Pressable>
  );
}

function TrainingContent() {
  const qc = useQueryClient();
  const access = useAccess();
  const meta = useQuery({ queryKey: [...TRAINING_KEY, 'meta'], queryFn: () => learnApi.trainingMeta(), staleTime: 60_000 });
  const isManager = (meta.data?.teams.length ?? 0) > 0;
  const [view, setView] = useState<TrainingView>('mine');
  const query = useInfiniteQuery({
    queryKey: [...TRAINING_KEY, 'list', view],
    queryFn: ({ pageParam }) => learnApi.assignments(view, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
    enabled: view !== 'team' || isManager,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: TRAINING_KEY }));
  const views: { value: TrainingView; label: string }[] = [
    { value: 'mine', label: 'My training' }, { value: 'buddy', label: 'I am the buddy' },
    ...(isManager ? [{ value: 'team' as const, label: 'Team' }] : []),
  ];
  return (
    <Screen {...pull}>
      <T kind="small">Lessons in order, a test at the end, then your head signs you off.</T>
      <Segmented value={view} onChange={setView} options={views} />
      {isManager ? <Button label="Assign a training" icon="person-add-outline" onPress={() => router.push('/training/assign')} /> : null}
      {isManager && access.trainingPaths ? <Button label="Set up training" icon="construct-outline" onPress={() => router.push('/training/paths')} /> : null}
      <PagedList
        query={query}
        what="Training"
        rowsOf={(p) => p.assignments}
        empty={<Empty icon="school-outline" title={TRAINING_EMPTY[view] ?? TRAINING_EMPTY.mine} />}
        render={(rows) => rows.map((a) => <Row key={a.id} a={a} showPerson={view !== 'mine'} />)}
      />
    </Screen>
  );
}

/** Feature switch "Training" (Developer head, staff panel → Feature switches). */
export default function Training() {
  return <FeatureScreen feature="training" name="Training"><TrainingContent /></FeatureScreen>;
}
