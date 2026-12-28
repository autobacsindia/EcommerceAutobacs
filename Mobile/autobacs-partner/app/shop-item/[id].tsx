/** One Carkart product: models, this buyer's prices by quantity, stock, and the cart button. */
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../../src/api';
import { formatPaise } from '../../src/lib/money';
import { shop, type CartLine, type ShopModel, type ShopProductDetail } from '../../src/shop';
import { retryShop, shopKeys, useCart, useCartBusy, useSetLine } from '../../src/shop/hooks';
import { askSales } from '../../src/shop/open';
import { Breaks, Line, Pill, ShopProblem, Thumb } from '../../src/shop/parts';
import { inCart, readQty } from '../../src/shop/rules';
import { stockLabel } from '../../src/shop/words';
import { colors, radius, spacing, themed } from '../../src/theme';
import { Banner, Button, Card, Field, Loading, Screen, T } from '../../src/ui';
import { Pressable } from '../../src/ui/selectable';

export default function ShopItem() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useQuery({ queryKey: shopKeys.product(id), queryFn: () => shop.product(id), retry: retryShop });
  if (q.isPending) return <Loading />;
  if (!q.data) return <ShopProblem one error={q.error} onRetry={() => void q.refetch()} />;
  return <Detail p={q.data} />;
}

function Detail({ p }: { p: ShopProductDetail }) {
  const cart = useCart();
  const [modelId, setModelId] = useState(p.models.length === 1 ? p.models[0].id : null);
  const model = p.models.find((m) => m.id === modelId) ?? null;
  const sold = p.models.length ? model : p;
  const line = inCart(cart.data, p.id, model?.id ?? null);
  const images = p.images.length ? p.images : p.image ? [p.image] : [];

  return (
    <Screen
      footer={!sold ? <Button label="Choose a model" disabled onPress={() => {}} />
        : sold.askForPrice || sold.pricePaise === null ? <Button label="Ask for price" icon="chatbubble-outline" onPress={() => void askSales(`Hello, what is the trade price for ${p.name}${model ? `, ${model.name}` : ''}${sold.sku ? ` (${sold.sku})` : ''}? Quantity: `)} />
          // Another model, or a new quantity from the server, starts the box again.
          : <Buy key={`${model?.id}:${line?.quantity ?? 0}`} p={p} model={model} out={sold.availability === 'out'} line={line} ready={!!cart.data} />}
    >
      <Stack.Screen options={{ title: p.name }} />
      {images.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
          {images.map((uri) => <Thumb key={uri} uri={uri} size={220} />)}
        </ScrollView>
      ) : <View style={{ alignItems: 'center' }}><Thumb uri={images[0] ?? null} size={220} /></View>}
      <View style={{ gap: spacing.sm, marginVertical: spacing.lg }}>
        <T kind="caption">{[p.brand, sold?.sku || p.sku].filter(Boolean).join(' · ')}</T>
        <T kind="h1">{p.name}</T>
        {sold ? <Pill label={stockLabel(sold.availability)} /> : null}
        {sold ? (
          <>
            <T kind="h1" style={{ color: colors.green }}>{sold.askForPrice || sold.pricePaise === null ? 'Ask for price' : `${formatPaise(sold.pricePaise)} each`}</T>
            <Breaks breaks={sold.breaks} />
          </>
        ) : p.fromPricePaise !== null ? <T kind="h1" style={{ color: colors.green }}>{`From ${formatPaise(p.fromPricePaise)}`}</T> : null}
        {p.summary ? <T>{p.summary}</T> : null}
      </View>

      {p.models.length ? (
        <Card style={{ gap: spacing.sm, marginBottom: spacing.lg }}>
          <T kind="label">Choose a model</T>
          {p.models.map((m) => <ModelRow key={m.id} m={m} on={m.id === modelId} onPress={() => setModelId(m.id)} />)}
        </Card>
      ) : null}
      {p.fits.length ? (
        <Card style={{ gap: 4, marginBottom: spacing.lg }}>
          <T kind="label">Fits</T>
          {p.fits.map((f) => <T key={f.id}>{[f.make, f.model, f.years && `(${f.years})`].filter(Boolean).join(' ')}</T>)}
        </Card>
      ) : null}
      {p.specifications.length ? (
        <Card style={{ marginBottom: spacing.lg }}>
          <T kind="label">Details</T>
          {p.specifications.map((s, i) => <Line key={i} label={s.name} value={s.value} />)}
        </Card>
      ) : null}
      {p.inTheBox.length ? (
        <Card style={{ gap: 4 }}>
          <T kind="label">In the box</T>
          {p.inTheBox.map((s, i) => <T key={i}>{s}</T>)}
        </Card>
      ) : null}
    </Screen>
  );
}

function ModelRow({ m, on, onPress }: { m: ShopModel; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={m.name} style={[styles.model, on && { borderColor: colors.green, backgroundColor: colors.greenSoft }]}>
      <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? colors.green : colors.muted} />
      <View style={{ flex: 1 }}>
        <T kind="bodyBold">{m.name}</T>
        <T kind="small">{m.askForPrice || m.pricePaise === null ? 'Ask for price' : `${formatPaise(m.pricePaise)} each`}</T>
      </View>
      <Pill label={stockLabel(m.availability)} />
    </Pressable>
  );
}

function Buy({ p, model, out, line, ready }: { p: ShopProductDetail; model: ShopModel | null; out: boolean; line: CartLine | undefined; ready: boolean }) {
  const set = useSetLine();
  const busy = useCartBusy();
  const [text, setText] = useState(String(line?.quantity ?? 1));
  const qty = readQty(text);
  if (out && !line) return <Button label="Out of stock" disabled onPress={() => {}} />;
  return (
    <View style={{ gap: spacing.sm }}>
      {set.isError ? <Banner tone="error">{errorMessage(set.error)}</Banner> : null}
      <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'flex-end' }}>
        <Field label="Quantity" value={text} onChangeText={(t) => setText(t.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={5} selectTextOnFocus containerStyle={{ width: 96, marginBottom: 0 }} />
        {line && qty === line.quantity ? (
          <Button label="In your cart. Open it" icon="checkmark" variant="outline" style={{ flex: 1 }} onPress={() => router.navigate('/cart')} />
        ) : (
          <Button label={line ? 'Update cart' : 'Add to cart'} icon="cart-outline" style={{ flex: 1 }} loading={set.isPending} disabled={qty === null || busy || !ready}
            onPress={() => { if (qty !== null) set.mutate({ productId: p.id, variantId: model?.id ?? null, quantity: qty }); }} />
        )}
      </View>
    </View>
  );
}

const styles = themed(() => ({
  model: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: spacing.md },
}));
