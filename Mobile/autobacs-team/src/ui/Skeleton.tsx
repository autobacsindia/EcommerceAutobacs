/**
 * Placeholder shapes shown while a screen's first load is in flight, so the
 * layout appears at once instead of a lone spinner. A gentle opacity pulse on
 * the native driver; it stops under Reduce Motion.
 */
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { colors, radius, spacing, themed } from '../theme';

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
      style={[{ opacity, gap: spacing.md }, style]}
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

/** Today card placeholder: greeting, status chip, big clock, the clock-in button. */
export function SkeletonToday() {
  const opacity = usePulse();
  return (
    <Animated.View style={{ opacity, gap: 10 }} accessible accessibilityRole="progressbar" accessibilityLabel="Loading">
      <Bone w={130} h={22} r={99} />
      <Bone w="55%" h={40} r={8} />
      <Bone w="35%" />
      <Bone h={58} r={18} style={{ marginTop: spacing.xs }} />
    </Animated.View>
  );
}

const s = themed(() => StyleSheet.create({
  card: {
    flexDirection: 'row',
    gap: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: spacing.md,
  },
  tile: { flexBasis: '47%', flexGrow: 1, flexDirection: 'column', gap: 8 },
}));
