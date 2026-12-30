/**
 * The affiliate's referred orders and the "Request payout" button (the website's
 * /account/affiliate). Every amount is the server's, in paise; a payout request
 * only tells our team, who make the transfer. Nothing changes on screen until the
 * server has answered.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { fetchMyCommissions, requestPayout } from '../api/affiliates';
import { rupeesExact } from '../checkout/summary';
import { blockingError, joinPages } from '../net/pages';
import { colors, font, fs, spacing, type } from '../theme';
import { ErrorState, ListSkeleton, PremiumButton, haptic, useToast } from '../ui';
import { Text } from '../ui/selectable';
import { GroupTitle, Panel, Pill } from './AccountParts';
import { commissionStatus, payoutState, type AffiliateView } from './affiliateRules';
import { shortDate } from './format';

const rupees = (paise: number) => rupeesExact(paise / 100);

export function PayoutPanel({ view }: { view: AffiliateView }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { payablePaise, minPayoutPaise, payoutRequestedAt, payoutRequestedBalancePaise } = view.earnings;
  const state = payoutState(view.earnings);

  const ask = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const message = await requestPayout();
      haptic.success();
      toast.show({ message, tone: 'success' });
      await qc.invalidateQueries({ queryKey: ['affiliate-me'] });
    } catch (err) {
      haptic.error();
      setError((err as Error)?.message || 'Could not request a payout. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {state !== 'none' && (
        <Panel style={{ marginTop: spacing.md }}>
          {state === 'below' && (
            <Text style={s.body}>
              We transfer once your confirmed balance reaches {rupees(minPayoutPaise)}.
              {payablePaise > 0 ? ` You're ${rupees(minPayoutPaise - payablePaise)} away.` : ''}
            </Text>
          )}
          {state === 'can-request' && (
            <>
              <Text style={s.body}>You&apos;ve reached the {rupees(minPayoutPaise)} minimum — you can ask us to transfer it.</Text>
              <PremiumButton label={busy ? 'Requesting…' : 'Request payout'} variant="green" onPress={ask} loading={busy} disabled={busy} style={{ marginTop: spacing.md }} full />
            </>
          )}
          {state === 'requested' && (
            <Text style={s.body}>
              Payout requested on {shortDate(payoutRequestedAt)}. We&apos;ll transfer it to your registered account — you don&apos;t need to do anything else.
            </Text>
          )}
          {state === 'stale' && (
            <Text style={s.body}>
              You requested a payout on {shortDate(payoutRequestedAt)}
              {payoutRequestedBalancePaise != null ? ` for ${rupees(payoutRequestedBalancePaise)}` : ''}, but your confirmed balance has since
              fallen to {rupees(payablePaise)} — an order you referred was refunded. Your request still stands: we&apos;ll transfer it once the
              balance is back above {rupees(minPayoutPaise)}.
            </Text>
          )}
          {!!error && <Text style={s.error} accessibilityLiveRegion="polite">{error}</Text>}
        </Panel>
      )}
      {payablePaise < 0 && (
        <Text style={s.small}>
          An order you referred was refunded after it had been paid out, so this amount is carried against your next earnings. Nothing is owed by you directly.
        </Text>
      )}
    </>
  );
}

export function ReferredOrders() {
  const q = useInfiniteQuery({
    // Under 'affiliate-me' so pulling down and a payout request refresh it too.
    queryKey: ['affiliate-me', 'commissions'],
    queryFn: ({ pageParam, signal }) => fetchMyCommissions(pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = joinPages((q.data?.pages ?? []).map((p) => p.commissions), (c) => c.id);

  return (
    <>
      <GroupTitle>REFERRED ORDERS</GroupTitle>
      {q.isPending ? <ListSkeleton rows={3} /> : blockingError(q) ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : !rows.length ? (
        <Panel><Text style={s.body}>No referred orders yet. Share your link to get started.</Text></Panel>
      ) : (
        <Panel>
          {rows.map((c, i) => {
            const st = commissionStatus(c.status);
            return (
              <View key={c.id} style={[s.row, i > 0 && s.line]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={s.date}>{shortDate(c.createdAt)}</Text>
                  <Text style={s.sub}>Order value: {c.orderTotal == null ? 'not available' : rupeesExact(c.orderTotal)}</Text>
                  <Text style={s.sub}>{c.status === 'pending' && c.maturesAt ? `Confirms ${shortDate(c.maturesAt)}` : st.hint}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 6 }}>
                  <Text style={[s.amount, c.amountPaise < 0 && { color: colors.red }]}>{rupees(c.amountPaise)}</Text>
                  {/* The box keeps the pill at the right edge, under the amount. */}
                  <View><Pill text={st.label} tone={st.tone} /></View>
                </View>
              </View>
            );
          })}
          {q.hasNextPage && (
            <PremiumButton
              label={q.isFetchNextPageError ? 'Could not load more. Try again' : 'Older'}
              variant="outline"
              size="sm"
              onPress={() => q.fetchNextPage()}
              loading={q.isFetchingNextPage}
              disabled={q.isFetchingNextPage}
              style={{ marginTop: spacing.md }}
              full
            />
          )}
        </Panel>
      )}
    </>
  );
}

const s = StyleSheet.create({
  body: { ...type.body, color: colors.ink2 },
  small: { ...type.small, color: colors.muted, marginTop: spacing.md },
  error: { ...type.small, color: colors.red, marginTop: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.md },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  date: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  sub: { ...type.small, color: colors.muted },
  amount: { fontFamily: font.bold, fontSize: fs(15), color: colors.ink },
});
