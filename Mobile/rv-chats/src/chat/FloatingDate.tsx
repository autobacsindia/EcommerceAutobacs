/**
 * The day of the messages on screen, floating at the top while you scroll
 * (WhatsApp). It keeps its own state: the message list tells it the day through
 * a ref, so scrolling never redraws the list.
 */
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { colors, font } from '../theme';
import { Text } from '../ui/selectable';

export type FloatingDateHandle = { day: (label: string | null) => void; scrolled: () => void };
const HIDE_AFTER_MS = 1100;

export function FloatingDate({ ref }: { ref: Ref<FloatingDateHandle> }) {
  const [label, setLabel] = useState<string | null>(null);
  const [on, setOn] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  useImperativeHandle(ref, () => ({
    day: setLabel,
    scrolled: () => {
      setOn(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setOn(false), HIDE_AFTER_MS);
    },
  }), []);
  if (!on || !label) return null;
  return (
    <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(200)} style={styles.wrap} pointerEvents="none" accessibilityElementsHidden>
      <Text style={styles.day}>{label}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', top: 6, left: 0, right: 0, alignItems: 'center' },
  day: {
    fontFamily: font.medium, fontSize: 12, color: colors.ink2, backgroundColor: colors.chip,
    borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4, overflow: 'hidden',
  },
});
