/** Home for buying from Carkart: what needs the buyer now, and the way into the shop. */
import { View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useFeatureFlags } from '../featureFlags';
import { formatPaise } from '../lib/money';
import { colors, spacing } from '../theme';
import { Button, Card, FadeIn, SkeletonList, T, type IconName } from '../ui';
import { useCart, useOrders, useQuotes } from './hooks';
import { askSales } from './open';
import { RowCard, ShopProblem } from './parts';
import { products } from './words';

export function BuyerHome() {
  const flags = useFeatureFlags();
  const cart = useCart();
  const quotes = useQuotes();
  const orders = useOrders();
  const expenses = flags?.expenses !== false
    ? <Button label="My expenses" icon="receipt-outline" variant="ghost" onPress={() => router.push('/expenses')} />
    : null;
  if (quotes.isPending || orders.isPending) return <SkeletonList rows={3} style={{ paddingHorizontal: 0 }} />;
  const error = quotes.data ? (orders.data ? null : orders.error) : quotes.error;
  if (error) {
    return <View>
      <ShopProblem error={error} onRetry={() => { void quotes.refetch(); void orders.refetch(); void cart.refetch(); }} />
      {expenses}
    </View>;
  }
  const ready = (quotes.data?.pages[0]?.quotes ?? []).filter((q) => q.canAccept);
  const unpaid = (orders.data?.pages[0]?.orders ?? []).filter((o) => o.status === 'awaiting_payment');
  const inCart = cart.data?.lineCount ?? 0;

  return (
    <View style={{ gap: spacing.md }}>
      <FadeIn index={0} style={{ gap: spacing.md }}>
        {ready.map((q) => (
          <Todo key={q.id} icon="document-text-outline" title={`Quote ${q.number} is ready`} sub={`${formatPaise(q.totalPaise)}. Check it and accept.`}
            onPress={() => router.push({ pathname: '/quote/[id]', params: { id: q.id } })} />
        ))}
        {unpaid.map((o) => (
          <Todo key={o.id} icon="wallet-outline" title={`Order ${o.number} is waiting for payment`} sub={`Order total ${formatPaise(o.totalPaise)}. See how to pay.`}
            onPress={() => router.push({ pathname: '/order/[id]', params: { id: o.id } })} />
        ))}
        {inCart ? <Todo icon="cart-outline" title={`${products(inCart)} in your cart`} sub="Send the order when it is complete." onPress={() => router.navigate('/cart')} /> : null}
      </FadeIn>
      <FadeIn index={1}>
        <Card style={{ gap: spacing.sm }}>
          <T kind="label">Buy from Carkart</T>
          <T>Car parts in bulk at trade prices, packed and shipped by Autobacs.</T>
          <Button label="Open the shop" icon="storefront-outline" onPress={() => router.navigate('/shop')} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button small label="My quotes" variant="outline" style={{ flex: 1 }} onPress={() => router.navigate({ pathname: '/orders', params: { show: 'quotes' } })} />
            <Button small label="My orders" variant="outline" style={{ flex: 1 }} onPress={() => router.navigate({ pathname: '/orders', params: { show: 'orders' } })} />
          </View>
        </Card>
      </FadeIn>
      <Button label="Ask our sales team" icon="chatbubble-outline" variant="ghost" onPress={() => void askSales('Hello, I have a question about Carkart: ')} />
      {expenses}
    </View>
  );
}

function Todo({ icon, title, sub, onPress }: { icon: IconName; title: string; sub: string; onPress: () => void }) {
  return (
    <RowCard onPress={onPress} label={title} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
      <Ionicons name={icon} size={22} color={colors.green} />
      <View style={{ flex: 1 }}>
        <T kind="bodyBold">{title}</T>
        <T kind="small">{sub}</T>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </RowCard>
  );
}
