/**
 * Website orders claimed by GTM — same as RV web /team/order-claims:
 *   GTM seller                send a claim, and see waiting / approved / rejected
 *   Marketing head, admin     approve for a real order, or reject with a reason
 * Who may do what is GET /order-claims/policy; the server re-checks every decision.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, orderClaimsApi } from '../src/api';
import { formatWhen } from '../src/lib/dates';
import { pointsText, type ClaimFilter, type OrderClaim } from '../src/lib/orderClaims';
import { DecideClaim } from '../src/orderClaims/DecideClaim';
import { OrderLines } from '../src/orderClaims/OrderPick';
import { SendClaim } from '../src/orderClaims/SendClaim';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Screen, Segmented, T, type Tone } from '../src/ui';
import { DetailSkeleton, Empty, PagedList } from '../src/ui/kit';
import { CLAIMS_KEY } from '../src/work/keys';

const TONE: Record<OrderClaim['status'], Tone> = { waiting: 'warn', approved: 'ok', rejected: 'bad' };
const LABEL: Record<OrderClaim['status'], string> = { waiting: 'Waiting for approval', approved: 'Approved', rejected: 'Rejected' };

function ClaimCard({ c, deciding, onDone }: { c: OrderClaim; deciding: boolean; onDone: (m: string) => void }) {
  const [open, setOpen] = useState(false);
  const typed = [c.customerName, c.customerPhone, c.customerEmail].filter(Boolean).join(' · ');
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Chip label={LABEL[c.status]} tone={TONE[c.status]} />
        {c.status === 'approved' && c.points !== null ? <Chip label={pointsText(c.points)} tone="ok" /> : null}
      </View>
      {typed ? <T kind="bodyBold">{typed}</T> : null}
      <T kind="caption">{[deciding ? c.submittedBy.name : '', formatWhen(c.createdAt)].filter(Boolean).join(' · ')}</T>
      {c.orderRef && !c.order ? <T kind="small">Order ID given: {c.orderRef} (not matched)</T> : null}
      {c.note ? <T kind="small">{c.note}</T> : null}
      {c.order && !open ? (
        <OrderLines order={c.order}>
          {c.status === 'waiting' && c.order.block ? <T kind="caption" style={{ color: colors.warn }}>{c.order.block.text}</T> : null}
        </OrderLines>
      ) : null}
      {c.status === 'waiting' && c.alsoClaimedBy?.length ? <T kind="small" style={{ color: colors.warn }}>Also claimed by {c.alsoClaimedBy.join(', ')}.</T> : null}
      {c.movedTo ? <T kind="small" style={{ color: colors.warn }}>This order was later moved to {c.movedTo}.</T> : null}
      {c.status === 'approved' && c.points === null ? <T kind="small">Points will show after the payment check.</T> : null}
      {c.status === 'rejected' ? <T kind="small" style={{ color: colors.bad }}>Reason: {c.reason}</T> : null}
      {deciding && c.status === 'waiting' ? (
        <>
          {open ? <DecideClaim claim={c} onDone={onDone} /> : null}
          <Button label={open ? 'Close' : 'Check'} variant={open ? 'ghost' : 'primary'} onPress={() => setOpen((v) => !v)} />
        </>
      ) : null}
    </Card>
  );
}

export default function OrderClaims() {
  const qc = useQueryClient();
  const policy = useQuery({ queryKey: [...CLAIMS_KEY, 'policy'], queryFn: () => orderClaimsApi.policy(), staleTime: 10 * 60_000 });
  const deciding = policy.data?.canDecide === true;
  const [chosen, setStatus] = useState<ClaimFilter | null>(null);
  const status: ClaimFilter = chosen ?? (deciding ? 'waiting' : 'all');
  const [done, setDone] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const list = useInfiniteQuery({
    queryKey: [...CLAIMS_KEY, 'list', deciding ? 'all' : 'mine', status],
    queryFn: ({ pageParam }) => orderClaimsApi.list({ mine: !deciding, status, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: !!policy.data,
  });

  if (policy.isPending) return <DetailSkeleton />;
  if (policy.error && !policy.data) return <ErrorState message={errorMessage(policy.error)} onRetry={() => void policy.refetch()} />;

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: CLAIMS_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: deciding ? 'Claimed website orders' : 'Claim a website order' }} />
      <T kind="small">
        {deciding
          ? 'A salesperson handled these website orders by phone. Approve one to credit them, or reject it with a reason.'
          : 'A customer called you about a website order? Add it here. When the marketing head approves it, you get its Roav Points.'}
      </T>
      {policy.data.canSubmit ? <SendClaim /> : null}
      {done ? <T kind="small" style={{ color: colors.green }}>{done}</T> : null}
      <Segmented
        value={status}
        onChange={(v) => { setStatus(v); setDone(''); }}
        options={[{ value: 'waiting', label: 'Waiting' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }, { value: 'all', label: 'All' }]}
      />
      <PagedList
        query={list}
        what="claims"
        rowsOf={(p) => p.claims}
        empty={<Empty icon="receipt-outline" title={deciding && status === 'waiting' ? 'Nothing waiting' : 'No claims here'} />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((c) => <ClaimCard key={c.id} c={c} deciding={deciding} onDone={setDone} />)}</View>}
      />
    </Screen>
  );
}
