/**
 * Small taps of feedback (long-press menu, reactions, voice recording). Never
 * throws: a phone without a vibration motor, or a binary without the module,
 * simply stays still.
 */
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { hasNativeModule } from '../lib/nativeModule';
import { getSettings } from '../settings/settings';

/** Off in Settings → no vibration anywhere in the app. */
const ok = () => Platform.OS !== 'web' && getSettings().vibration && hasNativeModule('ExpoHaptics');

export function tapHaptic(): void {
  if (ok()) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

/** A choice changed (chips, menus, call buttons). */
export function selectionHaptic(): void {
  if (ok()) void Haptics.selectionAsync().catch(() => {});
}

export function pressHaptic(): void {
  if (ok()) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
}

export function successHaptic(): void {
  if (ok()) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}
