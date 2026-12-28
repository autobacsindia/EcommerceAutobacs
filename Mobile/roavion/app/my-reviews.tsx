/**
 * Account → My reviews: the customer's own product reviews, each with Edit —
 * the app twin of the website profile's "My reviews" card.
 *
 * Editing never publishes straight away: the server (PUT /reviews/:id) checks
 * the review is the customer's own and sends it back for approval, so the screen
 * says so before and after saving.
 */
import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fetchMyReviews, updateReview, type MyReview } from '../src/api/reviews';
import { REVIEW_COMMENT_MAX, REVIEW_TITLE_MAX, RATING_WORDS, reviewFormProblem, type ReviewForm } from '../src/reviews/rules';
import { Stars } from '../src/reviews/ReviewParts';
import { shortDate } from '../src/account/format';
import { Pill, SignedIn, accountStyles } from '../src/account/AccountParts';
import { colors, font, fs, radius, spacing, type } from '../src/theme';
import { EmptyState, ErrorState, ListSkeleton, PremiumButton, PressScale, Sheet, StripeLoader, haptic, useToast } from '../src/ui';
import { FeatureScreen } from '../src/featureFlags';
import { Pressable, Text } from '../src/ui/selectable';

function MyReviewsScreenContent() {
  return (
    <SignedIn next="/my-reviews" title="Sign in to see your reviews">
      {() => <MyReviewsBody />}
    </SignedIn>
  );
}

