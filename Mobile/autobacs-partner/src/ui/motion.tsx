/**
 * Small, shared motion so every screen moves the same way (Reanimated, on the
 * UI thread). Both respect the phone's Reduce Motion setting.
 *
 *   <FadeIn index={i}>     a list row / card eases up into place; the stagger
 *                          stops after a few rows so long lists never wait
 *   <PressableScale>       a card that dips slightly under the finger and
 *                          springs back, with an optional light haptic
 */
import type { ReactNode } from 'react';
// eslint-disable-next-line no-restricted-imports -- animated below, with its own TapArea
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeInDown, ReduceMotion, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { haptic } from './haptics';
import { TapArea } from './selectable';
import { isTapArea } from './selectRule';

const STAGGER_MS = 35;
const MAX_STAGGERED = 8;

export function FadeIn({ index = 0, children, style }: { index?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const delay = Math.min(index, MAX_STAGGERED) * STAGGER_MS;
  return (
    <Animated.View entering={FadeInDown.duration(260).delay(delay).reduceMotion(ReduceMotion.System)} style={style}>
      {children}
    </Animated.View>
  );
}

/** The Pressable itself animates, so the caller's layout style (flex, width) still applies to the outer box. */
const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

const SPRING = { damping: 18, stiffness: 320, mass: 0.6, reduceMotion: ReduceMotion.System };

type PressableScaleProps = Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>;
  /** A light tick on press-in (navigation cards). Writes get their haptic from the server's answer instead. */
  tick?: boolean;
  children: ReactNode;
};

export function PressableScale({ style, tick = false, onPressIn, onPressOut, children, ...rest }: PressableScaleProps) {
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  return (
    <AnimatedPressable
      {...rest}
      style={[style, animated]}
      onPressIn={(e) => {
        scale.set(withSpring(0.97, SPRING));
        if (tick) haptic.light();
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        scale.set(withSpring(1, SPRING));
        onPressOut?.(e);
      }}
    >
      <TapArea active={isTapArea(rest)}>{children}</TapArea>
    </AnimatedPressable>
  );
}
