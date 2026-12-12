/**
 * Small, consistent taps of feedback on the actions that matter (a saved
 * change, a confirmed stock update, a failure). Haptics are a nicety: on web
 * or a device without a motor they silently do nothing, and they never throw.
 */
import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

const native = Platform.OS === 'ios' || Platform.OS === 'android';
let enabled = true;
/** Settings → Sounds → Vibration. */
export function setHapticsEnabled(on: boolean): void {
  enabled = on;
}
const safe = (p: () => Promise<void>) => {
  if (!native || !enabled) return;
  p().catch(() => {});
};

export const haptic = {
  /** A light tick: tab, chip, toggle tapped. */
  light: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  /** The server confirmed a change (saved, submitted, stock updated). */
  success: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** The server refused or the request failed. */
  error: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
