/**
 * Sits under a chat's composer and is exactly as tall as whatever covers the
 * bottom of the screen: the keyboard while it is open, otherwise the phone's
 * home-bar / gesture area. It follows the keyboard frame by frame, so the
 * composer rides up with the keyboard instead of jumping or hiding behind it.
 *
 * Why not React Native's KeyboardAvoidingView: since SDK 54 Android draws
 * edge-to-edge, so the window no longer shrinks for the keyboard and the old
 * `behavior={undefined}` on Android left the composer under it; on iOS it needed
 * a hard-coded header offset that is wrong on some phones. The keyboard height
 * from react-native-keyboard-controller is measured from the screen bottom,
 * which is where every chat screen ends, so no offset is needed.
 */
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function KeyboardSpacer({ color }: { color: string }) {
  const { height } = useReanimatedKeyboardAnimation();
  const { bottom } = useSafeAreaInsets();
  // `height` is 0 when closed and minus the keyboard height when open.
  const style = useAnimatedStyle(() => ({ height: Math.max(-height.value, bottom) }), [bottom]);
  return <Animated.View style={[style, { backgroundColor: color }]} />;
}
