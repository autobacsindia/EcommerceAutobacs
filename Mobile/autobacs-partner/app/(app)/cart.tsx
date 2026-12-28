/**
 * The Carkart cart. The server keeps it and works out every price; a changed
 * quantity shows the old prices greyed until the server has answered.
 */
import { useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { errorMessage } from '../../src/api';
import { useSession } from '../../src/auth/session';
import { formatPaise } from '../../src/lib/money';
import type { CartLine } from '../../src/shop';
import { orderKeys, useCart, useCartBusy, useSetLine } from '../../src/shop/hooks';
import { ShopProblem, Thumb } from '../../src/shop/parts';
import { lineKey, MAX_QTY, readQty } from '../../src/shop/rules';
import { lineProblem, products } from '../../src/shop/words';
import { colors, spacing } from '../../src/theme';
import { Banner, Button, Card, EmptyState, Field, haptic, SkeletonList, T } from '../../src/ui';
import { Pressable } from '../../src/ui/selectable';

const PAUSE_MS = 500;

export default function CartTab() {
  const { account } = useSession();
  const cart = useCart();
  const set = useSetLine();
  const busy = useCartBusy();
  // What is typed but not yet confirmed by the server, per line.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const all = timers.current;
    return () => all.forEach(clearTimeout);
  }, []);

  const drop = (key: string, sent?: string) => setDrafts((d) => {
    if (!(key in d) || (sent !== undefined && d[key] !== sent)) return d; // typed again since
    const { [key]: _gone, ...rest } = d;
    return rest;
  });
  const save = (l: CartLine, quantity: number, sent?: string) =>
    set.mutateAsync({ productId: l.productId, variantId: l.variantId, quantity }).catch(() => {}).then(() => drop(lineKey(l), sent));
  const change = (l: CartLine, text: string) => {
    const key = lineKey(l);
    clearTimeout(timers.current.get(key));
    setDrafts((d) => ({ ...d, [key]: text }));
    const quantity = readQty(text);
    if (quantity !== null) timers.current.set(key, setTimeout(() => void save(l, quantity, text), PAUSE_MS));
  };
  const remove = (l: CartLine) => {
    clearTimeout(timers.current.get(lineKey(l)));
    haptic.light();
    void save(l, 0);
  };

  const c = cart.data;
  const changing = busy || Object.keys(drafts).length > 0;
  const waiting = !!account && orderKeys.waiting(account.id);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <T kind="display" style={{ fontSize: 26, padding: spacing.lg, paddingBottom: spacing.sm }}>Cart</T>
      {cart.isPending ? <SkeletonList thumb /> : !c ? <ShopProblem error={cart.error} onRetry={() => void cart.refetch()} /> : (
        <>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets
            contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md, flexGrow: 1 }}
            refreshControl={<RefreshControl refreshing={cart.isRefetching} onRefresh={() => void cart.refetch()} tintColor={colors.green} />}
          >
            {set.isError ? <Banner tone="error">{errorMessage(set.error)}</Banner> : cart.isError ? <Banner tone="warn">{`Could not refresh. ${errorMessage(cart.error)}`}</Banner> : null}
            {waiting ? (
              <Banner tone="warn" title="Your last order got no answer">
                <T style={{ color: colors.ink2 }}>It may have reached us. Look in your quotes before you order the same things again.</T>
                <Button small variant="outline" label="See my quotes" style={{ marginTop: spacing.sm, alignSelf: 'flex-start' }} onPress={() => router.navigate({ pathname: '/orders', params: { show: 'quotes' } })} />
              </Banner>
            ) : null}
            {c.lines.length ? c.lines.map((l) => {
              const key = lineKey(l);
              return <Row key={key} l={l} text={drafts[key]} changing={changing} onChange={(t) => change(l, t)} onLeave={() => { if (key in drafts && readQty(drafts[key]) === null) drop(key); }} onRemove={() => remove(l)} />;
            }) : (
              <EmptyState icon="cart-outline" title="Your cart is empty" body="Add products from the shop and send them to us as one order." action={<Button label="Open the shop" onPress={() => router.navigate('/shop')} />} />
            )}
          </ScrollView>
          {c.lines.length ? (
            <View style={{ padding: spacing.lg, gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.card }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <T>{products(c.lineCount)}</T>
                <T kind="bodyBold" style={changing ? { opacity: 0.4 } : undefined}>{formatPaise(c.subtotalPaise)}</T>
              </View>
              <T kind="caption">{c.canSend ? 'You pay nothing now. Our sales team sends you a final quote first.' : 'Remove the products marked in red to send the order.'}</T>
              <Button label="Send order" disabled={!c.canSend || changing} onPress={() => router.push('/send-order')} />
            </View>
          ) : null}
        </>
      )}
    </SafeAreaView>
  );
}

function Row({ l, text, changing, onChange, onLeave, onRemove }: { l: CartLine; text: string | undefined; changing: boolean; onChange: (t: string) => void; onLeave: () => void; onRemove: () => void }) {
  const shown = text ?? String(l.quantity);
  const now = readQty(shown) ?? l.quantity;
  const problem = lineProblem(l.state);
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <Thumb uri={l.image} size={56} />
        <Pressable style={{ flex: 1 }} onPress={() => router.push({ pathname: '/shop-item/[id]', params: { id: l.productId } })} accessibilityRole="button" accessibilityLabel={`Open ${l.name}`}>
          <T kind="bodyBold">{l.name}</T>
          {l.model ? <T kind="caption">{l.model}</T> : null}
          {problem ? <T kind="small" style={{ color: colors.red }}>{problem}</T> : l.unitPricePaise !== null ? <T kind="small" style={changing ? { opacity: 0.4 } : undefined}>{`${formatPaise(l.unitPricePaise)} each`}</T> : null}
        </Pressable>
        <Pressable onPress={onRemove} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remove ${l.name}`}>
          <Ionicons name="trash-outline" size={20} color={colors.muted} />
        </Pressable>
      </View>
      {problem ? null : (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Step icon="remove" label={`One less ${l.name}`} disabled={now <= 1} onPress={() => onChange(String(now - 1))} />
            <Field label="" accessibilityLabel={`Quantity of ${l.name}`} value={shown} onChangeText={(t) => onChange(t.replace(/\D/g, ''))} onBlur={onLeave} keyboardType="number-pad" maxLength={5} selectTextOnFocus containerStyle={{ width: 84, marginBottom: 6 }} style={{ textAlign: 'center' }} />
            <Step icon="add" label={`One more ${l.name}`} disabled={now >= MAX_QTY} onPress={() => onChange(String(now + 1))} />
            <T kind="bodyBold" style={[{ flex: 1, textAlign: 'right' }, changing && { opacity: 0.4 }]}>{l.linePaise === null ? '' : formatPaise(l.linePaise)}</T>
          </View>
          {text !== undefined && readQty(text) === null ? <T kind="caption" style={{ color: colors.red }}>Enter a number from 1 to 10,000.</T> : null}
          {l.nextBreak ? <T kind="caption">{`${l.nextBreak.minQty} or more: ${formatPaise(l.nextBreak.pricePaise)} each`}</T> : null}
        </>
      )}
    </Card>
  );
}

function Step({ icon, label, disabled, onPress }: { icon: 'add' | 'remove'; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}>
      <Ionicons name={icon} size={20} color={colors.green} />
    </Pressable>
  );
}
