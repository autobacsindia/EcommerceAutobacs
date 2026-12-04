/**
 * Watch the phone's position while Today is on screen and the app is in front,
 * for the live inside/outside sign. Stops the moment the screen loses focus or
 * the app goes to the background, so it never drains the battery in a pocket.
 *
 * Only shows: the punch still takes its own fresh reading (src/punch/capture.ts)
 * and the server decides.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as Location from 'expo-location';
import type { Fix } from '../lib/geofence';

export type LiveLocation =
  | { state: 'idle' }
  | { state: 'asking' }
  | { state: 'denied'; canAskAgain: boolean }
  | { state: 'off' }
  | { state: 'error' }
  | { state: 'ok'; fix: Fix; at: number };

export function useLiveLocation(enabled: boolean): { live: LiveLocation; retry: () => void } {
  const [live, setLive] = useState<LiveLocation>({ state: 'idle' });
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [attempt, setAttempt] = useState(0);
  const sub = useRef<Location.LocationSubscription | null>(null);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  useEffect(() => {
    const s = AppState.addEventListener('change', (st) => setActive(st === 'active'));
    return () => s.remove();
  }, []);

  useEffect(() => {
    if (!enabled || !focused || !active) return undefined;
    let cancelled = false;
    (async () => {
      try {
        let perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted' && perm.canAskAgain) {
          if (!cancelled) setLive({ state: 'asking' });
          perm = await Location.requestForegroundPermissionsAsync();
        }
        if (cancelled) return;
        if (perm.status !== 'granted') {
          setLive({ state: 'denied', canAskAgain: perm.canAskAgain });
          return;
        }
        if (!(await Location.hasServicesEnabledAsync())) {
          if (!cancelled) setLive({ state: 'off' });
          return;
        }
        const s = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.High, timeInterval: 5_000, distanceInterval: 5 },
          (pos) => {
            setLive({
              state: 'ok',
              at: pos.timestamp,
              fix: {
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                accuracyM: pos.coords.accuracy ?? null,
                mocked: pos.mocked === true,
              },
            });
          },
        );
        if (cancelled) s.remove();
        else sub.current = s;
      } catch {
        if (!cancelled) setLive({ state: 'error' });
      }
    })();
    return () => {
      cancelled = true;
      sub.current?.remove();
      sub.current = null;
    };
  }, [enabled, focused, active, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { live, retry };
}
