/**
 * Price corrections waiting for approval, across orders (RV web's Approvals tab):
 * money to send back on an order the customer keeps. GET /staff/price-corrections?
 * tab=approval, paged by the server's cursor. Approve and Reject are the order page's
 * own actions (src/orders/PriceCorrections.tsx); the server decides who may.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { orderMoneyApi } from '../src/api';
import { rupees } from '../src/lib/format';
import { QueuedCorrection } from '../src/orders/PriceCorrections';
import { CORRECTION_QUEUE_KEY } from '../src/work/keys';
import { spacing } from '../src/theme';
import { Button, Card, Screen, T } from '../src/ui';
import { Empty, PagedList } from '../src/ui/kit';

export default function PriceCorrectionsScreen() {
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const query = useInfiniteQuery({
    queryKey: CORRECTION_QUEUE_KEY,
    queryFn: ({ pageParam }) => orderMoneyApi.correctionQueue(pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: CORRECTION_QUEUE_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Price corrections' }} />
      <PagedList
        query={query}
        what="Price corrections"
        rowsOf={(p) => p.rows}
        empty={<Empty title="Nothing waiting" hint="Money to send back on a live order comes here for approval." />}
        render={(rows) => (
          <View style={{ gap: spacing.sm }}>
            {rows.map((o) => (
              <Card key={o.orderId} style={{ gap: spacing.md }}>
                <T kind="small">{[o.customerName, `Order total ${rupees(o.orderTotal)}`].filter(Boolean).join(' · ')}</T>
                {o.corrections.map((c) => <QueuedCorrection key={c.id} orderId={o.orderId} customer={o.customerName || 'the customer'} c={c} />)}
                <Button label="Open the order" icon="open-outline" onPress={() => router.push({ pathname: '/orders/[id]', params: { id: o.orderId, list: 'processing' } })} />
              </Card>
            ))}
          </View>
        )}
      />
    </Screen>
  );
}
