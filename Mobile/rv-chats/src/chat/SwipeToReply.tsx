/**
 * Swipe a message to the right to reply to it, like WhatsApp: the bubble
 * follows the finger (with resistance), a reply arrow fades in behind it, and
 * past the threshold the phone gives one light tap of haptic feedback. Letting
 * go past the threshold quotes the message in the composer; the bubble springs
 * back either way.
 *
 * Runs on the UI thread (gesture handler + Reanimated), so it stays smooth on
 * low-end Android phones even while the JS thread is busy. Vertical scrolling
 * wins: the pan only activates after a clear horizontal move to the right and
 * fails as soon as the finger moves up or down, so the list still scrolls.
 */
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { interpolate, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { MAX_TRAVEL, REPLY_THRESHOLD, swipeTravel } from '../lib/swipe';
import { colors } from '../theme';

function tick() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

export function SwipeToReply({ children, onReply, enabled = true }: { children: ReactNode; onReply: () => void; enabled?: boolean }) {
  const x = useSharedValue(0);
  const armed = useSharedValue(false);

  const pan = usePanGesture({
    enabled,
    // Right only, and only after a clear horizontal move; any vertical move hands the touch to the list.
    activeOffsetX: [-10000, 14],
    failOffsetY: [-12, 12],
    onUpdate: (e) => {
      'worklet';
      x.value = swipeTravel(e.translationX);
      const past = x.value >= REPLY_THRESHOLD;
      if (past !== armed.value) {
        armed.value = past;
        if (past) scheduleOnRN(tick);
      }
    },
    onDeactivate: (e) => {
      'worklet';
      // Decided from the release itself (not the shared flag), so callback order cannot lose it.
      if (swipeTravel(e.translationX) >= REPLY_THRESHOLD) scheduleOnRN(onReply);
    },
    onFinalize: () => {
      'worklet';
      armed.value = false;
      x.value = withSpring(0, { damping: 18, stiffness: 220, mass: 0.6 });
    },
  });

  const moving = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const icon = useAnimatedStyle(() => ({
    opacity: interpolate(x.value, [12, REPLY_THRESHOLD], [0, 1], 'clamp'),
    transform: [{ scale: interpolate(x.value, [12, REPLY_THRESHOLD, MAX_TRAVEL], [0.5, 1, 1.1], 'clamp') }],
  }));

  return (
    <GestureDetector gesture={pan}>
      <View>
        <Animated.View style={[styles.icon, icon]} pointerEvents="none">
          <View style={styles.iconBg}>
            <Ionicons name="arrow-undo" size={16} color={colors.green} />
          </View>
        </Animated.View>
        <Animated.View style={moving}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  icon: { position: 'absolute', left: 14, top: 0, bottom: 0, justifyContent: 'center' },
  iconBg: {
    width: 30, height: 30, borderRadius: 15, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center',
    elevation: 1, shadowColor: colors.ink, shadowOpacity: 0.12, shadowRadius: 2, shadowOffset: { width: 0, height: 1 },
  },
});
