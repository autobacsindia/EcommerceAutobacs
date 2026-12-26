/**
 * Google reviews — same as RV web:
 *   GTM               "Mine": the review screenshots I sent and what was decided
 *   Marketing head,   "To check": verify (stars + points, suggested by the
 *   admin               server's policy, capped at its maxPoints) or reject
 *                       with a reason. Nobody checks their own (server rule).
 *   GTM               send a new screenshot (src/reviews/SubmitReview.tsx); the
 *                       Sales inbox opens it with the customer filled in
 * Who may do what is GET /google-reviews/policy; the server re-checks each
 * decision against the review's version, so a stale one is refused.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, teamsApi, type GoogleReview, type ReviewPolicy, type ReviewStatus } from '../src/api';
import { formatWhen } from '../src/lib/dates';
import { SubmitReview } from '../src/reviews/SubmitReview';
import { AuthImage } from '../src/tasks/AuthImage';
import { REVIEWS_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Screen, Segmented, T, type Tone } from '../src/ui';
import { DetailSkeleton, Empty, PagedList, ReasonBox } from '../src/ui/kit';

const TONE: Record<GoogleReview['status'], Tone> = { pending: 'warn', verified: 'ok', rejected: 'bad' };
const LABEL: Record<GoogleReview['status'], string> = { pending: 'Waiting for a check', verified: 'Verified', rejected: 'Rejected' };
const stars = (n?: number | null) => (n ? '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n)) : '');

function Decide({ r, policy }: { r: GoogleReview; policy: ReviewPolicy }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<null | 'verify' | 'reject'>(null);
  const [starCount, setStarCount] = useState(r.claimedStars ?? 5);
  const suggested = (n: number) => Math.min(policy.maxPoints, policy.suggestedByStars?.[String(n)] ?? 0);
  const [points, setPoints] = useState(String(suggested(r.claimedStars ?? 5)));
  const done = () => qc.invalidateQueries({ queryKey: REVIEWS_KEY });
  const verify = useMutation({ meta: { haptic: true }, mutationFn: () => teamsApi.verifyReview(r, { stars: starCount, points: Number(points) }), onSettled: done });
  const reject = useMutation({ meta: { haptic: true }, mutationFn: (reason: string) => teamsApi.rejectReview(r, reason), onSettled: done });
  const err = verify.error ?? reject.error;
  const pointsOk = /^\d+$/.test(points) && Number(points) <= policy.maxPoints;

  return (
    <View style={{ gap: spacing.sm }}>
      {err ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(err)}</T> : null}
      {mode === 'reject' ? (
        <ReasonBox
          label="Why is it rejected? (the salesperson sees this)"
          confirmLabel="Reject"
          busy={reject.isPending}
          onCancel={() => setMode(null)}
          onConfirm={(reason) => reject.mutate(reason)}
        />
      ) : mode === 'verify' ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="small">Stars on Google</T>
          <Segmented
            value={String(starCount) as '1' | '2' | '3' | '4' | '5'}
            onChange={(v) => { setStarCount(Number(v)); setPoints(String(suggested(Number(v)))); }}
            options={(['1', '2', '3', '4', '5'] as const).map((v) => ({ value: v, label: `${v}★` }))}
          />
          <Field
            label={`Points (up to ${policy.maxPoints})`}
            value={points}
            onChangeText={setPoints}
            keyboardType="number-pad"
            error={pointsOk ? undefined : `A whole number, 0 to ${policy.maxPoints}.`}
          />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Back" onPress={() => setMode(null)} style={{ flex: 1 }} disabled={verify.isPending} />
            <Button label="Verify" variant="primary" onPress={() => verify.mutate()} disabled={!pointsOk} loading={verify.isPending} style={{ flex: 1 }} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <Button label="Reject" variant="danger" onPress={() => setMode('reject')} style={{ flex: 1 }} />
          <Button label="Verify" variant="primary" icon="checkmark" onPress={() => setMode('verify')} style={{ flex: 1 }} />
        </View>
      )}
    </View>
  );
}

function ReviewCard({ r, policy, checking }: { r: GoogleReview; policy: ReviewPolicy; checking: boolean }) {
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        {r.screenshotUrl ? <AuthImage url={r.screenshotUrl} style={{ width: 72, height: 96 }} /> : null}
        <View style={{ flex: 1, gap: 4 }}>
          <T kind="bodyBold">{r.customerName}</T>
          <T kind="caption">{[r.orderNumber, r.submittedBy?.name, formatWhen(r.createdAt)].filter(Boolean).join(' · ')}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Chip label={LABEL[r.status]} tone={TONE[r.status]} />
            {r.status === 'verified' && r.points != null ? <Chip label={`+${r.points} points`} tone="ok" /> : null}
          </View>
          <T kind="small" style={{ color: colors.warn }}>{stars(r.stars ?? r.claimedStars)}</T>
          {r.status === 'rejected' && r.reason ? <T kind="small">Reason: {r.reason}</T> : null}
        </View>
      </View>
      {checking && r.status === 'pending' ? <Decide r={r} policy={policy} /> : null}
    </Card>
  );
}

export default function GoogleReviews() {
  const from = useLocalSearchParams<{ send?: string; name?: string; phone?: string; order?: string }>();
  const qc = useQueryClient();
  const policy = useQuery({ queryKey: [...REVIEWS_KEY, 'policy'], queryFn: () => teamsApi.reviewPolicy(), staleTime: 10 * 60_000 });
  const p = policy.data;
  const [view, setView] = useState<'mine' | 'check'>('mine');
  const mine = p ? (p.canReview && !p.canSubmit ? false : view === 'mine') : true;
  const [status, setStatus] = useState<ReviewStatus>('all');
  const effectiveStatus: ReviewStatus = mine ? status : 'pending';
  const [refreshing, setRefreshing] = useState(false);
  const list = useInfiniteQuery({
    queryKey: [...REVIEWS_KEY, mine ? 'mine' : 'all', effectiveStatus],
    queryFn: ({ pageParam }) => teamsApi.reviews({ mine, status: effectiveStatus, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!p,
  });

  if (policy.isPending) return <DetailSkeleton />;
  if (policy.error || !p) return <ErrorState message={errorMessage(policy.error)} onRetry={() => void policy.refetch()} />;

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: REVIEWS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Google reviews' }} />
      {p.canReview && p.canSubmit ? (
        <Segmented value={view} onChange={setView} options={[{ value: 'mine', label: 'Mine' }, { value: 'check', label: 'To check' }]} />
      ) : null}
      {p.canSubmit && mine ? (
        <SubmitReview policy={p} startOpen={from.send === '1'} start={{ customerName: from.name ?? '', customerPhone: from.phone ?? '', orderRef: from.order ?? '' }} />
      ) : null}
      {mine ? (
        <Segmented
          value={status}
          onChange={setStatus}
          options={[{ value: 'all', label: 'All' }, { value: 'pending', label: 'Waiting' }, { value: 'verified', label: 'Verified' }, { value: 'rejected', label: 'Rejected' }]}
        />
      ) : null}
      <PagedList
        query={list}
        what="Google reviews"
        rowsOf={(pg) => pg.reviews}
        empty={<Empty icon="star-outline" title={mine ? 'No reviews sent' : 'Nothing to check'} hint={mine ? 'Send a customer’s Google review screenshot to earn points.' : undefined} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((r) => <ReviewCard key={r.id} r={r} policy={p} checking={!mine} />)}</View>}
      />
    </Screen>
  );
}
