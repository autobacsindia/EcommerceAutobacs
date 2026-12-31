/** Events and holidays by their words, a year back and two ahead. Only what this person may see. */
import { useEffect, useState } from 'react';
import { router, Stack, type Href } from 'expo-router';
import { errorMessage } from '../../src/api';
import { useCalendarSearch } from '../../src/calendar/hooks';
import { ItemSheet } from '../../src/calendar/ItemSheet';
import type { FeedItem, HrItem, SalesItem } from '../../src/calendar/model';
import { ItemRow, Note } from '../../src/calendar/ui';
import { formatDay } from '../../src/lib/dates';
import { spacing } from '../../src/theme';
import { Card, EmptyState, ErrorState, Field, Screen, SkeletonList, T } from '../../src/ui';

const WAIT_MS = 350;

export default function CalendarSearchScreen() {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [sheet, setSheet] = useState<HrItem | SalesItem | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), WAIT_MS); return () => clearTimeout(t); }, [text]);
  const found = useCalendarSearch(q);
  const open = (i: FeedItem) => { if (i.kind === 'company') router.push(`/calendar/${i.id}?on=${i.onDay}` as Href); else setSheet(i); };
  const items = found.data?.items ?? [];
  const coming = items.filter((i) => i.endDay >= (found.data?.today ?? ''));
  const past = items.filter((i) => i.endDay < (found.data?.today ?? '')).reverse();
  const group = (title: string, list: FeedItem[]) => (list.length ? (
    <Card style={{ paddingVertical: spacing.sm }}>
      <T kind="label">{title}</T>
      {list.map((i, n) => <ItemRow key={i.key} item={i} day={formatDay(i.day)} last={n === list.length - 1} onPress={() => open(i)} />)}
    </Card>
  ) : null);
  return (
    <Screen edges={['bottom']}>
      <Stack.Screen options={{ title: 'Search the calendar' }} />
      <Field label="Title, place or details" value={text} onChangeText={setText} autoFocus autoCorrect={false} maxLength={80} placeholder="e.g. stock count" />
      {q.length < 2 ? <T kind="small">Type at least 2 letters.</T> : found.isPending ? <SkeletonList rows={4} /> : found.isError ? <ErrorState message={errorMessage(found.error)} onRetry={() => void found.refetch()} /> : (
        <>
          {!items.length ? <Card><EmptyState icon="search-outline" title="Nothing found" message="It looks one year back and two years ahead." /></Card> : null}
          {group('Coming', coming)}
          {group('Past', past)}
          {found.data.more ? <Note tone="info">There is more. Add a word to narrow it down.</Note> : null}
        </>
      )}
      <ItemSheet item={sheet} onClose={() => setSheet(null)} />
    </Screen>
  );
}
