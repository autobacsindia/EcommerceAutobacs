/**
 * "Today's Deals" strip (owner's final mockup, 2026-12-13): a deep green bar
 * with a lime tag icon, the title and a lime "View Offers" button. It only
 * links to the offers list — the discounts themselves are the server's.
 */
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { alpha, elevation, font, fs, palette, radius, spacing } from '../theme';
import { PressScale } from '../ui';
import { Text } from '../ui/selectable';

function DealsBar({ style }: { style?: object }) {
  const router = useRouter();
  return (
    <PressScale
      onPress={() => router.push('/category/offers')}
      haptic="light"
      scaleTo={0.985}
      style={[s.wrap, style]}
      accessibilityRole="button"
      accessibilityLabel="Today's deals. Top offers on popular car parts. View offers"
    >
      <LinearGradient colors={[palette.greenDeep, '#0c3f24']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={s.tag}>
        <Ionicons name="pricetags" size={19} color={palette.greenDeep} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.title} numberOfLines={1}>Today&apos;s Deals</Text>
        <Text style={s.sub} numberOfLines={2}>Top offers on car parts</Text>
      </View>
      <View style={s.btn}>
        <Text style={s.btnText}>View Offers</Text>
        <Ionicons name="arrow-forward" size={14} color={palette.greenDeep} />
      </View>
    </PressScale>
  );
}

export default memo(DealsBar);

const s = StyleSheet.create({
  wrap: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm + 2,
    marginHorizontal: spacing.lg, paddingVertical: spacing.md + 2, paddingLeft: spacing.md + 2, paddingRight: spacing.md,
    borderRadius: radius.lg, overflow: 'hidden', ...elevation.e2,
  },
  tag: { width: 36, height: 36, borderRadius: 10, backgroundColor: palette.lime, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-8deg' }] },
  title: { fontFamily: font.extrabold, fontSize: fs(16), color: palette.white },
  sub: { fontFamily: font.medium, fontSize: fs(12), color: alpha(palette.white, 0.85), marginTop: 1 },
  btn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: spacing.sm + 2, borderRadius: radius.pill, backgroundColor: palette.lime },
  btnText: { fontFamily: font.extrabold, fontSize: fs(12), color: palette.greenDeep },
});
