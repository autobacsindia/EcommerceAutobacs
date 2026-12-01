/**
 * Placeholder shapes shown while a screen's first load is in flight, so the
 * layout appears at once instead of a lone spinner. A gentle opacity pulse on
 * the native driver; it stops under Reduce Motion.
 */
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { colors, elevation, radius, spacing } from '../theme';

function usePulse() {
  const [v] = useState(() => new Animated.Value(0.55));
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((r) => alive && setReduce(r))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (reduce) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(v, { toValue: 0.55, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [reduce, v]);
  return v;
}

export function Bone({ w = '100%', h = 14, r = 6, style }: { w?: DimensionValue; h?: number; r?: number; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ width: w, height: h, borderRadius: r, backgroundColor: colors.line }, style]} />;
}

/** `rows` card-shaped placeholders, the shape of a list row (thumbnail optional). */
export function SkeletonList({ rows = 5, thumb = false, style }: { rows?: number; thumb?: boolean; style?: StyleProp<ViewStyle> }) {
  const opacity = usePulse();
  return (
    <Animated.View
      style={[{ opacity, paddingHorizontal: spacing.lg, gap: spacing.md }, style]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
    >
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={s.card}>
          {thumb ? <Bone w={64} h={64} r={radius.md} /> : null}
          <View style={{ flex: 1, gap: 8 }}>
            <Bone w="70%" h={16} />
            <Bone w="45%" />
            <Bone w={90} h={22} r={99} />
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

/** Home dashboard placeholder: a to-do card and four tiles. */
export function SkeletonDashboard() {
  const opacity = usePulse();
  return (
    <Animated.View style={{ opacity, gap: spacing.md }} accessible accessibilityRole="progressbar" accessibilityLabel="Loading">
      <View style={[s.card, { flexDirection: 'column', gap: 10 }]}>
        <Bone w="30%" />
        <Bone w="80%" h={16} />
        <Bone w="60%" h={16} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
        {[0, 1, 2, 3].map((i) => (
          <View key={i} style={[s.card, s.tile]}>
            <Bone w="60%" h={12} />
            <Bone w="80%" h={24} />
            <Bone w="50%" h={12} />
          </View>
        ))}
      </View>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  card: {
    flexDirection: 'row',
    gap: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
    ...elevation.e1,
  },
  tile: { flexBasis: '47%', flexGrow: 1, flexDirection: 'column', gap: 8 },
});