function MyReviewsBody() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [editing, setEditing] = useState<MyReview | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['my-reviews'],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => fetchMyReviews(pageParam, signal),
    getNextPageParam: (last, pages) => (last.hasNext ? pages.length + 1 : undefined),
  });
  const reviews = useMemo(() => {
    const seen = new Set<string>();
    return (q.data?.pages.flatMap((p) => p.reviews) ?? []).filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
  }, [q.data]);

  if (q.isPending) return <View style={accountStyles.page}><ListSkeleton /></View>;
  if (q.isError && !reviews.length) return <View style={accountStyles.page}><ErrorState error={q.error} onRetry={() => q.refetch()} /></View>;
  if (!reviews.length) {
    return (
      <View style={accountStyles.page}>
        <EmptyState
          icon="chatbubble-ellipses-outline"
          title="No reviews yet"
          body="After your order arrives, open the product and tap Write a review. Your reviews will show here."
          action={{ label: 'My orders', onPress: () => router.push('/orders') }}
        />
      </View>
    );
  }

  return (
    <>
      <FlatList
        style={accountStyles.page}
        data={reviews}
        keyExtractor={(r) => r.id}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: insets.bottom + spacing.xxl }}
        refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => { void q.refetch(); }} tintColor={colors.green} />}
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
        onEndReachedThreshold={0.5}
        ListFooterComponent={q.isFetchingNextPage ? <StripeLoader /> : undefined}
        renderItem={({ item }) => <ReviewRow review={item} onEdit={() => setEditing(item)} />}
      />
      {editing && <EditReviewSheet review={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function ReviewRow({ review, onEdit }: { review: MyReview; onEdit: () => void }) {
  const router = useRouter();
  const product = review.product;
  return (
    <View style={s.card}>
      <PressScale
        onPress={() => product?.slug && router.push(`/product/${product.slug}`)}
        disabled={!product?.slug}
        scaleTo={0.99}
        style={s.head}
        accessibilityLabel={product ? `Open ${product.name}` : 'Product no longer available'}
      >
        {product?.image ? <Image source={{ uri: product.image }} style={s.thumb} contentFit="cover" /> : <View style={[s.thumb, s.thumbEmpty]}><Ionicons name="image-outline" size={18} color={colors.chrome} /></View>}
        <View style={{ flex: 1 }}>
          <Text style={s.product} numberOfLines={2}>{product?.name ?? 'Product no longer available'}</Text>
          <Text style={s.date}>{shortDate(review.createdAt)}</Text>
        </View>
      </PressScale>
      <View style={s.metaRow}>
        <Stars value={review.rating} />
        <Pill text={review.approved ? 'Published' : 'Waiting for approval'} tone={review.approved ? 'green' : 'gold'} />
      </View>
      {review.title ? <Text style={s.title}>{review.title}</Text> : null}
      <Text style={s.comment}>{review.comment}</Text>
      <Pressable onPress={onEdit} hitSlop={8} style={s.edit} accessibilityRole="button" accessibilityLabel={`Edit your review of ${product?.name ?? 'this product'}`}>
        <Ionicons name="create-outline" size={16} color={colors.green} />
        <Text style={s.editText}>Edit</Text>
      </Pressable>
    </View>
  );
}

function EditReviewSheet({ review, onClose }: { review: MyReview; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState<ReviewForm>({ rating: review.rating, title: review.title, comment: review.comment });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (busy) return;
    const problem = reviewFormProblem(form);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      await updateReview(review.id, form);
      haptic.success();
      onClose();
      toast.show({ message: 'Review updated. It will show again once our team has checked it.', tone: 'success' });
      qc.invalidateQueries({ queryKey: ['my-reviews'] });
      if (review.product) qc.invalidateQueries({ queryKey: ['reviews', review.product.id] });
    } catch (err) {
      haptic.error();
      setError((err as Error)?.message || 'Could not save your review. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible
      onClose={() => { if (!busy) onClose(); }}
      title="Edit your review"
      footer={<PremiumButton label="Save review" variant="green" onPress={save} loading={busy} disabled={busy} full />}
    >
      <Text style={s.lead} numberOfLines={2}>{review.product?.name ?? ''}</Text>
      <Text style={s.label}>Your rating</Text>
      <View style={s.pickRow} accessibilityRole="radiogroup">
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            onPress={() => { haptic.selection(); setError(''); setForm((f) => ({ ...f, rating: n })); }}
            hitSlop={6}
            accessibilityRole="radio"
            accessibilityState={{ selected: form.rating === n }}
            accessibilityLabel={`${n} star${n === 1 ? '' : 's'}`}
          >
            <Ionicons name={form.rating >= n ? 'star' : 'star-outline'} size={34} color={form.rating >= n ? colors.star : colors.steel} />
          </Pressable>
        ))}
      </View>
      <Text style={s.muted}>{RATING_WORDS[form.rating] || 'Tap a star'}</Text>
      <Text style={s.label}>Title (optional)</Text>
      <TextInput
        value={form.title}
        onChangeText={(title) => setForm((f) => ({ ...f, title }))}
        style={s.input}
        placeholderTextColor={colors.steel}
        selectionColor={colors.green}
        maxLength={REVIEW_TITLE_MAX}
        accessibilityLabel="Review title"
      />
      <Text style={s.label}>Your review</Text>
      <TextInput
        value={form.comment}
        onChangeText={(comment) => { setError(''); setForm((f) => ({ ...f, comment })); }}
        style={[s.input, s.inputTall]}
        placeholderTextColor={colors.steel}
        selectionColor={colors.green}
        multiline
        textAlignVertical="top"
        maxLength={REVIEW_COMMENT_MAX}
        accessibilityLabel="Your review"
      />
      <Text style={[s.muted, { textAlign: 'right' }]}>{form.comment.length}/{REVIEW_COMMENT_MAX}</Text>
      {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
      <Text style={[s.muted, { marginTop: spacing.md }]}>An edited review goes back to our team and is hidden from the product page until they check it again.</Text>
    </Sheet>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  thumb: { width: 52, height: 52, borderRadius: radius.md, backgroundColor: colors.page },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  product: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  date: { ...type.caption, color: colors.muted, marginTop: 2 },
  metaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  title: { fontFamily: font.semibold, fontSize: fs(14.5), color: colors.ink },
  comment: { ...type.body, color: colors.ink2 },
  edit: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingVertical: 4 },
  editText: { fontFamily: font.semibold, fontSize: fs(13), color: colors.green },
  lead: { ...type.small, color: colors.ink2 },
  label: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink, marginTop: spacing.lg, marginBottom: spacing.sm },
  pickRow: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.xs },
  muted: { ...type.caption, color: colors.muted },
  input: {
    minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontFamily: font.regular, fontSize: fs(15), color: colors.ink,
  },
  inputTall: { minHeight: 120 },
  error: { ...type.small, color: colors.red, marginTop: spacing.sm },
});

/** Feature switch "Reviews" (Developer head, staff panel → Feature switches). */
export default function MyReviewsScreen() {
  return <FeatureScreen feature="reviews" name="Reviews"><MyReviewsScreenContent /></FeatureScreen>;
}
