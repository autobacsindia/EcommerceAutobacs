/** Orders linked to a message: tap opens the order in RV Workspace, or on the website when that app is not on the phone. */
import { Alert, Linking, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { API_URL } from '../api';
import type { OrderRef, Person } from '../api/types';
import { useMe } from '../auth/session';
import { webOrderUrl, workspaceOrderUrl } from '../lib/orderLinks';
import { keys } from '../state/keys';
import { colors, font, radius } from '../theme';
import { Pressable, Text } from '../ui/selectable';

export function OrderChips({ refs, onLongPress, disabled }: { refs: OrderRef[]; onLongPress?: () => void; disabled?: boolean }) {
  const { userId } = useMe();
  const qc = useQueryClient();
  const open = async (r: OrderRef) => {
    const isAdmin = qc.getQueryData<Person[]>(keys.people)?.find((p) => p.id === userId)?.role === 'admin';
    const web = webOrderUrl(API_URL, r.id, isAdmin);
    try {
      await Linking.openURL(workspaceOrderUrl(r.id));
    } catch {
      try {
        if (!web) throw new Error('no website');
        await Linking.openURL(web);
      } catch {
        Alert.alert('Could not open the order', `Open order ${r.code} in RV Workspace or on the RV website.`);
      }
    }
  };
  return (
    <View style={styles.wrap}>
      {refs.map((r) => (
        <Pressable
          key={r.id}
          onPress={() => void open(r)}
          onLongPress={onLongPress}
          disabled={disabled}
          style={({ pressed }) => [styles.chip, pressed && { opacity: 0.7 }]}
          accessibilityRole="button"
          accessibilityLabel={`Order ${r.code}. Open the order`}
        >
          <Ionicons name="cube-outline" size={20} color={colors.info} />
          <View style={{ flexShrink: 1 }}>
            <Text style={styles.code} numberOfLines={1}>Order {r.code}</Text>
            <Text style={styles.hint}>Open the order</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.muted} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 4, marginTop: 4, marginBottom: 2, alignItems: 'flex-start' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 190, maxWidth: '100%', padding: 8, borderRadius: radius.sm, backgroundColor: colors.tint },
  code: { fontFamily: font.bold, fontSize: 14, color: colors.ink },
  hint: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
});
