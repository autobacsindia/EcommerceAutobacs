/**
 * Notices from HR. Pinned ones first, then newest first (keyset pages).
 * Opening a notice sends the "read" tick; the tick shows only after the
 * server has recorded it (never optimistic).
 */
import { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { daily, errorMessage, type Notice } from '../src/api';
import { postedAgo } from '../src/daily/format';
import { dailyKeys } from '../src/daily/keys';
import { colors } from '../src/theme';
import { Button, Card, Chip, ErrorState, Loading, Row, Screen, T } from '../src/ui';

function NoticeCard({ n }: { n: Notice }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const read = useMutation({
    mutationFn: () => daily.markNoticeRead(n.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: dailyKeys.notices });
      void qc.invalidateQueries({ queryKey: dailyKeys.noticeSummary });
    },
  });
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !n.read && !read.isPending) read.mutate();
  };
  const openFile = async () => {
    setFileError(null);
    try {
      const { url } = await daily.noticeAttachmentUrl(n.id);
      await Linking.openURL(url);
    } catch (err) {
      setFileError(errorMessage(err));
    }
  };

  return (
    <Card style={{ gap: 6, borderColor: n.read ? colors.line : colors.green }}>
      <Pressable onPress={toggle} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${n.title}${n.read ? '' : ', not read yet'}`}>
        <Row>
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="bodyBold" numberOfLines={open ? undefined : 2}>
              {n.pinned ? '📌 ' : ''}
              {n.title}
            </T>
            <T kind="small">
              {postedAgo(n.publishedAt)}
              {n.audience.all ? '' : ` · ${n.audience.label}`}
            </T>
          </View>
          {n.read ? (
            <Ionicons name="checkmark-done" size={20} color={colors.green} accessibilityLabel="Read" />
          ) : (
            <Chip label="New" tone="ok" />
          )}
        </Row>
        <T numberOfLines={open ? undefined : 2}>{n.body}</T>
      </Pressable>
      {open && n.attachment ? (
        <Button
          label={n.attachment.kind === 'pdf' ? `Open ${n.attachment.fileName}` : 'Open photo'}
          icon={n.attachment.kind === 'pdf' ? 'document-text-outline' : 'image-outline'}
          onPress={() => void openFile()}
        />
      ) : null}
      {fileError ? <T kind="small" style={{ color: colors.bad }}>{fileError}</T> : null}
      {read.error ? <T kind="small" style={{ color: colors.bad }}>Could not mark as read: {errorMessage(read.error)}</T> : null}
    </Card>
  );
}

export default function Announcements() {
  const q = useInfiniteQuery({
    queryKey: dailyKeys.notices,
    queryFn: ({ pageParam }) => daily.notices(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const pinned = q.data?.pages[0]?.pinned ?? [];
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <Screen edges={['bottom']} refreshing={q.isRefetching} onRefresh={() => void q.refetch()}>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : pinned.length + items.length === 0 ? (
        <Card>
          <T kind="small">No notices yet. When HR posts one, it shows up here and on your phone.</T>
        </Card>
      ) : (
        <>
          {[...pinned, ...items].map((n) => <NoticeCard key={n.id} n={n} />)}
          {q.hasNextPage ? (
            <Button label="Show older notices" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} />
          ) : null}
        </>
      )}
    </Screen>
  );
}
