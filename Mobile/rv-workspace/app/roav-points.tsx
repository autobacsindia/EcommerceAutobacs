/**
 * My Roav Points (GET /incentives/me, /incentives/me/orders) — GTM, read only,
 * the same as RV web's "My Roav Points": this month's points, slab, payout and
 * how far the next slab is, the team's points (/incentives/team/points), the returns and
 * rating checks, ratings, Google review bonus (src/sales/MyPoints.tsx), then the orders
 * that earned them, each opening to its lines. Every number is the server's; months step
 * back and forward.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, teamsApi } from '../src/api';
import { formatMonth, istMonth, shiftMonth } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { orderRows, pts } from '../src/lib/roavMine';
import { salesText } from '../src/lib/salesActivity';
import { MonthTotals, PointsChecks, PointsOrder, Ratings, ReviewBonus } from '../src/sales/MyPoints';
import { ROAV_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Li, Screen, T } from '../src/ui';
import { Bone, Empty, ListSkeleton } from '../src/ui/kit';
import { FeatureScreen } from '../src/featureFlags';

const STATUS: Record<string, string> = { open: 'Month open — can still change', locked: 'Locked — being checked', approved: 'Approved' };

/** The whole team's points, levels and sales for the month. The server sends no customers and no payouts. */
function TeamPoints({ month }: { month: string }) {
  const q = useQuery({ queryKey: [...ROAV_KEY, 'team', month], queryFn: () => teamsApi.teamPoints(month) });
  const d = q.data;
  if (q.error && !d) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  if (!d) return <Card><Bone width="60%" /></Card>;
  return (
    <Card style={{ gap: spacing.sm }}>
      {d.people.length === 0 ? <T kind="small">No active GTM members.</T> : (
        <View>
          {d.people.map((p, i) => (
            <Li key={`${p.name}-${i}`} last={false}>
              <View style={{ flex: 1, gap: 2 }}>
                <T kind="bodyBold">{p.name}{p.isMe ? ' (you)' : ''}</T>
                <T kind="caption">{p.level ? `${p.role} · ${p.level}` : p.role}</T>
                {p.sales !== undefined ? <T kind="small">{salesText(p.sales, p.salesValue ?? 0)}</T> : null}
              </View>
              <T kind="bodyBold" style={p.isMe ? { color: colors.green } : undefined}>{p.points}</T>
            </Li>
          ))}
          <Li last>
            <View style={{ flex: 1, gap: 2 }}>
              <T kind="bodyBold">Team total</T>
              {d.totalSales !== undefined ? <T kind="small">{salesText(d.totalSales, d.totalSalesValue ?? 0)}</T> : null}
            </View>
            <T kind="bodyBold">{d.totalPoints}</T>
          </Li>
        </View>
      )}
      <T kind="caption">Points after return and rating multipliers{d.status === 'open' ? '. They can still change until the month closes' : ''}. A sale is a paid order, on the day it was paid. People who have left the team are not in this list.</T>
    </Card>
  );
}

function RoavPointsContent() {
  const qc = useQueryClient();
  const now = istMonth();
  const [month, setMonth] = useState(now);
  const [refreshing, setRefreshing] = useState(false);
  const sum = useQuery({ queryKey: [...ROAV_KEY, 'me', month], queryFn: () => teamsApi.roavPoints(month) });
  const orders = useInfiniteQuery({
    queryKey: [...ROAV_KEY, 'orders', month],
    queryFn: ({ pageParam }) => teamsApi.roavOrders(month, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const s = sum.data;
  const rows = orderRows(orders.data?.pages ?? []);
  const progress = s?.next ? Math.max(0, Math.min(1, s.points / s.next.minPoints)) : 1;

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: ROAV_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'My Roav Points' }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button label="‹" onPress={() => setMonth(shiftMonth(month, -1))} style={{ width: 48 }} />
        <T kind="h2" style={{ flex: 1, textAlign: 'center' }}>{formatMonth(month)}</T>
        <Button label="›" onPress={() => setMonth(shiftMonth(month, 1))} disabled={month >= now} style={{ width: 48 }} />
      </View>

      {sum.error && !s ? (
        <ErrorState message={errorMessage(sum.error)} onRetry={() => void sum.refetch()} />
      ) : (
        <Card style={{ gap: spacing.sm }}>
          {sum.isPending || !s ? (
            <>
              <Bone width={120} height={32} />
              <Bone width="60%" />
            </>
          ) : (
            <>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
                <View>
                  <T kind="caption">Points</T>
                  <T kind="h1" style={{ color: colors.green }}>{s.points}</T>
                  {s.statement && s.statement.finalPoints !== s.statement.ledgerPoints ? <T kind="caption">{pts(s.statement.ledgerPoints)} before multipliers</T> : null}
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <T kind="caption">Payout</T>
                  <T kind="h2">{rupees(s.payout)}</T>
                </View>
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                <Chip label={s.slab ? `${s.slab} slab` : 'No slab yet'} tone={s.slab ? 'ok' : 'grey'} />
                <Chip label={STATUS[s.status] ?? s.status} tone={s.status === 'approved' ? 'ok' : 'info'} />
              </View>
              {s.next ? (
                <View style={{ gap: 4 }}>
                  <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.line, overflow: 'hidden' }}>
                    <View style={{ width: `${progress * 100}%`, height: 8, backgroundColor: colors.green }} />
                  </View>
                  <T kind="caption">{s.next.pointsToGo} more points to {s.next.name}</T>
                </View>
              ) : null}
              {s.bonusOrders != null && s.policy ? (
                <T kind="caption">Paid order bonus: {s.bonusOrders} order{s.bonusOrders === 1 ? '' : 's'}, {s.policy.perOrderBonus} points each, for orders from {rupees(s.policy.perOrderBonusMinValue)} before GST.</T>
              ) : null}
            </>
          )}
        </Card>
      )}
      {s ? <PointsChecks data={s} /> : null}

      <T kind="label">GTM team points and sales</T>
      <TeamPoints month={month} />

      {s ? <Ratings data={s} month={month} /> : null}
      <ReviewBonus month={month} />

      <T kind="label">Orders this month</T>
      <MonthTotals month={month} />
      {orders.isPending ? <ListSkeleton /> : null}
      {orders.error ? <ErrorState message={errorMessage(orders.error)} onRetry={() => void orders.refetch()} /> : null}
      {orders.data && !rows.length ? <Empty icon="trophy-outline" title="No points yet this month" hint="Points come in once a paid order's payment is verified." /> : null}
      {rows.map((r) => <PointsOrder key={`${r.kind}-${r.o.order}`} row={r} month={month} />)}
      {rows.length ? <T kind="caption">Points per order are before the month’s return and rating multipliers. Tap an order to see each line.</T> : null}
      {orders.hasNextPage ? <Button label="Show more" onPress={() => void orders.fetchNextPage()} loading={orders.isFetchingNextPage} /> : null}
    </Screen>
  );
}

/** Feature switch "Roav points" (Developer head, staff panel → Feature switches). */
export default function RoavPoints() {
  return <FeatureScreen feature="roav-points" name="Roav points"><RoavPointsContent /></FeatureScreen>;
}
