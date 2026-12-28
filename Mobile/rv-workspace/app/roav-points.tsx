/**
 * My Roav Points (GET /incentives/me, /incentives/me/orders) — GTM, read only,
 * the same as RV web's "My Roav Points": this month's points, slab, payout and
 * how far the next slab is, the team's points (/incentives/team/points), then the orders that earned them. Every number is
 * the server's; months step back and forward.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, teamsApi } from '../src/api';
import { formatMonth, formatWhen, istMonth, shiftMonth } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { salesText } from '../src/lib/salesActivity';
import { ROAV_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Li, Screen, T } from '../src/ui';
import { Bone, Empty, PagedList } from '../src/ui/kit';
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
            </>
          )}
        </Card>
      )}

      <T kind="label">GTM team points and sales</T>
      <TeamPoints month={month} />

      <T kind="label">Orders this month</T>
      <PagedList
        query={orders}
        what="Roav Points"
        rowsOf={(p) => p.orders}
        empty={<Empty icon="trophy-outline" title="No points yet this month" hint="Points come in as your orders are delivered." />}
        render={(rows) => (
          <Card style={{ paddingVertical: 4 }}>
            {rows.map((o, i) => (
              <Li key={`${o.orderNumber}-${i}`} last={i === rows.length - 1}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T kind="bodyBold">{o.orderNumber} · {o.customerName}</T>
                  <T kind="caption">{[formatWhen(o.date), `${rupees(o.valueExGst)} before GST`, o.isB2B ? 'B2B' : null].filter(Boolean).join(' · ')}</T>
                </View>
                <T kind="bodyBold" style={{ color: o.points < 0 ? colors.bad : colors.green }}>{o.points > 0 ? `+${o.points}` : o.points}</T>
              </Li>
            ))}
          </Card>
        )}
      />
    </Screen>
  );
}

/** Feature switch "Roav points" (Developer head, staff panel → Feature switches). */
export default function RoavPoints() {
  return <FeatureScreen feature="roav-points" name="Roav points"><RoavPointsContent /></FeatureScreen>;
}
