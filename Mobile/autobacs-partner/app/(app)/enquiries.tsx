/**
 * Enquiries procurement sent this supplier ("do you have this, at what price?"),
 * newest first, cursor-paged. Open (waiting + replied) by default.
 */
import { useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { router } from 'expo-router';
import { ReplyDeadline } from '../../src/features/ReplyDeadline';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api, errorMessage, type EnquiryFilter, type EnquirySummary } from '../../src/api';
import { ENQUIRY_STATE, enquiriesKey, shortDate } from '../../src/features/enquiry';
import { colors, elevation, radius, spacing, themed } from '../../src/theme';
import { Banner, Button, Chips, EmptyState, ErrorState, FadeIn, Logo, SkeletonList, T } from '../../src/ui';
import { Pressable } from '../../src/ui/selectable';

const FILTERS: { value: EnquiryFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
];

export default function Enquiries() {
  const [filter, setFilter] = useState<EnquiryFilter>('open');
  const q = useInfiniteQuery({
    queryKey: enquiriesKey(filter),
    queryFn: ({ pageParam }) => api.listEnquiries({ filter, cursor: pageParam, limit: 20 }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const linked = q.data?.pages[0]?.linked ?? true;
  const staleError = q.isError && items.length > 0;

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.header}>
        <Logo size={34} />
      </View>
      <View style={{ paddingHorizontal: spacing.lg }}>
        <T kind="display" style={{ fontSize: 26 }}>
          Enquiries
        </T>
        <T kind="small">Parts our team is looking for. Reply with your price and we will be in touch.</T>
      </View>
      <View style={{ paddingLeft: spacing.lg, paddingVertical: spacing.md }}>
        <Chips scroll options={FILTERS} value={filter} onChange={setFilter} />
      </View>

      {q.isPending ? (
        <SkeletonList />
      ) : q.isError && !items.length ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(e) => e.id}
          renderItem={({ item, index }) => (
            <FadeIn index={index}>
              <Row e={item} />
            </FadeIn>
          )}
          contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 }}
          ItemSeparatorComponent={() => <View style={{ height: spacing.md }} />}
          ListHeaderComponent={staleError ? <Banner tone="warn">{`Could not refresh. ${errorMessage(q.error)}`}</Banner> : undefined}
          refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => void q.refetch()} tintColor={colors.green} />}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (q.hasNextPage && !q.isFetchingNextPage && !q.isError) void q.fetchNextPage();
          }}
          ListFooterComponent={
            q.isFetchingNextPage ? (
              <ActivityIndicator color={colors.green} style={{ marginVertical: spacing.lg }} />
            ) : q.isFetchNextPageError ? (
              <Button label="Load more" variant="ghost" onPress={() => void q.fetchNextPage()} />
            ) : undefined
          }
          ListEmptyComponent={
            !linked ? (
              <EmptyState
                icon="link-outline"
                title="Not connected yet"
                body="Our procurement team still has to connect your account to their supplier list. Enquiries will show here after that."
              />
            ) : (
              <EmptyState
                icon="chatbubbles-outline"
                title={filter === 'closed' ? 'No closed enquiries' : 'No enquiries right now'}
                body={filter === 'open' ? 'When our team asks you for a price, it will show here.' : undefined}
              />
            )
          }
        />
      )}
    </SafeAreaView>
  );
}

function Row({ e }: { e: EnquirySummary }) {
  const s = ENQUIRY_STATE[e.state];
  const more = e.itemCount - e.firstItems.length;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/enquiry/[id]', params: { id: e.id } })}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]}
      accessibilityRole="button"
      accessibilityLabel={`Enquiry ${e.ref}, ${s.label}`}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <T kind="bodyBold">{e.ref}</T>
        <T kind="caption">{shortDate(e.createdAt)}</T>
      </View>
      {e.firstItems.map((i, n) => (
        <T key={n} kind="small" numberOfLines={1}>
          {i.qty} {i.unit} · {i.name}
        </T>
      ))}
      {more > 0 ? <T kind="caption">+ {more} more</T> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: spacing.sm, gap: spacing.sm }}>
        <View style={[styles.chip, { backgroundColor: s.bg }]}>
          <T kind="caption" style={{ color: s.fg }}>
            {s.label}
          </T>
        </View>
        <ReplyDeadline e={e} />
        {e.neededBy && e.state !== 'closed' ? <T kind="caption">Needed by {shortDate(e.neededBy)}</T> : null}
      </View>
    </Pressable>
  );
}

const styles = themed(() => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, flexDirection: 'row', alignItems: 'center' },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: 2, ...elevation.e1 },
  chip: { borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3 },
}));
