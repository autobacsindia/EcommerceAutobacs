/**
 * Set up training — RV web /team/training/paths (components/training/PathList.tsx):
 * the trainings a team head wrote for each job, newest first.
 *   GET /staff/training/paths?cursor     (team heads; the server shows only their own team's)
 * Open one to change its lessons and test, or to assign it.
 */
import { router } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { learnApi, type PathSummary } from '../../../src/api';
import { TRAINING_KEY } from '../../../src/work/keys';
import { spacing } from '../../../src/theme';
import { Button, Card, Screen, T } from '../../../src/ui';
import { Empty, PagedList } from '../../../src/ui/kit';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';
import { FeatureScreen } from '../../../src/featureFlags';
import { Pressable } from '../../../src/ui/selectable';

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

function Row({ p }: { p: PathSummary }) {
  return (
    <Pressable onPress={() => router.push({ pathname: '/training/paths/[id]', params: { id: p.id } })} accessibilityRole="button" accessibilityLabel={p.title}>
      <Card style={{ gap: spacing.xs }}>
        <T kind="bodyBold">{p.title}</T>
        <T kind="small">{p.teamLabel} · {plural(p.lessonCount, 'lesson')} · {plural(p.questionCount, 'question')}</T>
      </Card>
    </Pressable>
  );
}

function TrainingPathsContent() {
  const qc = useQueryClient();
  const query = useInfiniteQuery({
    queryKey: [...TRAINING_KEY, 'paths'],
    queryFn: ({ pageParam }) => learnApi.paths(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor || null,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: [...TRAINING_KEY, 'paths'] }));
  return (
    <Screen {...pull}>
      <Button label="New training" variant="primary" icon="add-circle-outline" onPress={() => router.push({ pathname: '/training/paths/[id]', params: { id: 'new' } })} />
      <PagedList
        query={query}
        what="Trainings"
        rowsOf={(p) => p.paths}
        empty={<Empty icon="school-outline" title="No training set up yet" hint="Make one for each job, such as “Procurement executive”." />}
        render={(rows) => rows.map((p) => <Row key={p.id} p={p} />)}
      />
    </Screen>
  );
}

/** Feature switch "Training" (Developer head, staff panel → Feature switches). */
export default function TrainingPaths() {
  return <FeatureScreen feature="training" name="Training"><TrainingPathsContent /></FeatureScreen>;
}
