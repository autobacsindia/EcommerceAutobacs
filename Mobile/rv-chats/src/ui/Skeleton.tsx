/**
 * Grey placeholder shapes that gently pulse while a list loads — the screen
 * keeps its layout instead of flashing a spinner and then jumping.
 */
import { useEffect } from 'react';
import { StyleSheet, View, type DimensionValue } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { colors, spacing } from '../theme';

function usePulse() {
  const v = useSharedValue(1);
  useEffect(() => {
    v.value = withRepeat(withTiming(0.45, { duration: 750 }), -1, true);
  }, [v]);
  return useAnimatedStyle(() => ({ opacity: v.value }));
}

/** Rows like the chats list: an avatar, a name and a line of preview. */
export function ChatListSkeleton({ rows = 8 }: { rows?: number }) {
  const pulse = usePulse();
  return (
    <Animated.View style={[{ paddingTop: spacing.sm }, pulse]} accessibilityLabel="Loading chats" accessibilityRole="progressbar">
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={styles.row}>
          <View style={styles.avatar} />
          <View style={{ flex: 1, gap: 8 }}>
            <View style={[styles.line, { width: `${40 + ((i * 17) % 30)}%` as DimensionValue, height: 13 }]} />
            <View style={[styles.line, { width: `${60 + ((i * 23) % 30)}%` as DimensionValue }]} />
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

/** Plain rows — a round icon and two lines — for the Calls, Mentions and Search lists. */
export function RowsSkeleton({ rows = 7, label = 'Loading' }: { rows?: number; label?: string }) {
  const pulse = usePulse();
  return (
    <Animated.View style={[{ paddingTop: spacing.sm, backgroundColor: colors.surface, flex: 1 }, pulse]} accessibilityLabel={label} accessibilityRole="progressbar">
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={styles.row}>
          <View style={styles.small} />
          <View style={{ flex: 1, gap: 8 }}>
            <View style={[styles.line, { width: `${35 + ((i * 13) % 30)}%` as DimensionValue, height: 12 }]} />
            <View style={[styles.line, { width: `${55 + ((i * 29) % 35)}%` as DimensionValue }]} />
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

/** Bubbles left and right, like a conversation, while its messages load. */
const SHAPES: { mine: boolean; w: number; h: number }[] = [
  { mine: false, w: 62, h: 38 }, { mine: false, w: 44, h: 38 }, { mine: true, w: 55, h: 38 },
  { mine: false, w: 70, h: 58 }, { mine: true, w: 38, h: 38 }, { mine: true, w: 66, h: 58 }, { mine: false, w: 48, h: 38 },
];
export function MessagesSkeleton() {
  const pulse = usePulse();
  return (
    <Animated.View style={[styles.msgs, pulse]} accessibilityLabel="Loading messages" accessibilityRole="progressbar">
      {SHAPES.map((s, i) => (
        <View
          key={i}
          style={[
            styles.bubble,
            { width: `${s.w}%` as DimensionValue, height: s.h, alignSelf: s.mine ? 'flex-end' : 'flex-start' },
            s.mine ? { backgroundColor: colors.bubbleMine } : null,
          ]}
        />
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 11 },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.line },
  small: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.line },
  line: { height: 11, borderRadius: 6, backgroundColor: colors.line },
  msgs: { flex: 1, justifyContent: 'flex-end', gap: 8, padding: spacing.md },
  bubble: { borderRadius: 14, backgroundColor: colors.surface },
});
