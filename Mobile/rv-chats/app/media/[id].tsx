/**
 * Media, documents and links of one chat (WhatsApp's "Media, links and docs").
 * Media and documents come from the chat's files, page by page; links are the
 * messages that contain a web address (the server's own search).
 */
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Linking, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../../src/api';
import type { SharedFile } from '../../src/api/types';
import { openChatFile } from '../../src/chat/openFile';
import { openPhotos } from '../../src/chat/PhotoViewer';
import { fileIcon, prettySize } from '../../src/lib/files';
import { listTime, senderName } from '../../src/lib/format';
import { hostOf, isDocument, isMedia, linksIn } from '../../src/lib/media';
import { jumpParams } from '../../src/lib/openView';
import { keys } from '../../src/state/keys';
import { colors, font, spacing } from '../../src/theme';
import { ErrorState, Loading, Segmented } from '../../src/ui';
import { ChatImage } from '../../src/ui/chat';
import { EmptyState } from '../../src/ui/EmptyState';
import { Pressable, Text } from '../../src/ui/selectable';

type Tab = 'media' | 'docs' | 'links';
const COLUMNS = 3;

export default function MediaScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [tab, setTab] = useState<Tab>('media');
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <View style={{ padding: spacing.md }}>
        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={[{ value: 'media', label: 'Media' }, { value: 'docs', label: 'Documents' }, { value: 'links', label: 'Links' }]}
        />
      </View>
      {tab === 'links' ? <Links channelId={id} /> : <Files key={tab} channelId={id} docs={tab === 'docs'} />}
    </View>
  );
}

const couldNotOpen = (e: unknown) => Alert.alert('Could not open', errorMessage(e));

function Files({ channelId, docs }: { channelId: string; docs: boolean }) {
  const { width } = useWindowDimensions();
  const q = useInfiniteQuery({
    queryKey: [...keys.files(channelId), 'all'],
    queryFn: ({ pageParam }) => api.files(channelId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore ?? null,
  });
  const rows = useMemo(() => (q.data?.pages.flatMap((p) => p.files) ?? []).filter((f) => !f.deleted && (docs ? isDocument(f) : isMedia(f))), [q.data, docs]);
  // One page may hold only the other kind (forty documents, no photo): keep going until the tab has something to show.
  const more = () => q.hasNextPage && !q.isFetchingNextPage && !q.isFetchNextPageError && void q.fetchNextPage();
  if (q.isPending) return <Loading />;
  if (q.isError && !q.data) return <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>;
  const tile = Math.floor(width / COLUMNS);
  const photos = rows.filter((f) => f.mime.startsWith('image/'));
  const open = (f: SharedFile) => {
    const at = photos.indexOf(f);
    if (at < 0) return void openChatFile(f).catch(couldNotOpen);
    openPhotos(photos.map((p) => ({ url: p.url, name: p.name, mime: p.mime, by: p.sharedBy?.name, at: p.sharedAt, messageId: p.messageId })), at);
  };
  return (
    <FlatList
      key={docs ? 'docs' : 'media'}
      data={rows}
      numColumns={docs ? 1 : COLUMNS}
      keyExtractor={(f) => f.id}
      onEndReached={more}
      onEndReachedThreshold={0.6}
      renderItem={({ item: f }) =>
        docs ? (
          <Pressable onPress={() => open(f)} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.greenSoft }]} accessibilityRole="button" accessibilityLabel={`Open ${f.name}`}>
            <Ionicons name={fileIcon(f.mime)} size={26} color={colors.green} />
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>{f.name}</Text>
              <Text style={styles.sub}>{[prettySize(f.size), f.sharedBy?.name, listTime(f.sharedAt)].filter(Boolean).join(' · ')}</Text>
            </View>
          </Pressable>
        ) : f.mime.startsWith('image/') ? (
          <ChatImage url={f.url} style={{ width: tile - 2, height: tile - 2, margin: 1, borderRadius: 0 }} onPress={() => open(f)} />
        ) : (
          <Pressable onPress={() => open(f)} style={[styles.video, { width: tile - 2, height: tile - 2 }]} accessibilityRole="button" accessibilityLabel={`Play ${f.name}`}>
            <Ionicons name="play-circle" size={36} color={colors.white} />
            <Text style={styles.videoSize}>{prettySize(f.size)}</Text>
          </Pressable>
        )
      }
      ListEmptyComponent={
        q.hasNextPage ? (
          <Pressable onPress={more} style={styles.more} accessibilityRole="button"><Text style={styles.moreText}>{q.isFetchingNextPage ? 'Looking…' : 'Look further back'}</Text></Pressable>
        ) : (
          <EmptyState icon={docs ? 'document-outline' : 'images-outline'} title={docs ? 'No documents' : 'No photos or videos'} text="Anything shared in this chat shows here." />
        )
      }
      ListFooterComponent={q.isFetchingNextPage && rows.length ? <ActivityIndicator color={colors.green} style={{ margin: spacing.lg }} /> : undefined}
    />
  );
}

function Links({ channelId }: { channelId: string }) {
  const q = useInfiniteQuery({
    queryKey: ['links', channelId],
    queryFn: ({ pageParam }) => api.search('https http', pageParam, channelId),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
  });
  const rows = useMemo(
    () => (q.data?.pages.flatMap((p) => p.messages) ?? []).filter((m) => !m.deleted).flatMap((m) => linksIn(m.text).map((url, i) => ({ key: `${m.id}-${i}`, url, m }))),
    [q.data],
  );
  if (q.isPending) return <Loading />;
  if (q.isError && !q.data) return <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>;
  return (
    <FlatList
      data={rows}
      keyExtractor={(r) => r.key}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => void Linking.openURL(item.url).catch(couldNotOpen)}
          onLongPress={() => router.dismissTo({ pathname: '/chat/[id]', params: jumpParams(item.m, channelId) })}
          style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.greenSoft }]}
          accessibilityRole="link"
          accessibilityHint="Hold to see it in the chat"
        >
          <Ionicons name="link" size={24} color={colors.green} />
          <View style={{ flex: 1 }}>
            <Text style={styles.name} numberOfLines={1}>{(item.m.preview?.url === item.url && item.m.preview.title) || hostOf(item.url)}</Text>
            <Text style={styles.sub} numberOfLines={1}>{item.url}</Text>
            <Text style={styles.sub}>{senderName(item.m)} · {listTime(item.m.createdAt)}</Text>
          </View>
        </Pressable>
      )}
      ListEmptyComponent={<EmptyState icon="link-outline" title="No links" text="Web links shared in this chat show here." />}
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 12 },
  name: { fontFamily: font.medium, fontSize: 15, color: colors.ink },
  sub: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
  video: { margin: 1, backgroundColor: colors.cam, alignItems: 'center', justifyContent: 'center' },
  videoSize: { position: 'absolute', right: 6, bottom: 4, fontFamily: font.medium, fontSize: 11, color: colors.white },
  more: { alignItems: 'center', padding: spacing.xl },
  moreText: { fontFamily: font.bold, fontSize: 14.5, color: colors.greenText },
});
