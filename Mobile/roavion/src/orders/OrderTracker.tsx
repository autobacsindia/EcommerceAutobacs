/**
 * Flipkart-style order progress line: dots joined by a line that fills to
 * where the order is. Display only — the steps come from the server's status
 * (./tracker.ts). The fill animates once on open; reduce-motion shows it static.
 */
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { colors, font, spacing, fs } from '../theme';
import { fromAbroadText, progressEstimate, progressHeadline, progressSteps, trackerProgress, trackerSteps, type OrderProgress } from './tracker';
import { Text } from '../ui/selectable';

const DOT = 18;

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

  if (!steps) return null;
  const current = steps.find((s) => s.state === 'current') ?? steps[steps.length - 1];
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
      {/* Every step is an equal column with its dot and words centred in it, so no
          label can run into its neighbour or be cut at the card's edge. */}
      <View style={[s.lineBox, { left: `${50 / steps.length}%`, right: `${50 / steps.length}%` }]}>
        <Animated.View style={[s.lineFill, fillStyle]} />
      </View>
      {steps.map((st) => (
        <View key={st.key} style={s.step}>
          <View style={[s.dot, st.state === 'done' && s.dotDone, st.state === 'current' && s.dotCurrent]}>
            {st.state === 'done' ? <Ionicons name="checkmark" size={12} color={colors.white} /> : null}
          </View>
          <Text style={[s.label, st.state !== 'upcoming' && s.labelOn]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>
            {st.label}
          </Text>
          {st.note ? (
            <Text style={[s.label, s.note, st.state === 'current' && s.noteNow]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{st.note}</Text>
          ) : null}
        </View>
      ))}
    </View>
    {lines.map((l, i) => <Text key={l} style={i === 0 && headline ? s.headline : s.line}>{l}</Text>)}
    </View>
  );
}

const s = StyleSheet.create({
  outer: { gap: spacing.xs },
  // Pulled a little into the card's padding: five words need the room on a small phone.
  wrap: { flexDirection: 'row', paddingVertical: spacing.xs, marginHorizontal: -spacing.sm },
  // The line runs between the first and last dot centres; the fill is a share of it.
  lineBox: { position: 'absolute', top: spacing.xs + (DOT - 3) / 2, height: 3, borderRadius: 2, backgroundColor: colors.line, overflow: 'hidden' },
  lineFill: { height: 3, backgroundColor: colors.green },
  step: { flex: 1, minWidth: 0, alignItems: 'center' },
  dot: {
    width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: colors.card,
    borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center',
  },
  dotDone: { backgroundColor: colors.green, borderColor: colors.green },
  dotCurrent: { borderColor: colors.green, backgroundColor: colors.greenSoft },
  label: {
    alignSelf: 'stretch', textAlign: 'center', marginTop: spacing.sm - 2,
    fontFamily: font.regular, fontSize: fs(10.5), lineHeight: fs(15), letterSpacing: -0.1, color: colors.muted,
  },
  note: { marginTop: 1 },
  noteNow: { fontFamily: font.semibold, color: colors.green },
  headline: { fontFamily: font.semibold, fontSize: fs(13.5), lineHeight: fs(19), color: colors.ink },
  line: { fontFamily: font.regular, fontSize: fs(13), lineHeight: fs(18), color: colors.muted },
  labelOn: { fontFamily: font.semibold, color: colors.ink },
});
