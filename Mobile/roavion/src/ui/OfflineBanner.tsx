/**
 * "You're offline" pill, shown app-wide while the server cannot be reached.
 *
 * Mounted once in app/_layout.tsx. It is driven by src/net/connectivity.ts,
 * which the API client updates on every request, so it needs no native
 * network module. While offline it quietly re-checks every 12 seconds and
 * whenever the app returns to the foreground; once a check lands it re-runs
 * the visible screen's data and hides itself.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { isOnline, subscribe } from '../net/connectivity';
import { pingApi } from '../api/client';
import { colors, font, radius, spacing, fs } from '../theme';
import { haptic } from './motion';
import { Pressable, Text } from './selectable';

const RECHECK_MS = 12_000;

export function OfflineBanner() {
  const online = useSyncExternalStore(subscribe, isOnline, isOnline);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const [checking, setChecking] = useState(false);
  const busy = useRef(false);

  const recheck = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    try {
      if (await pingApi()) {
        // Back online: refresh whatever the customer is looking at.
        await queryClient.refetchQueries({ type: 'active' });
      }
    } finally {
      busy.current = false;
      setChecking(false);
    }
  }, [queryClient]);

  useEffect(() => {
    if (online) return;
    const timer = setInterval(recheck, RECHECK_MS);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') recheck();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [online, recheck]);

  if (online) return null;

  return (
    <View pointerEvents="box-none" style={[s.wrap, { top: insets.top + 6 }]}>
      <Animated.View entering={FadeInUp.duration(220)} exiting={FadeOutUp.duration(180)} style={s.pill} accessibilityLiveRegion="polite">
        <Ionicons name="cloud-offline-outline" size={16} color={colors.white} />
        <Text style={s.text} accessibilityRole="alert">
          You&apos;re offline
        </Text>
        <Pressable
          onPress={() => {
            haptic.light();
            recheck();
          }}
          disabled={checking}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Try to reconnect"
          style={s.retry}
        >
          <Text style={s.retryText}>{checking ? 'Checking…' : 'Retry'}</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 9000, elevation: 9000 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.inverseSurface,
    borderRadius: radius.pill,
    paddingLeft: spacing.md,
    paddingRight: 6,
    paddingVertical: 6,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  text: { color: colors.white, fontFamily: font.medium, fontSize: fs(13) },
  retry: { backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 5 },
  retryText: { color: colors.white, fontFamily: font.bold, fontSize: fs(12) },
});
