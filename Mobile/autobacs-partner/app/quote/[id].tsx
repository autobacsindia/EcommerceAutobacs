/**
 * One quote. Accept sends the version ON SCREEN, so the buyer can only accept the
 * prices they are looking at; if sales changed it meanwhile the server refuses.
 */
import { useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../../src/api';
import { confirm } from '../../src/lib/dialog';
import { formatPaise } from '../../src/lib/money';
import { shop, type Quote } from '../../src/shop';
import { retryShop, shopKeys } from '../../src/shop/hooks';
import { askSales } from '../../src/shop/open';
import { addressText, Line, Lines, Pill, ShopProblem } from '../../src/shop/parts';
import { outcomeUnknown, single } from '../../src/shop/rules';
import { dayLabel, quoteLabel } from '../../src/shop/words';
import { colors, spacing } from '../../src/theme';
import { Banner, Button, Card, Divider, haptic, Loading, T } from '../../src/ui';

export default function QuoteScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: shopKeys.quote(id), queryFn: () => shop.quote(id), retry: retryShop, refetchOnWindowFocus: 'always',
    // Waiting for sales: look again now and then while the screen is open.
    refetchInterval: ({ state }) => (state.data?.state === 'requested' || state.data?.state === 'updating' ? 30_000 : false),
  });
  const once = useRef(single());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  if (q.isPending) return <Loading />;
  if (!q.data) return <ShopProblem one error={q.error} onRetry={() => void q.refetch()} />;
  const x = q.data;
  const label = quoteLabel(x.state);

  const accept = (shown: Quote) => once.current(async () => {
    const yes = await confirm({ title: `Accept ${formatPaise(shown.totalPaise)}?`, message: `Quote ${shown.number}. We place the order and show you how to pay.`, ok: 'Accept' });
    if (!yes) return;
    setProblem('');
    setBusy(true);
    try {
      const r = await shop.accept(shown.id, shown.version);
      haptic.success();
      qc.setQueryData(shopKeys.quote(shown.id), r.quote);
      void qc.invalidateQueries({ queryKey: shopKeys.quotes });
      void qc.invalidateQueries({ queryKey: shopKeys.orders });
      router.replace({ pathname: '/order/[id]', params: { id: r.orderId } });
    } catch (e) {
      haptic.error();
      const changed = (e as { code?: string }).code === 'QUOTE_CHANGED';
      setProblem(outcomeUnknown(e as Error) ? 'We did not get an answer, so we do not know yet if it was accepted. Try again: it will not be ordered twice.' : changed ? 'Our sales team changed this quote. Check it again before you accept.' : errorMessage(e));
      // Show what the quote is now, not what it was.
      await q.refetch();
      void qc.invalidateQueries({ queryKey: shopKeys.quotes });
    } finally {
      setBusy(false);
    }
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['bottom']}>
      <Stack.Screen options={{ title: x.number }} />
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }} refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} tintColor={colors.green} />}>
        <Pill label={label} />
        {label.hint ? <T>{label.hint}</T> : null}
        {problem ? <Banner tone="error">{problem}</Banner> : q.isError ? <Banner tone="warn">{`Could not refresh. ${errorMessage(q.error)}`}</Banner> : null}
        <Card>
          <Line label="Order sent on" value={dayLabel(x.requestedAt)} />
          {x.sharedAt ? <Line label="Quote sent on" value={dayLabel(x.sharedAt)} /> : null}
          {x.validUntil ? <Line label="Valid until" value={dayLabel(x.validUntil)} /> : null}
          {x.version > 1 ? <Line label="Version" value={String(x.version)} /> : null}
        </Card>
        <Card>
          <Lines lines={x.lines} />
          <Divider />
          <Line strong label={x.isEstimate ? 'Total for now' : 'Total'} value={formatPaise(x.totalPaise)} />
        </Card>
        <Card style={{ gap: 4 }}>
          <T kind="label">Deliver to</T>
          <T>{addressText(x.shippingAddress)}</T>
        </Card>
        {x.note ? <Card style={{ gap: 4 }}><T kind="label">Your note</T><T>{x.note}</T></Card> : null}
        <Button label="Ask about this quote" icon="chatbubble-outline" variant="ghost" onPress={() => void askSales(`Hello, about quote ${x.number}: `)} />
      </ScrollView>
      {x.canAccept || x.orderId ? (
        <View style={{ padding: spacing.lg, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.card }}>
          {x.orderId ? <Button label="Open the order" onPress={() => router.replace({ pathname: '/order/[id]', params: { id: x.orderId ?? '' } })} />
            : <Button label={`Accept ${formatPaise(x.totalPaise)}`} loading={busy} disabled={q.isRefetching} onPress={() => void accept(x)} />}
        </View>
      ) : null}
    </SafeAreaView>
  );
}
