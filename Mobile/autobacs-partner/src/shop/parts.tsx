/** Pieces the Carkart screens share. */
import type { ReactNode } from 'react';
import { ActivityIndicator, View, type StyleProp, type ViewStyle } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage } from '../api';
import { formatPaise } from '../lib/money';
import { colors, radius, spacing, themed } from '../theme';
import { Button, EmptyState, ErrorState, T } from '../ui';
import { shopClosed } from './rules';
import type { Break, OrderLine, Shipping } from './types';
import type { Label, Tone } from './words';
import { Pressable } from '../ui/selectable';

const toneOf = (t: Tone) => ({
  good: { fg: colors.green, bg: colors.greenSoft }, wait: { fg: colors.gold, bg: colors.goldSoft }, bad: { fg: colors.red, bg: colors.redSoft }, plain: { fg: colors.ink2, bg: colors.page },
})[t];

export function Pill({ label }: { label: Label }) {
  const c = toneOf(label.tone);
  return <View style={[styles.pill, { backgroundColor: c.bg }]}><T kind="caption" style={{ color: c.fg }}>{label.text}</T></View>;
}

/** Why a shop screen has nothing to show. `one` = it asked for a single thing. */
export function ShopProblem({ error, one, onRetry }: { error: unknown; one?: boolean; onRetry: () => void }) {
  const closed = shopClosed(error as Error, one);
  if (!closed) return <ErrorState message={errorMessage(error)} onRetry={onRetry} />;
  return <EmptyState icon="storefront-outline" title={closed.title} body={closed.body} action={<Button label="Check again" icon="refresh" variant="outline" onPress={onRetry} />} />;
}

export function Thumb({ uri, size = 64 }: { uri: string | null; size?: number }) {
  return (
    <View style={[styles.thumb, { width: size, height: size }]}>
      {uri ? <Image source={{ uri }} style={{ width: size, height: size }} contentFit="contain" /> : <Ionicons name="cube-outline" size={Math.round(size * 0.4)} color={colors.steel} />}
    </View>
  );
}

/** Tap a card to open something. */
export function RowCard({ onPress, label, children, style }: { onPress: () => void; label: string; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.card, style, pressed && { opacity: 0.9 }]} accessibilityRole="button" accessibilityLabel={label}>
      {children}
    </Pressable>
  );
}

export function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.line}>
      <T kind={strong ? 'bodyBold' : 'small'}>{label}</T>
      <T kind={strong ? 'bodyBold' : 'body'} style={{ flex: 1, textAlign: 'right' }} selectable>{value}</T>
    </View>
  );
}

/** "10 or more: ₹902.50 each" — the server's price for each quantity. */
export function Breaks({ breaks }: { breaks: Break[] }) {
  return breaks.length ? (
    <View style={{ gap: 2 }}>
      {breaks.map((b) => <T key={b.minQty} kind="small">{`${b.minQty} or more: ${formatPaise(b.pricePaise)} each`}</T>)}
    </View>
  ) : null;
}

/** What was ordered, at the prices on the quote or order. */
export function Lines({ lines }: { lines: OrderLine[] }) {
  return (
    <View style={{ gap: spacing.md }}>
      {lines.map((l, i) => (
        <View key={`${l.productId}:${l.variantId}:${i}`} style={{ flexDirection: 'row', gap: spacing.md }}>
          <Thumb uri={l.image} size={48} />
          <View style={{ flex: 1 }}>
            <T>{l.name}</T>
            {l.model ? <T kind="caption">{l.model}</T> : null}
            <T kind="small">{`${l.quantity} × ${formatPaise(l.unitPricePaise)}`}</T>
          </View>
          <T kind="bodyBold">{formatPaise(l.linePaise)}</T>
        </View>
      ))}
    </View>
  );
}

export const addressText = (a: Shipping) =>
  [a.fullName, a.houseNumber, a.addressLine1, a.addressLine2, a.landmark, [a.city, a.state, a.postalCode].filter(Boolean).join(', '), a.phone].filter(Boolean).join('\n');

/** The foot of a cursor-paged list. */
export function MoreFooter({ loading, failed, onMore }: { loading: boolean; failed: boolean; onMore: () => void }) {
  if (loading) return <ActivityIndicator color={colors.green} style={{ marginVertical: spacing.lg }} />;
  return failed ? <Button label="Load more" variant="ghost" onPress={onMore} /> : null;
}

const styles = themed(() => ({
  pill: { borderRadius: 99, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' },
  thumb: { borderRadius: radius.md, backgroundColor: colors.page, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.md, gap: 4 },
  line: { flexDirection: 'row', gap: spacing.md, paddingVertical: 3 },
}));
