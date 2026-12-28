/** Every change to the calendar this person may see, newest first. Nothing here can be edited. */
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { errorMessage } from '../../src/api';
import { useAllHistory } from '../../src/calendar/hooks';
import { aboutRow, ACTIONS, changeLine } from '../../src/calendar/model';
import { Note } from '../../src/calendar/ui';
import { formatDay, formatTime, istDate } from '../../src/lib/dates';
import { Button, Card, EmptyState, ErrorState, Li, Screen, SkeletonList, T } from '../../src/ui';
import { Pressable } from '../../src/ui/selectable';

export default function CalendarHistoryScreen() {
  const q = useAllHistory();
  const rows = q.data?.pages.flatMap((p) => p.changes) ?? [];
  if (!q.data) return <Screen edges={['bottom']}>{q.isPending ? <SkeletonList rows={6} /> : <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />}</Screen>;
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <Card style={{ paddingVertical: 4 }}>
        {rows.length ? rows.map((r, i) => (
          <Li key={r.key} last={i === rows.length - 1}>
            <Pressable style={{ flex: 1, gap: 2 }} disabled={!r.eventId} accessibilityRole={r.eventId ? 'button' : 'text'} onPress={() => router.push(`/calendar/${r.eventId}` as Href)}>
              <T kind="bodyBold">{r.title}</T>
              <T kind="small">{aboutRow(r)}</T>
              <View>
                <T>{ACTIONS[r.action]}, {r.who || 'Someone'}</T>
                <T kind="small">{formatDay(istDate(new Date(r.at)))}, {formatTime(r.at)}</T>
                {r.note ? <T kind="small">Reason: {r.note}</T> : null}
                {r.action === 'created' ? null : r.changes.map((c) => <T key={c.field} kind="small">{changeLine(c)}</T>)}
              </View>
            </Pressable>
          </Li>
        )) : <EmptyState icon="time-outline" title="Nothing has been changed yet" />}
      </Card>
      {q.isFetchNextPageError ? <Note tone="bad">Could not load more. Try again.</Note> : null}
      {q.hasNextPage ? <Button label="Show older" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} /> : null}
    </Screen>
  );
}
