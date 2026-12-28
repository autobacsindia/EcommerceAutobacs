/**
 * Rexa's floating button (owner's mockup, 2026-12-13): her face in a white
 * ring, bottom-right above the tab bar, with a green "online" dot and a gentle
 * bob. The first time it shows in a session, the website's "Ask Rexa ✨" label
 * slides out beside her for a few seconds. Hidden when the server says Rexa is
 * off. Tapping opens the full-screen chat.
 *
 *   <RexaLauncher bottom={tabBarSpace + 12} />
 */
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing, FadeIn, FadeInRight, FadeOut, FadeOutRight, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { font, fs } from '../theme';
import { haptic } from '../ui';
import { RexaFace } from './RexaFace';
import { RexaSheet } from './RexaSheet';
import { useRexaLook, useRexaStatus } from './useRexa';
import { Pressable, Text } from '../ui/selectable';

const SIZE = 56;
/** The label shows once per app session, not on every tab visit. */
let labelShown = false;

export function RexaLauncher({ bottom, right = 14 }: { bottom: number; right?: number }) {
  const status = useRexaStatus();
  const look = useRexaLook();
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState(false);
  const bob = useSharedValue(0);

  const enabled = status.data?.enabled === true;

  useEffect(() => {
    if (!enabled || reduce) return;
    bob.value = withRepeat(withSequence(
      withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.sin) }),
      withTiming(0, { duration: 1200, easing: Easing.inOut(Easing.sin) }),
    ), -1, false);
  }, [enabled, reduce, bob]);

  useEffect(() => {
    if (!enabled || labelShown) return undefined;
    labelShown = true;
    const show = setTimeout(() => setLabel(true), 1200);
    const hide = setTimeout(() => setLabel(false), 5600);
    return () => { clearTimeout(show); clearTimeout(hide); };
  }, [enabled]);

  const bobStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -bob.value * 3 }, { rotate: `${(bob.value - 0.5) * 4}deg` }] }));

  if (!enabled) return null;

  return (
    <>
      <View pointerEvents="box-none" style={[s.wrap, { bottom, right }]}>
        {label && !open && (
          <Animated.View entering={reduce ? FadeIn : FadeInRight.duration(300)} exiting={reduce ? FadeOut : FadeOutRight.duration(200)} style={s.label}>
            <Text style={s.labelText}>Ask Rexa ✨</Text>
          </Animated.View>
        )}
        <Pressable
          onPress={() => { haptic.light(); setLabel(false); setOpen(true); }}
          accessibilityRole="button"
          accessibilityLabel="Chat with Rexa, our shopping assistant"
          hitSlop={6}
          style={({ pressed }) => [s.button, pressed && { transform: [{ scale: 0.94 }] }]}
        >
          <Animated.View style={[s.ring, bobStyle]}>
            <RexaFace mood="cool" size={SIZE - 6} look={look} />
          </Animated.View>
          <View style={s.dot} />
        </Pressable>
      </View>
      <RexaSheet visible={open} onClose={() => setOpen(false)} look={look} status={status.data ?? null} />
    </>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 10, zIndex: 40 },
  label: {
    backgroundColor: 'rgba(15,17,17,0.9)',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6,
  },
  labelText: { color: '#fff', fontFamily: font.bold, fontSize: fs(13) },
  button: { width: SIZE, height: SIZE },
  ring: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0f1111', shadowOpacity: 0.3, shadowRadius: 14, shadowOffset: { width: 0, height: 8 }, elevation: 10,
  },
  dot: {
    position: 'absolute', right: 2, bottom: 2, width: 15, height: 15, borderRadius: 8,
    backgroundColor: '#10b981', borderWidth: 2.5, borderColor: '#fff', elevation: 11,
  },
});
