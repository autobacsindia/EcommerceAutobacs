import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatWhen } from '../lib/dates';
import { rupees } from '../lib/format';
import type { ClaimOrder } from '../lib/orderClaims';
import { colors, radius, spacing } from '../theme';
import { T } from '../ui';
import { Pressable } from '../ui/selectable';

/** One real order, enough to recognise it. */
export function OrderLines({ order, children }: { order: ClaimOrder; children?: ReactNode }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <T kind="bodyBold">{order.orderNumber} · {rupees(order.totalAmount)}</T>
      <T kind="small">{[order.customer, order.city].filter(Boolean).join(' · ')}</T>
      <T kind="caption">{[formatWhen(order.date), order.items.join(', ')].filter(Boolean).join(' · ')}</T>
      {children}
    </View>
  );
}

/** The same order as a choice (a radio button the whole width). */
export function OrderPick({ order, on, disabled, onPress, children }: {
  order: ClaimOrder; on: boolean; disabled?: boolean; onPress: () => void; children?: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityLabel={`Order ${order.orderNumber}`}
      accessibilityState={{ checked: on, disabled }}
      style={{
        flexDirection: 'row', gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, borderWidth: 1,
        borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card,
      }}
    >
      <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? colors.green : colors.muted} />
      <OrderLines order={order}>{children}</OrderLines>
    </Pressable>
  );
}
