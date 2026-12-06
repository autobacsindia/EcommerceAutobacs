/**
 * Every approved review for one product, newest first, loaded a page at a time.
 * Reading is open to everyone; writing needs a signed-in customer.
 */
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { fetchReviewSummary, fetchReviews } from '../../src/api/reviews';
import { colors, spacing } from '../../src/theme';
import { EmptyState, ErrorState, ListSkeleton, PremiumButton, StripeLoader } from '../../src/ui';
import { useApp } from '../../src/store';
import { mergeReviewPages } from '../../src/reviews/rules';
import { ReviewCard, SummaryBlock, WriteReviewSheet } from '../../src/reviews/ReviewParts';

export default function ReviewsScreen() {
  const { productId, name } = useLocalSearchParams<{ productId: string; name?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { customer } = useApp();
  const [writing, setWriting] = useState(false);
  const id = String(productId ?? '');
  const productName = typeof name === 'string' ? name : '';

  const summary = useQuery({
    queryKey: ['reviews', id, 'summary'],
    queryFn: ({ signal }) => fetchReviewSummary(id, signal),
    enabled: !!id,
  });
  const list = useInfiniteQuery({
    queryKey: ['reviews', id, 'all'],
    queryFn: ({ pageParam, signal }) => fetchReviews(id, pageParam, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasNext && last.reviews.length > 0 ? last.page + 1 : undefined),
    enabled: !!id,
  });

  const reviews = mergeReviewPages((list.data?.pages ?? []).map((p) => p.reviews));
  const write = () => {
    if (!customer) return router.push(`/login?next=${encodeURIComponent(`/reviews/${id}`)}` as Href);
    setWriting(true);
  };

  return (
    <View style={s.screen}>
      <Stack.Screen options={{ title: 'Reviews' }} />
      {list.isLoading ? (
        <ListSkeleton rows={4} />
      ) : list.error && !reviews.length ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : (
        <FlatList
          data={reviews}
          keyExtractor={(r) => r.id}
          renderItem={({ item }) => <ReviewCard review={item} />}
          contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 96 }]}
          ItemSeparatorComponent={() => <View style={{ height: spacing.md }} />}
          ListHeaderComponent={
            summary.data && summary.data.total > 0 ? <View style={s.header}><SummaryBlock summary={summary.data} /></View> : undefined
          }
          ListEmptyComponent={
            <EmptyState icon="chatbubble-ellipses-outline" title="No reviews yet" body="Be the first to share how it fits your car." />
          }
          ListFooterComponent={list.isFetchingNextPage ? <View style={s.more}><StripeLoader size="sm" /></View> : undefined}
          onEndReachedThreshold={0.5}
          onEndReached={() => { if (list.hasNextPage && !list.isFetchingNextPage) list.fetchNextPage(); }}
          refreshControl={
            <RefreshControl
              refreshing={list.isRefetching && !list.isFetchingNextPage}
              onRefresh={() => { list.refetch(); summary.refetch(); }}
              tintColor={colors.green}
            />
          }
        />
      )}
      <View style={[s.footer, { paddingBottom: insets.bottom + spacing.md }]}>
        <PremiumButton label={customer ? 'Write a review' : 'Sign in to write a review'} icon="create-outline" onPress={write} full />
      </View>
      <WriteReviewSheet productId={id} productName={productName} visible={writing} onClose={() => setWriting(false)} />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg },
  header: { marginBottom: spacing.lg },
  more: { paddingVertical: spacing.lg, alignItems: 'center' },
  footer: {
    position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.lg, paddingTop: spacing.md,
    backgroundColor: colors.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line,
  },
});
