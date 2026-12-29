/** Product reviews (RV web admin/reviews): approve or reject. The admin only. Adding or deleting one is on RV web. */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { adminDeskApi, errorMessage } from '../src/api';
import type { ReviewRow, ReviewSort, ReviewTab } from '../src/api/adminDesk';
import { nextPageOf } from '../src/api/marketing';
import { reviewerName, stars } from '../src/lib/adminDesk';
import { formatWhen } from '../src/lib/dates';
import { colors, spacing } from '../src/theme';
import { Card, Chip, Screen, Segmented, T } from '../src/ui';
import { ConfirmButton } from '../src/ui/ConfirmButton';
import { FilterRow, FilterSelect } from '../src/ui/FilterSelect';
import { Empty, PagedList } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { PRODUCT_REVIEWS_KEY } from '../src/work/keys';

function ReviewCard({ r }: { r: ReviewRow }) {
  const qc = useQueryClient();
  const decide = useMutation({ meta: { haptic: true }, mutationFn: (approve: boolean) => adminDeskApi.decideReview(r._id, approve), onSettled: () => qc.invalidateQueries({ queryKey: PRODUCT_REVIEWS_KEY }) });
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{r.product?.name ?? 'No product'}</T>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
        <Chip label={r.isApproved ? 'On the website' : 'Not shown'} tone={r.isApproved ? 'ok' : 'warn'} />
        <Chip label={stars(r.rating)} tone="info" />
        {r.isVerifiedPurchase ? <Chip label="Verified purchase" tone="ok" /> : null}
        {r.isTestimonial ? <Chip label="Testimonial" tone="grey" /> : null}
      </View>
      <T kind="caption">{[reviewerName(r), r.user?.email, formatWhen(r.createdAt)].filter(Boolean).join(' · ')}</T>
      {r.title ? <T kind="bodyBold">{r.title}</T> : null}
      <T>{r.comment}</T>
      {r.isApproved ? (
        <ConfirmButton label="Reject" variant="danger" question="Take this review off the website? Customers will not see it, and the product’s rating changes." confirmLabel="Yes, reject it" loading={decide.isPending} onConfirm={() => decide.mutate(false)} />
      ) : (
        <ConfirmButton label="Approve" question="Approve this review? Everyone who visits the website can read it, and it counts in the product’s rating." confirmLabel="Yes, approve it" loading={decide.isPending} onConfirm={() => decide.mutate(true)} />
      )}
      {decide.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(decide.error)}</T> : null}
    </Card>
  );
}

const SORTS: { value: ReviewSort; label: string }[] = [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'highest', label: 'Highest rating' }, { value: 'lowest', label: 'Lowest rating' }];

export default function ProductReviews() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<ReviewTab>('pending');
  const [sort, setSort] = useState<ReviewSort>('newest');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: PRODUCT_REVIEWS_KEY }));
  const query = useInfiniteQuery({
    queryKey: [...PRODUCT_REVIEWS_KEY, tab, sort],
    queryFn: ({ pageParam }) => adminDeskApi.reviews(tab, sort, pageParam),
    initialPageParam: 1,
    getNextPageParam: (last) => nextPageOf(last),
  });
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Product reviews' }} />
      <Segmented value={tab} onChange={setTab} options={[{ value: 'pending', label: 'Not shown' }, { value: 'approved', label: 'Approved' }, { value: 'all', label: 'All' }]} />
      <FilterRow><FilterSelect label="Sort" value={sort} onChange={(v) => setSort(v as ReviewSort)} options={SORTS} /></FilterRow>
      <PagedList query={query} what="Product reviews" rowsOf={(p) => p.rows}
        empty={<Empty icon="star-outline" title={tab === 'pending' ? 'No reviews waiting' : 'No reviews yet'} />}
        // Keyed by its state too, so the buttons start fresh after a decision.
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((r) => <ReviewCard key={`${r._id}:${r.isApproved}`} r={r} />)}</View>} />
      <T kind="caption">A rejected review is kept here, so it can be approved later. Adding or deleting a review is on RV web.</T>
    </Screen>
  );
}
