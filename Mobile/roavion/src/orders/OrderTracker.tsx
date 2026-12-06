/**
 * Flipkart-style order progress line: four dots joined by a line that fills to
 * where the order is. Display only — the steps come from the server's status
 * (./tracker.ts). The fill animates once on open; reduce-motion shows it static.
 */
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { colors, font, spacing } from '../theme';
import { trackerProgress, trackerSteps } from './tracker';

const DOT = 18;
const LABEL_W = 84;

export function OrderTracker({ status }: { status: string }) {
  const steps = trackerSteps(status);
  const reduce = useReducedMotion();
  const target = steps ? trackerProgress(steps) : 0;
  const fill = useSharedValue(reduce ? target : 0);

  useEffect(() => {
    fill.value = reduce ? target : withTiming(target, { duration: 700, easing: Easing.out(Easing.cubic) });
  }, [target, reduce, fill]);

  const fillStyle = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));

  if (!steps) return null;
  const current = steps.find((s) => s.state === 'current') ?? steps[steps.length - 1];

  return (
    <View
      style={s.wrap}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Order progress: ${current.label}`}
    >
      <View style={s.track}>
        <View style={s.lineBox}>
          <Animated.View style={[s.lineFill, fillStyle]} />
        </View>
        <View style={s.dots}>
          {steps.map((st) => (
            <View
              key={st.key}
              style={[s.dot, st.state === 'done' && s.dotDone, st.state === 'current' && s.dotCurrent]}
            >
              {st.state === 'done' ? <Ionicons name="checkmark" size={12} color={colors.white} /> : null}
            </View>
          ))}
        </View>
      </View>
      <View style={s.labels}>
        {steps.map((st, i) => {
          const edge = i === 0 ? s.labelFirst : i === steps.length - 1 ? s.labelLast : null;
          return (
            // Each label sits in a dot-wide slot (same spacing as the dots), so it centres under its dot.
            <View key={st.key} style={s.labelSlot}>
              <Text style={[s.label, edge, st.state !== 'upcoming' && s.labelOn]}>
                {st.label}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: spacing.sm, paddingVertical: spacing.xs },
  track: { height: DOT, justifyContent: 'center' },
  // The line runs between the first and last dot centres; the fill is a share of it.
  lineBox: { position: 'absolute', left: DOT / 2, right: DOT / 2, height: 3, borderRadius: 2, backgroundColor: colors.line, overflow: 'hidden' },
  lineFill: { height: 3, backgroundColor: colors.green },
  dots: { flexDirection: 'row', justifyContent: 'space-between' },
  dot: {
    width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: colors.white,
    borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center',
  },
  dotDone: { backgroundColor: colors.green, borderColor: colors.green },
  dotCurrent: { borderColor: colors.green, backgroundColor: colors.greenSoft },
  labels: { flexDirection: 'row', justifyContent: 'space-between' },
  labelSlot: { width: DOT, height: 16, overflow: 'visible' },
  label: {
    position: 'absolute', top: 0, width: LABEL_W, maxWidth: LABEL_W, left: (DOT - LABEL_W) / 2,
    textAlign: 'center', fontFamily: font.regular, fontSize: 11.5, lineHeight: 16, color: colors.muted,
  },
  labelFirst: { left: 0, textAlign: 'left' },
  labelLast: { left: DOT - LABEL_W, textAlign: 'right' },
  labelOn: { fontFamily: font.semibold, color: colors.ink },
});
