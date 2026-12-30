/** The blog page's counts, and its Photos and Videos tabs (RV web admin/blog). */
import { Image, View } from 'react-native';
import { router } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { blogMediaApi, errorMessage } from '../api';
import { BLOG_STATS_KEY, MEDIA_KEY, type MediaItem, type MediaKind } from '../api/blogMedia';
import { nextPageOf } from '../api/marketing';
import { colors, radius, spacing } from '../theme';
import { Button, Card, Chip, T } from '../ui';
import { Empty, PagedList, Section } from '../ui/kit';
import { Pressable } from '../ui/selectable';

export function BlogStatsCard() {
  const q = useQuery({ queryKey: BLOG_STATS_KEY, queryFn: blogMediaApi.stats });
  if (q.error && !q.data) return <T kind="small" style={{ color: colors.warn }}>Could not load the counts: {errorMessage(q.error)}</T>;
  if (!q.data) return null;
  const { articles, media, topArticles } = q.data;
  const top = (topArticles ?? []).filter((a) => a.type === 'blog').slice(0, 5);
  return (
    <Section title="At a glance">
      <T kind="small">{`${articles?.blogs ?? 0} blog posts published · ${media?.images ?? 0} photos · ${media?.videos ?? 0} videos`}</T>
      {top.length ? <T kind="bodyBold">Most viewed posts</T> : null}
      {top.map((a) => <T key={a._id} kind="small">{a.title} · {(a.views ?? 0).toLocaleString('en-IN')} views</T>)}
    </Section>
  );
}

function MediaCard({ m }: { m: MediaItem }) {
  const picture = m.type === 'image' ? m.url : m.thumbnail;
  return (
    <Pressable onPress={() => router.push({ pathname: '/marketing/media-edit', params: { kind: m.type, id: m._id } })} accessibilityRole="button" accessibilityLabel={`Edit ${m.title}`}>
      <Card style={{ flexDirection: 'row', gap: spacing.md }}>
        {picture ? <Image source={{ uri: picture }} style={{ width: 84, height: 84, borderRadius: radius.sm, backgroundColor: colors.bg }} resizeMode="cover" accessibilityLabel={m.title} /> : null}
        <View style={{ flex: 1, gap: 6 }}>
          <T kind="bodyBold">{m.title}</T>
          <T kind="caption">{[m.type === 'image' ? m.album : m.category, m.duration, (m.tags ?? []).join(', ')].filter(Boolean).join(' · ')}</T>
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            {m.status === 'draft' ? <Chip label="Draft" tone="grey" /> : null}
            {m.featured ? <Chip label="Featured" tone="info" /> : null}
          </View>
        </View>
      </Card>
    </Pressable>
  );
}

export function MediaTab({ kind }: { kind: MediaKind }) {
  const photo = kind === 'image';
  const query = useInfiniteQuery({
    queryKey: [...MEDIA_KEY, kind],
    queryFn: ({ pageParam }) => blogMediaApi.media(kind, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  return (
    <>
      <Button label={photo ? 'Add a photo' : 'Add a video'} icon="add" variant="primary" onPress={() => router.push({ pathname: '/marketing/media-edit', params: { kind } })} />
      <PagedList
        query={query}
        what={photo ? 'Photos' : 'Videos'}
        rowsOf={(p) => p.items}
        empty={<Empty icon={photo ? 'images-outline' : 'videocam-outline'} title={photo ? 'No photos yet' : 'No videos yet'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((m) => <MediaCard key={m._id} m={m} />)}</View>}
      />
    </>
  );
}
