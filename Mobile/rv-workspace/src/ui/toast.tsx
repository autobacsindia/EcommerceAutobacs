/**
 * One toast at a time, bottom of the screen: "Done · T-102", "Moved to
 * tomorrow · Undo". Module-level store (no provider); the host is mounted once
 * in app/_layout.tsx. Toasts confirm what the SERVER already did — they are
 * never shown before the answer.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { View } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { colors, font } from '../theme';
import type { IconName } from './index';
import { Pressable, Text } from './selectable';

type Toast = { id: number; text: string; icon?: IconName; action?: { label: string; run: () => void }; tone?: 'ok' | 'bad' };
let current: Toast | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function showToast(t: Omit<Toast, 'id'>): void {
  current = { ...t, id: ++seq };
  emit();
}
export function hideToast(id?: number): void {
  if (id !== undefined && current?.id !== id) return;
  current = null;
  emit();
}

export function ToastHost() {
  const t = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => current, () => current);
  useEffect(() => {
    if (!t) return undefined;
    const timer = setTimeout(() => hideToast(t.id), t.action ? 5000 : 2600);
    return () => clearTimeout(timer);
  }, [t]);
  if (!t) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, bottom: 96, alignItems: 'center' }}>
      <Animated.View
        key={t.id}
        entering={FadeInDown.springify().damping(16)}
        exiting={FadeOutDown.duration(160)}
        accessibilityLiveRegion="polite"
        style={{
          flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.snack, borderRadius: 14,
          paddingVertical: 11, paddingHorizontal: 14, maxWidth: 520, width: '100%',
          shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6,
        }}
      >
        <Ionicons name={t.icon ?? (t.tone === 'bad' ? 'alert-circle' : 'checkmark-circle')} size={20} color={t.tone === 'bad' ? '#ff8a80' : colors.greenOnDark} />
        <Text style={{ flex: 1, fontFamily: font.medium, fontSize: 14, color: colors.white }} numberOfLines={2}>{t.text}</Text>
        {t.action ? (
          <Pressable onPress={() => { t.action!.run(); hideToast(t.id); }} accessibilityRole="button" hitSlop={8}>
            <Text style={{ fontFamily: font.bold, fontSize: 14, color: colors.greenOnDark }}>{t.action.label}</Text>
          </Pressable>
        ) : null}
      </Animated.View>
    </View>
  );
}
