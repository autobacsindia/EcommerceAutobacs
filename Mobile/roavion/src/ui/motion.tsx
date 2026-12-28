/**
 * Motion + haptics helpers. Every tappable in the app should feel the same:
 * a quick spring shrink on press, and a light haptic on primary actions.
 *
 *   <PressScale onPress={go} haptic="light">…</PressScale>
 *   const reduce = useReduceMotion();     // skip decorative animation
 *   haptic.success();                     // after a confirmed server action
 */
// eslint-disable-next-line no-restricted-imports -- animated below, with its own TapArea
import { Platform, Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import * as Haptics from 'expo-haptics';
import { getSettings } from '../settings';
import type { ReactNode } from 'react';
import Animated, { FadeInDown, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring } from 'react-native-reanimated';
import { motion } from '../theme';
import { TapArea } from './selectable';
import { isTapArea } from './selectRule';

// ── haptics ─────────────────────────────────────────────────────────────────

const canBuzz = Platform.OS === 'ios' || Platform.OS === 'android';
// Settings → Vibration. Read per call, so the switch applies at once.
const safe = (p: () => Promise<void>) => {
  if (canBuzz && getSettings().vibration) p().catch(() => {});
};

/**
 * Fire-and-forget haptics. Never throws; no-op on web.
 * - `light`: primary button press, add to wishlist.
 * - `selection`: tab change, chip/filter toggle, carousel snap.
 * - `success` / `warning` / `error`: AFTER the server confirms (never optimistic for money).
 */
export const haptic = {
  light: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  medium: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  selection: () => safe(() => Haptics.selectionAsync()),
  success: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  warning: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  error: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
} as const;

export type HapticKind = keyof typeof haptic;

// ── reduce motion ───────────────────────────────────────────────────────────

/** True when the user asked the OS to reduce motion. Skip decorative animation. */
export function useReduceMotion(): boolean {
  return useReducedMotion();
}

// ── press scale ─────────────────────────────────────────────────────────────

/**
 * Returns `{ style, onPressIn, onPressOut }` to make any Animated view shrink
 * on press. Use `PressScale` unless you need the raw pieces.
 */
export function usePressScale(to: number = motion.pressScale) {
  const reduce = useReducedMotion();
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return {
    style,
    onPressIn: () => {
      if (!reduce) scale.set(withSpring(to, motion.spring));
    },
    onPressOut: () => {
      scale.set(withSpring(1, motion.spring));
    },
  };
}

const APressable = Animated.createAnimatedComponent(Pressable);

export type PressScaleProps = Omit<PressableProps, 'style'> & {
  style?: StyleProp<ViewStyle>;
  /** Haptic fired on press (default none). */
  haptic?: HapticKind;
  /** Scale while pressed (default motion.pressScale = 0.97). */
  scaleTo?: number;
};

/**
 * Drop-in Pressable that springs to 97% while pressed and optionally buzzes.
 *
 *   <PressScale onPress={open} haptic="selection" style={s.tile}>…</PressScale>
 */
export function PressScale({ haptic: kind, scaleTo, onPress, onPressIn, onPressOut, style, disabled, children, ...rest }: PressScaleProps) {
  const p = usePressScale(scaleTo);
  const active = isTapArea({ disabled, onPress, onPressIn, onPressOut, onLongPress: rest.onLongPress });
  return (
    <APressable
      accessibilityRole="button"
      disabled={disabled}
      {...rest}
      onPressIn={(e) => {
        p.onPressIn();
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        p.onPressOut();
        onPressOut?.(e);
      }}
      onPress={(e) => {
        if (kind) haptic[kind]();
        onPress?.(e);
      }}
      style={[style, p.style]}
    >
      {typeof children === 'function'
        ? (state) => <TapArea active={active}>{children(state)}</TapArea>
        : <TapArea active={active}>{children}</TapArea>}
    </APressable>
  );
}

// ── list entrance ───────────────────────────────────────────────────────────

/** Rows after this many appear at once (no long cascade on a long list). */
const STAGGER_MAX = 8;
const STAGGER_MS = 40;

/**
 * A list row that slides up softly as the list first appears, each a beat after
 * the one above (Play Store / Flipkart style). Decorative only: reduce-motion
 * shows it at once, and rows beyond the first few never wait. Skipped on web
 * (a preview only), where entering animations inside virtualised lists are
 * unreliable and can leave rows invisible.
 */
export function StaggerIn({ index, children, style }: { index: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const reduce = useReducedMotion();
  if (reduce || Platform.OS === 'web') return <Animated.View style={style}>{children}</Animated.View>;
  const delay = Math.min(index, STAGGER_MAX) * STAGGER_MS;
  return (
    <Animated.View style={style} entering={FadeInDown.duration(motion.duration.base).delay(delay)}>
      {children}
    </Animated.View>
  );
}
