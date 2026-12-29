/**
 * Flipkart-style order progress line: four dots joined by a line that fills to
 * where the order is. Display only — the steps come from the server's status
 * (./tracker.ts). The fill animates once on open; reduce-motion shows it static.
 */
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { colors, font, spacing, fs } from '../theme';
import { fromAbroadText, progressEstimate, progressHeadline, progressSteps, trackerProgress, trackerSteps, type OrderProgress } from './tracker';
import { Text } from '../ui/selectable';

const DOT = 18;
const LABEL_W = 84;

/**
 * `progress` is the server's own list of steps; without it (unpaid orders) the bar
 * follows the status. `headline` is off when the picture above already says it.
 */
export function OrderTracker({ status, progress, headline }: { status: string; progress: OrderProgress | null; headline: boolean }) {
  const steps = progress ? progressSteps(progress) : trackerSteps(status);
  const reduce = useReducedMotion();
  const target = steps ? trackerProgress(steps) : 0;
  const fill = useSharedValue(reduce ? target : 0);

  useEffect(() => {
    fill.value = reduce ? target : withTiming(target, { duration: 700, easing: Easing.out(Easing.cubic) });
  }, [target, reduce, fill]);

  const fillStyle = useAnimatedStyle(() => ({ width: `${fill.value * 100}%` }));

  // Label boxes are sized from the measured row so no two can share space:
  // a middle label gets most of the gap between dots, an end label gets what
  // is left before its neighbour starts.
  const [rowW, setRowW] = useState(0);
  const step = rowW > 0 && steps && steps.length > 1 ? (rowW - DOT) / (steps.length - 1) : 0;
  const midW = step > 0 ? Math.floor(Math.min(LABEL_W, step * 0.82)) : LABEL_W;
  const endW = step > 0 ? Math.floor(Math.min(LABEL_W, step + DOT / 2 - midW / 2 - 4)) : LABEL_W;

  /** Narrow card: four words at full size do not fit on one line. */
  const tight = step > 0 && step < 86;

  if (!steps) return null;
  const current = steps.find((s) => s.state === 'current') ?? steps[steps.length - 1];
  const notes = steps.some((x) => x.note);
  const lines = progress
    ? [headline ? progressHeadline(progress) : '', progressEstimate(progress), fromAbroadText(progress)].filter(Boolean)
    : [];

  return (
    <View style={s.outer}>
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
      <View style={[s.labels, notes && s.labelsTall]} onLayout={(e) => setRowW(e.nativeEvent.layout.width)}>
        {steps.map((st, i) => {
          const edge = i === 0 ? s.labelFirst : i === steps.length - 1 ? s.labelLast : null;
          const isEnd = i === 0 || i === steps.length - 1;
          const w = isEnd ? endW : midW;
          const fit = { width: w, maxWidth: w, left: i === 0 ? 0 : i === steps.length - 1 ? DOT - w : (DOT - w) / 2 };
          return (
            // Each label sits in a dot-wide slot (same spacing as the dots), so it centres under its dot.
            <View key={st.key} style={s.labelSlot}>
              <Text
                style={[s.label, edge, fit, tight && s.labelTight, st.state !== 'upcoming' && s.labelOn]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                {st.label}
              </Text>
              {st.note ? (
                <Text style={[s.label, edge, fit, s.note, st.state === 'current' && s.noteNow]} numberOfLines={1}>{st.note}</Text>
              ) : null}
            </View>
          );
        })}
      </View>
    </View>
    {lines.map((l, i) => <Text key={l} style={i === 0 && headline ? s.headline : s.line}>{l}</Text>)}
    </View>
  );
}

const s = StyleSheet.create({
  outer: { gap: spacing.xs },
  wrap: { gap: spacing.sm, paddingVertical: spacing.xs },
  track: { height: DOT, justifyContent: 'center' },
  // The line runs between the first and last dot centres; the fill is a share of it.
  lineBox: { position: 'absolute', left: DOT / 2, right: DOT / 2, height: 3, borderRadius: 2, backgroundColor: colors.line, overflow: 'hidden' },
  lineFill: { height: 3, backgroundColor: colors.green },
  dots: { flexDirection: 'row', justifyContent: 'space-between' },
  dot: {
    width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: colors.card,
    borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center',
  },
  dotDone: { backgroundColor: colors.green, borderColor: colors.green },
  dotCurrent: { borderColor: colors.green, backgroundColor: colors.greenSoft },
  labels: { flexDirection: 'row', justifyContent: 'space-between' },
  labelSlot: { width: DOT, height: 16, overflow: 'visible' },
  label: {
    position: 'absolute', top: 0, width: LABEL_W, maxWidth: LABEL_W, left: (DOT - LABEL_W) / 2,
    textAlign: 'center', fontFamily: font.regular, fontSize: fs(11.5), lineHeight: fs(16), color: colors.muted,
  },
  labelsTall: { height: fs(34) },
  note: { top: fs(17), fontSize: fs(10.5) },
  noteNow: { fontFamily: font.semibold, color: colors.green },
  headline: { fontFamily: font.semibold, fontSize: fs(13.5), lineHeight: fs(19), color: colors.ink },
  line: { fontFamily: font.regular, fontSize: fs(13), lineHeight: fs(18), color: colors.muted },
  labelTight: { fontSize: fs(10.5), letterSpacing: -0.1 },
  labelFirst: { left: 0, textAlign: 'left' },
  labelLast: { left: DOT - LABEL_W, textAlign: 'right' },
  labelOn: { fontFamily: font.semibold, color: colors.ink },
});
