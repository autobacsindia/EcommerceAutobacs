/**
 * The Hilux starting up and idling while the 3D garage is open (rules in engineSound.ts).
 *
 * - Once the garage has opened: the start-up plays, then the idle loops until
 *   the screen loses focus or unmounts; pauses while the app is in the background.
 * - Mute is remembered on this phone; Settings → Sounds (off, or volume 0)
 *   silences it too, and its volume sets how loud the engine is.
 * - Plays nicely with the phone: it honours the iPhone silent switch and mixes
 *   with (never stops) the customer's music or a call.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { createEngineController, type EngineController } from './engineSound';
import { effectiveVolume, getSettings, useSettings } from '../settings';

const MUTE_KEY = 'roavion.garage.engineMuted';
// Cut from our own Hilux recording by scripts/cut-engine-recording.mjs.
const ENGINE_START = require('../../assets/sounds/engine-start.wav');
const ENGINE_IDLE = require('../../assets/sounds/engine-idle.wav');
/** When the idle loop takes over: the start-up fades out from here (FADE_FROM in the cutter script). */
const START_IDLE_HANDOFF_MS = 1900;

let mutedCache: boolean | null = null;

async function loadMuted(): Promise<boolean> {
  if (mutedCache !== null) return mutedCache;
  try {
    mutedCache = (await SecureStore.getItemAsync(MUTE_KEY)) === '1';
  } catch {
    mutedCache = false;
  }
  return mutedCache;
}

/** @param ready the garage scene has opened (the engine starts with the lights). */
export function useEngineSound(ready: boolean) {
  const [muted, setMuted] = useState<boolean | null>(mutedCache);
  const [focused, setFocused] = useState(false);
  const silenced = effectiveVolume(useSettings()) === 0;
  const engine = useRef<EngineController | null>(null);

  useEffect(() => {
    let alive = true;
    void loadMuted().then((m) => alive && setMuted(m));
    // Respect the silent switch; mix with other audio instead of interrupting it.
    void setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers', shouldPlayInBackground: false }).catch(() => {});
    engine.current = createEngineController(
      { start: () => createAudioPlayer(ENGINE_START), idle: () => createAudioPlayer(ENGINE_IDLE) },
      {
        open: false,
        foreground: AppState.currentState === 'active',
        muted: true, // until the saved choice is read
      },
      START_IDLE_HANDOFF_MS,
      undefined,
      () => effectiveVolume(getSettings()),
    );
    const sub = AppState.addEventListener('change', (s) => engine.current?.update({ foreground: s === 'active' }));
    return () => {
      alive = false;
      sub.remove();
      engine.current?.dispose();
      engine.current = null;
    };
  }, []);

  // Leaving the screen (back, another tab, a pushed screen) releases the sound.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  useEffect(() => {
    engine.current?.update({ open: focused && ready, muted: (muted ?? true) || silenced });
  }, [focused, ready, muted, silenced]);

  const toggleMute = useCallback(() => {
    const next = !(muted ?? false);
    mutedCache = next;
    setMuted(next);
    void SecureStore.setItemAsync(MUTE_KEY, next ? '1' : '0').catch(() => {});
  }, [muted]);

  return { muted: muted ?? false, toggleMute };
}
