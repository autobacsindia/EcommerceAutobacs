/**
 * The round microphone (WhatsApp): hold it to talk and let go to send, slide
 * left to throw it away, slide up to lock it and talk hands-free. A plain tap
 * starts the hands-free kind straight away.
 */
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, useExclusiveGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { CANCEL_AT, holdMove } from '../lib/holdToTalk';
import { colors } from '../theme';

const HOLD_MS = 220;

export function MicButton({ holding, onHold, onTap, onRelease, onCancel, onLock }: {
  /** Being held right now: draws the lock hint and the bigger button. */
  holding: boolean;
  onHold: () => void;
  onTap: () => void;
  onRelease: () => void;
  onCancel: () => void;
  onLock: () => void;
}) {
  const x = useSharedValue(0);
  const big = useSharedValue(1);
  /** This touch already ended in cancel or lock: letting go then means nothing. */
  const decided = useSharedValue(false);

  const hold = usePanGesture({
    activateAfterLongPress: HOLD_MS,
    onActivate: () => {
      'worklet';
      decided.value = false;
      big.value = withSpring(1.35);
      scheduleOnRN(onHold);
    },
    onUpdate: (e) => {
      'worklet';
      if (decided.value) return;
      x.value = Math.max(-CANCEL_AT, Math.min(0, e.translationX));
      const what = holdMove(e.translationX, e.translationY);
      if (what === 'hold') return;
      decided.value = true;
      x.value = withTiming(0);
      big.value = withSpring(1);
      scheduleOnRN(what === 'cancel' ? onCancel : onLock);
    },
    onDeactivate: (e) => {
      'worklet';
      if (!decided.value) {
        decided.value = true;
        // The system took the touch away (a call, a system gesture): that is not
        // letting go, so an unfinished recording is thrown away, never sent.
        scheduleOnRN(e.canceled ? onCancel : onRelease);
      }
    },
    onFinalize: () => {
      'worklet';
      x.value = withTiming(0);
      big.value = withSpring(1);
    },
  });
  const tap = useTapGesture({
    maxDuration: HOLD_MS,
    onDeactivate: () => {
      'worklet';
      scheduleOnRN(onTap);
    },
  });
  const gesture = useExclusiveGestures(hold, tap);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { scale: big.value }] }));

  return (
    <View>
      {holding ? (
        <View style={styles.lock} pointerEvents="none" accessibilityElementsHidden>
          <Ionicons name="lock-closed-outline" size={18} color={colors.muted} />
          <Ionicons name="chevron-up" size={16} color={colors.muted} />
        </View>
      ) : null}
      <GestureDetector gesture={gesture}>
        <Animated.View
          style={[styles.mic, style]}
          accessible
          accessibilityRole="button"
          accessibilityLabel="Record a voice message"
          accessibilityHint="Double-tap to record hands-free"
          accessibilityActions={[{ name: 'activate' }]}
          onAccessibilityAction={onTap}
        >
          <Ionicons name="mic" size={22} color={colors.white} />
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  mic: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
  lock: {
    position: 'absolute', bottom: 74, left: 4, width: 40, paddingVertical: 10, borderRadius: 20, backgroundColor: colors.surface, alignItems: 'center', gap: 4,
    elevation: 2, shadowColor: colors.shadow, shadowOpacity: 0.1, shadowRadius: 3, shadowOffset: { width: 0, height: 1 },
  },
});
