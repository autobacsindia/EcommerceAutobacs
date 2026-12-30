/** Press coverage (RV web admin/media): the cards on the website's Media page. The admin only. Deleting a card is on RV web. */
import { useState } from 'react';
import { Image, Linking, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { adminSiteApi } from '../src/api';
import type { PressStatus } from '../src/api/adminSite';
import { nextPageOf } from '../src/api/marketing';
import { searchPress } from '../src/lib/adminSite';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, Chip, Screen, Segmented, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';
import { SearchBar } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { PRESS_KEY } from '../src/work/keys';

export default function Press() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<PressStatus | 'all'>('all');
  const [q, setQ] = useState('');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: PRESS_KEY }));
  const query = useInfiniteQuery({
    queryKey: [...PRESS_KEY, 'list', status],
    queryFn: ({ pageParam }) => adminSiteApi.press(status === 'all' ? '' : status, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Press coverage' }} />
      <T kind="small">News stories about us, shown on the website’s Media page.</T>
      <Button label="Add a story" icon="add" variant="primary" onPress={() => router.push('/press-edit')} />
      <Segmented value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'published', label: 'Published' }, { value: 'draft', label: 'Draft' }]} />
      <SearchBar value={q} onChange={setQ} placeholder="Search headline or publication" />
      {/* RV web searches the cards it has loaded too: the server has no search here. */}
      {q.trim() && query.hasNextPage ? <T kind="caption">Searching the stories loaded so far. Show more to search the rest.</T> : null}
      <PagedList query={query} what="Press coverage" rowsOf={(p) => searchPress(p.rows, q)}
        empty={<Empty icon="newspaper-outline" title={q.trim() ? 'No story matches' : 'No stories yet'} />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((p) => (
              <Card key={p._id} style={{ gap: spacing.sm }}>
                {p.image ? <Image source={{ uri: p.image }} style={{ width: '100%', height: 140, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="cover" accessibilityLabel={`Picture for ${p.headline}`} /> : null}
                <T kind="bodyBold">{p.headline}</T>
                <T kind="caption">{[p.publication, p.date, `order ${p.order}`].filter(Boolean).join(' · ')}</T>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <Chip label={p.status === 'published' ? 'Published' : 'Draft'} tone={p.status === 'published' ? 'ok' : 'grey'} />
                  {p.featured ? <Chip label="Shown first" tone="info" /> : null}
                </View>
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <Button label="Edit" icon="create-outline" onPress={() => router.push({ pathname: '/press-edit', params: { id: p._id } })} style={{ flex: 1 }} />
                  {/^https?:\/\//i.test(p.url) ? <Button label="Read the story" onPress={() => void Linking.openURL(p.url).catch(() => undefined)} style={{ flex: 1 }} /> : null}
                </View>
              </Card>
            ))}
          </View>
        )} />
      <T kind="caption">To hide a story, edit it and choose Draft. Deleting one is on RV web.</T>
    </Screen>
  );
}
