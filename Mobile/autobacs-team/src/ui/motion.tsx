/**
 * Small, calm motion (Linear/Slack feel): content fades up once when it
 * arrives, pressables give a little under the finger. Everything runs on the
 * native driver and is skipped under the phone's Reduce Motion setting.
 */
import { useEffect, useState, type ReactNode } from 'react';
// eslint-disable-next-line no-restricted-imports -- animated below, with its own TapArea
import { AccessibilityInfo, Animated, Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { TapArea } from './selectable';
import { isTapArea } from './selectRule';

let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled()
  .then((r) => {
    reduceMotion = r;
  })
  .catch(() => {});
AccessibilityInfo.addEventListener?.('reduceMotionChanged', (r: boolean) => {
  reduceMotion = r;
});

/** Fades + lifts its children in once on mount. `delay` staggers a list. */
export function FadeIn({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: StyleProp<ViewStyle> }) {
  const [v] = useState(() => new Animated.Value(reduceMotion ? 1 : 0));
  useEffect(() => {
    if (reduceMotion) return;
    const a = Animated.timing(v, { toValue: 1, duration: 240, delay, useNativeDriver: true });
    a.start();
    return () => a.stop();
  }, [v, delay]);
  return (
    <Animated.View style={[style, { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }) }] }]}>
      {children}
    </Animated.View>
  );
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * A Pressable that springs down to `to` while held. The style (layout included,
 * e.g. flex: 1 or alignSelf) stays on the pressable itself.
 */
export function PressScale({
  children,
  style,
  to = 0.97,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & { children: ReactNode; style?: StyleProp<ViewStyle>; to?: number }) {
  const [scale] = useState(() => new Animated.Value(1));
  const spring = (toValue: number) =>
    reduceMotion ? scale.setValue(1) : Animated.spring(scale, { toValue, useNativeDriver: true, speed: 40, bounciness: 6 }).start();
  return (
    <AnimatedPressable
      {...rest}
      style={[style, { transform: [{ scale }] }]}
      onPressIn={(e) => {
        spring(to);
        rest.onPressIn?.(e);
      }}
      onPressOut={(e) => {
        spring(1);
        rest.onPressOut?.(e);
      }}
    >
      <TapArea active={isTapArea(rest)}>{children}</TapArea>
    </AnimatedPressable>
  );
}
