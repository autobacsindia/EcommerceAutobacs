/** "Link an order": the newest paid orders, the same list as the website's. Tap one to add it to the message. */
import { ScrollView, StyleSheet, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../api';
import type { RecentOrder } from '../api/types';
import { keys } from '../state/keys';
import { colors, font, spacing } from '../theme';
import { ErrorState, Loading, T } from '../ui';
import { Sheet } from '../ui/Sheet';
import { Pressable, Text } from '../ui/selectable';

export function OrderPicker({ onPick, onClose }: { onPick: (o: RecentOrder) => void; onClose: () => void }) {
  const q = useQuery({ queryKey: keys.recentOrders, queryFn: () => api.recentOrders(), staleTime: 60_000 });
  return (
    <Sheet title="Link an order" onClose={onClose}>
      <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
        {q.isPending ? (
          <Loading label="Loading recent orders…" />
        ) : q.isError && !q.data ? (
          <View style={{ padding: spacing.lg }}><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></View>
        ) : !q.data?.length ? (
          <T kind="small" style={{ padding: spacing.lg }}>No paid orders yet.</T>
        ) : (
          q.data.map((o) => (
            <Pressable
              key={o.id}
              onPress={() => onPick(o)}
              style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.greenSoft }]}
              accessibilityRole="button"
              accessibilityLabel={`Order ${o.code}, ${o.customer}`}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>{o.code} · {o.customer}</Text>
                <T kind="small">{o.status}</T>
              </View>
              <Text style={styles.total}>₹{o.total.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</Text>
            </Pressable>
          ))
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 10 },
  name: { fontFamily: font.medium, fontSize: 15, color: colors.ink },
  total: { fontFamily: font.bold, fontSize: 14, color: colors.ink2 },
});
