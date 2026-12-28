/** "Ships from / Ships to", in the server's words (shipsFromInfo.ts). Shows nothing when there is nothing to say. */
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, font, fs, spacing, type } from '../theme';
import type { ShipsFromInfo } from './shipsFromInfo';
import { Text } from '../ui/selectable';

export function ShipsFrom({ info, itemNames = {}, style }: {
  info: ShipsFromInfo | null;
  /** Order item id → name, for the per-item list. */
  itemNames?: Record<string, string>;
  style?: StyleProp<ViewStyle>;
}) {
  if (!info) return null;
  return (
    <View style={[s.wrap, style]}>
      <Ionicons name="location-outline" size={16} color={colors.green} style={{ marginTop: 2 }} />
      <View style={s.body}>
        <Text style={s.label}>Ships from: <Text style={s.value}>{info.from}</Text></Text>
        {info.to ? <Text style={s.label}>Ships to: <Text style={s.value}>{info.to}</Text></Text> : null}
        {info.items.filter((i) => itemNames[i.itemId]).map((i) => (
          <Text key={i.itemId} style={s.note}><Text style={{ color: colors.ink }}>{itemNames[i.itemId]}</Text>: {i.from}</Text>
        ))}
        {info.note ? <Text style={s.note}>{info.note}</Text> : null}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  body: { flex: 1, gap: 2 },
  label: { ...type.small, color: colors.ink2 },
  value: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  note: { ...type.caption, color: colors.muted },
});
