/**
 * "Ratings and reviews" on the product page: the summary, the newest few
 * reviews, a link to all of them, and "Write a review".
 *
 * Additive: if the reviews cannot be loaded the section stays quiet and the
 * rest of the product page is unaffected.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { fetchReviewSummary, fetchReviews } from '../api/reviews';
import { colors, spacing, type } from '../theme';
import { PremiumButton, SectionHeader } from '../ui';
import { useApp } from '../store';
import { REVIEWS_PREVIEW } from './rules';
import { ReviewCard, SummaryBlock, WriteReviewSheet } from './ReviewParts';
import { Text } from '../ui/selectable';

export function ProductReviews({ productId, productName, slug }: { productId: string; productName: string; slug: string }) {
  const router = useRouter();
  const { customer } = useApp();
  const [writing, setWriting] = useState(false);

  const summary = useQuery({
    queryKey: ['reviews', productId, 'summary'],
    queryFn: ({ signal }) => fetchReviewSummary(productId, signal),
    staleTime: 5 * 60_000,
  });
  const first = useQuery({
    queryKey: ['reviews', productId, 'page', 1],
    queryFn: ({ signal }) => fetchReviews(productId, 1, signal),
    staleTime: 5 * 60_000,
  });

  const total = summary.data?.total ?? 0;
  const reviews = (first.data?.reviews ?? []).slice(0, REVIEWS_PREVIEW);
  const all = `/reviews/${productId}?name=${encodeURIComponent(productName)}` as Href;

  const write = () => {
    if (!customer) {
      router.push(`/login?next=${encodeURIComponent(`/product/${slug}`)}` as Href);
      return;
    }
    setWriting(true);
  };

  return (
    <View style={s.section}>
      <SectionHeader
        overline="What customers say"
        title="Ratings and reviews"
        stripes
        actionLabel={total > REVIEWS_PREVIEW ? 'See all' : undefined}
        onAction={total > REVIEWS_PREVIEW ? () => router.push(all) : undefined}
      />
      <View style={s.body}>
        {total > 0 && summary.data ? (
          <SummaryBlock summary={summary.data} />
        ) : (
          <Text style={s.empty}>
            {summary.isLoading ? 'Loading reviews…' : 'No reviews yet. Be the first to share how it fits your car.'}
          </Text>
        )}
        {reviews.map((r) => <ReviewCard key={r.id} review={r} productId={productId} productName={productName} />)}
        {total > REVIEWS_PREVIEW ? (
          <PremiumButton label={`See all ${total.toLocaleString('en-IN')} reviews`} variant="outline" onPress={() => router.push(all)} full />
        ) : null}
        <PremiumButton
          label={customer ? 'Write a review' : 'Sign in to write a review'}
          icon="create-outline"
          variant={total > REVIEWS_PREVIEW ? 'ghost' : 'outline'}
          onPress={write}
          full
        />
      </View>
      <WriteReviewSheet productId={productId} productName={productName} visible={writing} onClose={() => setWriting(false)} />
    </View>
  );
}

const s = StyleSheet.create({
  section: { marginTop: spacing.xl },
  body: { paddingHorizontal: spacing.lg, gap: spacing.md },
  empty: { ...type.small, color: colors.muted },
});
