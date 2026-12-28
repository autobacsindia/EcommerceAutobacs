/**
 * Shared pieces of the reviews UI: the stars, the rating summary, one review,
 * and the write-a-review sheet. Used by the product page section and the
 * "all reviews" screen.
 */
import { useState } from 'react';
import { Alert, StyleSheet, TextInput, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { deleteReview, markHelpful, submitReview, updateReview } from '../api/reviews';
import { useApp } from '../store';
import { colors, font, radius, spacing, type, fs } from '../theme';
import { PremiumButton, Sheet, haptic, useToast } from '../ui';
import {
  EMPTY_REVIEW, RATING_WORDS, REVIEW_COMMENT_MAX, REVIEW_TITLE_MAX, distributionBars, formFromReview, isOwnReview, reviewDate,
  reviewFormProblem, type Review, type ReviewForm, type ReviewSummary,
} from './rules';
import { Pressable, Text } from '../ui/selectable';

export function Stars({ value, size = 14 }: { value: number; size?: number }) {
  return (
    <View style={s.stars} accessible accessibilityLabel={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Ionicons key={n} name={value >= n ? 'star' : value >= n - 0.5 ? 'star-half' : 'star-outline'} size={size} color={colors.star} />
      ))}
    </View>
  );
}

/** The average, the count, and how the ratings are spread. */
export function SummaryBlock({ summary }: { summary: ReviewSummary }) {
  return (
    <View style={s.summary}>
      <View style={s.average}>
        <Text style={s.averageNum}>{summary.average.toFixed(1)}</Text>
        <Stars value={summary.average} />
        <Text style={s.muted}>{summary.total.toLocaleString('en-IN')} review{summary.total === 1 ? '' : 's'}</Text>
      </View>
      <View style={s.bars}>
        {distributionBars(summary).map((b) => (
          <View key={b.stars} style={s.barRow} accessible accessibilityLabel={`${b.stars} stars: ${b.count}`}>
            <Text style={s.barLabel}>{b.stars}</Text>
            <View style={s.barTrack}>
              <View style={[s.barFill, { width: `${Math.round(b.fraction * 100)}%` }]} />
            </View>
            <Text style={s.barCount}>{b.count}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/**
 * Reviews this phone already voted "helpful" on, this session. The server counts
 * every vote it is sent, so the button stops after one rather than let a tap-happy
 * thumb inflate the count.
 */
const voted = new Set<string>();

/**
 * One review. Anyone signed in can mark it helpful (the count shown is the
 * server's answer); its author can edit or delete it.
 */
export function ReviewCard({ review, productId, productName = '' }: { review: Review; productId: string; productName?: string }) {
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const { customer } = useApp();
  const date = reviewDate(review.createdAt);
  const voteKey = `${customer?.id ?? ''}:${review.id}`;
  const [helpful, setHelpful] = useState(review.helpful);
  const [didVote, setDidVote] = useState(voted.has(voteKey));
  const [voting, setVoting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const own = isOwnReview(review, customer?.id);

  const vote = async () => {
    if (!customer) {
      router.push(`/login?next=${encodeURIComponent(`/reviews/${productId}`)}` as Href);
      return;
    }
    if (didVote || voting) return;
    setVoting(true);
    try {
      const count = await markHelpful(review.id);
      voted.add(voteKey);
      setDidVote(true);
      if (count !== null) setHelpful(count);
      haptic.selection();
    } catch (err) {
      toast.show({ message: (err as Error)?.message || 'Could not record that. Please try again.', icon: 'alert-circle-outline' });
    } finally {
      setVoting(false);
    }
  };

  const remove = () =>
    Alert.alert('Delete your review?', 'It will be removed from this product for everyone.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setDeleting(true);
          try {
            await deleteReview(review.id);
            haptic.success();
            toast.show({ message: 'Your review was deleted.' });
            qc.invalidateQueries({ queryKey: ['reviews', productId] });
            // The product's star average changes with it.
            qc.invalidateQueries({ queryKey: ['product'] });
          } catch (err) {
            haptic.error();
            toast.show({ message: (err as Error)?.message || 'Could not delete it. Please try again.', icon: 'alert-circle-outline' });
          } finally {
            setDeleting(false);
          }
        },
      },
    ]);

  return (
    <View style={s.review}>
      <View style={s.reviewHead}>
        <Stars value={review.rating} size={13} />
        {review.verified ? (
          <View style={s.verified}>
            <Ionicons name="checkmark-circle" size={13} color={colors.green} />
            <Text style={s.verifiedText}>Verified purchase</Text>
          </View>
        ) : null}
      </View>
      {!!review.title && <Text style={s.reviewTitle}>{review.title}</Text>}
      {!!review.comment && <Text style={s.reviewBody}>{review.comment}</Text>}
      {review.images.length > 0 ? (
        <View style={s.photos}>
          {review.images.slice(0, 5).map((uri) => (
            <Image key={uri} source={{ uri }} style={s.photo} contentFit="cover" accessibilityLabel="Customer photo" />
          ))}
        </View>
      ) : null}
      <Text style={s.muted}>{review.author}{date ? ` · ${date}` : ''}</Text>
      <View style={s.actions}>
        <Pressable
          onPress={vote}
          disabled={voting || didVote}
          hitSlop={8}
          style={s.action}
          accessibilityRole="button"
          accessibilityState={{ disabled: didVote, selected: didVote }}
          accessibilityLabel={`Helpful, ${helpful} ${helpful === 1 ? 'vote' : 'votes'}`}
        >
          <Ionicons name={didVote ? 'thumbs-up' : 'thumbs-up-outline'} size={14} color={didVote ? colors.green : colors.muted} />
          <Text style={[s.actionText, didVote && { color: colors.green }]}>Helpful ({helpful})</Text>
        </Pressable>
        {own ? (
          <>
            <Pressable onPress={() => setEditing(true)} hitSlop={8} style={s.action} accessibilityRole="button" accessibilityLabel="Edit your review">
              <Ionicons name="create-outline" size={14} color={colors.muted} />
              <Text style={s.actionText}>Edit</Text>
            </Pressable>
            <Pressable onPress={remove} disabled={deleting} hitSlop={8} style={s.action} accessibilityRole="button" accessibilityLabel="Delete your review">
              <Ionicons name="trash-outline" size={14} color={colors.red} />
              <Text style={[s.actionText, { color: colors.red }]}>{deleting ? 'Deleting…' : 'Delete'}</Text>
            </Pressable>
          </>
        ) : null}
      </View>
      {own ? (
        <WriteReviewSheet
          productId={productId}
          productName={productName}
          visible={editing}
          onClose={() => setEditing(false)}
          editing={review}
        />
      ) : null}
    </View>
  );
}

/**
 * Write a review. Nothing says "sent" until the server has saved it, and the
 * review only appears to others after the team approves it, so the list is
 * not touched here.
 */
export function WriteReviewSheet({
  productId, productName, visible, onClose, editing,
}: {
  productId: string;
  productName: string;
  visible: boolean;
  onClose: () => void;
  /** Edit this review (the customer's own) instead of writing a new one. */
  editing?: Review;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState<ReviewForm>(editing ? formFromReview(editing) : EMPTY_REVIEW);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async () => {
    if (busy) return; // a double tap must not send two reviews
    const problem = reviewFormProblem(form);
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      if (editing) await updateReview(editing.id, form);
      else await submitReview(productId, form);
      haptic.success();
      if (!editing) setForm(EMPTY_REVIEW);
      onClose();
      toast.show({
        message: editing
          ? 'Review updated. It will show again once our team has checked it.'
          : 'Thank you. Your review will show once our team has checked it.',
        tone: 'success',
      });
      qc.invalidateQueries({ queryKey: ['reviews', productId] });
    } catch (err) {
      haptic.error();
      setError((err as Error)?.message || 'Could not send your review. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      visible={visible}
      onClose={() => { if (!busy) onClose(); }}
      title={editing ? 'Edit your review' : 'Write a review'}
      footer={<PremiumButton label={editing ? 'Save changes' : 'Send review'} onPress={send} loading={busy} disabled={busy} full />}
    >
      <Text style={s.sheetLead} numberOfLines={2}>{productName}</Text>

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
            <Ionicons name={form.rating >= n ? 'star' : 'star-outline'} size={36} color={form.rating >= n ? colors.star : colors.steel} />
          </Pressable>
        ))}
      </View>
      <Text style={s.muted}>{RATING_WORDS[form.rating] || 'Tap a star'}</Text>

      <Text style={s.label}>Title (optional)</Text>
      <TextInput
        value={form.title}
        onChangeText={(title) => setForm((f) => ({ ...f, title }))}
        style={s.input}
        placeholder="Sum it up in a few words"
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
        placeholder="How was the quality and the fit on your car?"
        placeholderTextColor={colors.steel}
        selectionColor={colors.green}
        multiline
        textAlignVertical="top"
        maxLength={REVIEW_COMMENT_MAX}
        accessibilityLabel="Your review"
      />
      <Text style={[s.muted, { textAlign: 'right' }]}>{form.comment.length}/{REVIEW_COMMENT_MAX}</Text>

      {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
      <Text style={[s.muted, { marginTop: spacing.md }]}>Our team checks each review before it is shown to other customers.</Text>
    </Sheet>
  );
}

const s = StyleSheet.create({
  stars: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  muted: { ...type.caption, color: colors.muted },

  summary: { flexDirection: 'row', alignItems: 'center', gap: spacing.xl },
  average: { alignItems: 'center', gap: 4, minWidth: 96 },
  averageNum: { fontFamily: font.heading, fontSize: fs(40), lineHeight: fs(46), color: colors.ink },
  bars: { flex: 1, gap: 6 },
  barRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  barLabel: { width: 10, fontFamily: font.semibold, fontSize: fs(12), color: colors.ink2, textAlign: 'center' },
  barTrack: { flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.line, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3, backgroundColor: colors.star },
  barCount: { width: 30, fontFamily: font.medium, fontSize: fs(12), color: colors.muted, textAlign: 'right' },

  review: {
    gap: spacing.sm, padding: spacing.lg, borderRadius: radius.lg, backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
  },
  reviewHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  verifiedText: { fontFamily: font.semibold, fontSize: fs(11.5), color: colors.green },
  reviewTitle: { fontFamily: font.semibold, fontSize: fs(14.5), color: colors.ink },
  reviewBody: { fontFamily: font.regular, fontSize: fs(14), lineHeight: fs(21), color: colors.ink2 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  photo: { width: 64, height: 64, borderRadius: radius.md, backgroundColor: colors.line },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.lg, marginTop: 2 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 28 },
  actionText: { fontFamily: font.medium, fontSize: fs(12.5), color: colors.muted },

  sheetLead: { ...type.small, color: colors.ink2 },
  label: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink, marginTop: spacing.lg, marginBottom: spacing.sm },
  pickRow: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.xs },
  input: {
    minHeight: 46, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontFamily: font.regular, fontSize: fs(15), color: colors.ink,
  },
  inputTall: { minHeight: 120 },
  error: { fontFamily: font.medium, fontSize: fs(13), lineHeight: fs(18), color: colors.red, marginTop: spacing.sm },
});
