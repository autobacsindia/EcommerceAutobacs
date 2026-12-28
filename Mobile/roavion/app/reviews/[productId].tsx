/**
 * Every approved review for one product, loaded a page at a time, in the order
 * the customer picks (the website's "Sort by": newest, oldest, highest, lowest,
 * most helpful — sorted by the server so every page is in order).
 * Reading is open to everyone; writing, voting and editing need a signed-in customer.
 */
import { useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { fetchReviewSummary, fetchReviews } from '../../src/api/reviews';
import { colors, font, radius, spacing, fs } from '../../src/theme';
import { EmptyState, ErrorState, ListSkeleton, PremiumButton, PressScale, StripeLoader } from '../../src/ui';
import { useApp } from '../../src/store';
import { REVIEW_SORTS, mergeReviewPages, type ReviewSort } from '../../src/reviews/rules';
import { ReviewCard, SummaryBlock, WriteReviewSheet } from '../../src/reviews/ReviewParts';
import { FeatureScreen } from '../../src/featureFlags';
import { Text } from '../../src/ui/selectable';

function ReviewsScreenContent() {
  const { productId, name } = useLocalSearchParams<{ productId: string; name?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { customer } = useApp();
  const [writing, setWriting] = useState(false);
  const [sort, setSort] = useState<ReviewSort>('newest');
  const id = String(productId ?? '');
  const productName = typeof name === 'string' ? name : '';

  const summary = useQuery({
    queryKey: ['reviews', id, 'summary'],
    queryFn: ({ signal }) => fetchReviewSummary(id, signal),
    enabled: !!id,
  });
  const list = useInfiniteQuery({
    queryKey: ['reviews', id, 'all', sort],
    queryFn: ({ pageParam, signal }) => fetchReviews(id, pageParam, signal, sort),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.hasNext && last.reviews.length > 0 ? last.page + 1 : undefined),
    // A new sort keeps the current list on screen until the reordered one lands.
    placeholderData: keepPreviousData,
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
          renderItem={({ item }) => <ReviewCard review={item} productId={id} productName={productName} />}
          contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 96 }]}
          ItemSeparatorComponent={() => <View style={{ height: spacing.md }} />}
          ListHeaderComponent={
            summary.data && summary.data.total > 0 ? (
              <View style={s.header}>
                <SummaryBlock summary={summary.data} />
                {summary.data.total > 1 ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.sorts}>
                    {REVIEW_SORTS.map((o) => {
                      const on = o.key === sort;
                      return (
                        <PressScale
                          key={o.key}
                          onPress={() => setSort(o.key)}
                          haptic="selection"
                          style={[s.sort, on && s.sortOn]}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: on }}
                        >
                          <Text style={[s.sortText, on && s.sortTextOn]}>{o.label}</Text>
                        </PressScale>
                      );
                    })}
                  </ScrollView>
                ) : null}
              </View>
            ) : undefined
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
  header: { marginBottom: spacing.lg, gap: spacing.lg },
  sorts: { gap: spacing.sm },
  sort: {
    paddingHorizontal: spacing.md, height: 34, justifyContent: 'center', borderRadius: radius.pill,
    borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card,
  },
  sortOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  sortText: { fontFamily: font.medium, fontSize: fs(13), color: colors.ink2 },
  sortTextOn: { color: colors.onInk },
  more: { paddingVertical: spacing.lg, alignItems: 'center' },
  footer: {
    position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.lg, paddingTop: spacing.md,
    backgroundColor: colors.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line,
  },
});

/** Feature switch "Reviews" (Developer head, staff panel → Feature switches). */
export default function ReviewsScreen() {
  return <FeatureScreen feature="reviews" name="Reviews"><ReviewsScreenContent /></FeatureScreen>;
}
