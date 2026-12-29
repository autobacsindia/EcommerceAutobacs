/**
 * Service ratings (RV web: /team/sales-ratings), read only: each salesperson's
 * customer rating for one India-time month. GET /order-ratings/panel/monthly —
 * the admin sees everyone, the GTM head their team (the server decides). The
 * averages and counts are the server's.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { ApiError, errorMessage, salesApi } from '../src/api';
import { formatMonth, istDate, shiftMonth } from '../src/lib/dates';
import { RATINGS_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, ComingSoon, ErrorState, Li, Screen, T } from '../src/ui';
import { Empty, ListSkeleton } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';

export default function SalesRatings() {
  const thisMonth = istDate().slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const query = useQuery({ queryKey: [...RATINGS_KEY, month], queryFn: () => salesApi.ratings(month) });
  const pull = usePullRefresh(() => query.refetch());

  return (
    <Screen {...pull}>
      <T kind="small">
        How customers rated our team after delivery, per salesperson. Ratings can be changed for 7 days, then they are locked.
        “To check” = rated from the same internet connection the salesperson made the WhatsApp link on.
      </T>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button label="Earlier" icon="chevron-back-outline" onPress={() => setMonth(shiftMonth(month, -1))} style={{ flex: 1 }} />
        <T kind="bodyBold" style={{ flex: 1.2, textAlign: 'center' }}>{formatMonth(month)}</T>
        <Button label="Later" onPress={() => setMonth(shiftMonth(month, 1))} disabled={month >= thisMonth} style={{ flex: 1 }} />
      </View>
      {query.isPending ? <ListSkeleton rows={3} />
        : query.error && !query.data ? (
          query.error instanceof ApiError && query.error.notAvailable
            ? <ComingSoon what="Service ratings" />
            : <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
        ) : query.data.rows.length === 0 ? <Empty icon="star-outline" title="No ratings this month yet" />
          : (
            <Card style={{ paddingVertical: 4 }}>
              {query.data.rows.map((r, i) => (
                <Li key={r.salesperson.id} last={i === query.data.rows.length - 1}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T kind="bodyBold">{r.salesperson.name}</T>
                    <T kind="caption">
                      {r.count} rating{r.count === 1 ? '' : 's'} · {r.low} with 1–2 stars
                    </T>
                    {r.flagged ? <T kind="small" style={{ color: colors.warn }}>{r.flagged} to check</T> : null}
                  </View>
                  <T kind="h2">★ {r.average.toFixed(2)}</T>
                </Li>
              ))}
            </Card>
          )}
    </Screen>
  );
}
