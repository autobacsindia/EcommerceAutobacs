/**
 * Plays one call recording inside the app: play, pause, a bar to tap for a point,
 * back and forward 10 s, time played and total, loading, and a plain error with
 * "Try again".
 *
 * - Shown only when the server says `canPlay`; the server checks again on every
 *   request and its own words show when it says no.
 * - The sign-in goes as a header, never in the address.
 * - One recording at a time. It stops when the screen is left, on sign-out, and
 *   pauses for a phone call without starting again by itself.
 * - No download or share, no background playback, no lock-screen controls, and
 *   nothing is logged. The audio streams; nothing is saved on the phone.
 * - On installs without the audio part (older versions that got this code over
 *   the air) it keeps the old "play it on RV web" line.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { gtmApi } from '../api';
import {
  formatClock, LOAD_FAILED, nextStep, PAUSED_FOR_CALL, PLAY_FAILED, probeRecording, seekTarget, skipTarget, START_GRACE_MS,
} from '../lib/recording';
import { colors, radius, spacing } from '../theme';
import { Button, T } from '../ui';
import { Pressable } from '../ui/selectable';
import { audio, claimPlayback, releasePlayback, type Player } from './audio';

type Phase = 'idle' | 'checking' | 'ready' | 'error';
type Clock = { now: number; total: number; playing: boolean; buffering: boolean; loaded: boolean };
const STOPPED: Clock = { now: 0, total: 0, playing: false, buffering: false, loaded: false };

export function RecordingPlayer({ callId, durationSec }: { callId: string; durationSec?: number }) {
  if (!audio()) return <T kind="caption">Recording: play it on RV web (Calls).</T>;
  return <Controls callId={callId} durationSec={durationSec} />;
}

function Controls({ callId, durationSec }: { callId: string; durationSec?: number }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState('');
  const [note, setNote] = useState('');
  const [clock, setClock] = useState<Clock>(STOPPED);
  const [barWidth, setBarWidth] = useState(0);
  const player = useRef<Player | null>(null);
  const want = useRef(false);
  const playPressedAt = useRef(0);
  const alive = useRef(true);
  const owner = useRef({ stop: () => undefined as void });

  const stop = useCallback(() => {
    want.current = false;
    const p = player.current;
    player.current = null;
    releasePlayback(owner.current);
    if (p) {
      try { p.pause(); } catch { /* already released */ }
      try { p.remove(); } catch { /* already released */ }
    }
    if (alive.current) {
      setClock(STOPPED);
      setPhase('idle');
      setNote('');
    }
  }, []);
  useEffect(() => { owner.current.stop = stop; }, [stop]);

  // Leaving the screen (or this card scrolling away and unmounting) stops it.
  useFocusEffect(useCallback(() => () => stop(), [stop]));
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; stop(); };
  }, [stop]);

  const start = useCallback(async () => {
    const lib = audio();
    if (!lib) return;
    setPhase('checking');
    setMessage('');
    setNote('');
    try {
      let src = await gtmApi.recordingSource(callId);
      let probe = await probeRecording(fetch, src.uri, src.headers);
      if (!probe.ok && probe.status === 401) {
        // An expired sign-in: one ordinary request refreshes it, then ask again.
        await gtmApi.callSummary().catch(() => undefined);
        src = await gtmApi.recordingSource(callId);
        probe = await probeRecording(fetch, src.uri, src.headers);
      }
      if (!alive.current) return;
      if (!probe.ok) {
        setMessage(probe.message);
        setPhase('error');
        return;
      }
      claimPlayback(owner.current);
      const p = lib.createAudioPlayer({ uri: src.uri, headers: src.headers }, { updateInterval: 500 });
      player.current = p;
      p.addListener('playbackStatusUpdate', (s) => {
        if (player.current !== p || !alive.current) return;
        if (s.error) {
          stop();
          setMessage(PLAY_FAILED);
          setPhase('error');
          return;
        }
        const step = nextStep(s, want.current, Date.now() - playPressedAt.current > START_GRACE_MS);
        if (step === 'pause') p.pause();
        if (step === 'interrupted') { want.current = false; setNote(PAUSED_FOR_CALL); }
        if (step === 'finished') {
          want.current = false;
          p.pause();
          void p.seekTo(0).catch(() => undefined);
        }
        setClock({
          now: step === 'finished' ? 0 : s.currentTime,
          total: s.duration > 0 ? s.duration : (durationSec ?? 0),
          playing: step === 'pause' || step === 'finished' ? false : s.playing,
          buffering: s.isBuffering,
          loaded: s.isLoaded,
        });
      });
      want.current = true;
      playPressedAt.current = Date.now();
      p.play();
      setPhase('ready');
    } catch {
      if (!alive.current) return;
      stop();
      setMessage(LOAD_FAILED);
      setPhase('error');
    }
  }, [callId, durationSec, stop]);

  const toggle = () => {
    const p = player.current;
    if (!p) { void start(); return; }
    if (want.current) {
      want.current = false;
      p.pause();
      setClock((c) => ({ ...c, playing: false }));
    } else {
      claimPlayback(owner.current);
      want.current = true;
      playPressedAt.current = Date.now();
      setNote('');
      p.play();
    }
  };

  const seek = (to: number) => {
    const p = player.current;
    if (!p) return;
    setClock((c) => ({ ...c, now: to }));
    void p.seekTo(to).catch(() => undefined);
  };
  const onBar = (x: number) => seek(seekTarget(barWidth ? x / barWidth : 0, clock.total));
  const onLayout = (e: LayoutChangeEvent) => setBarWidth(e.nativeEvent.layout.width);

  if (phase === 'error') {
    return (
      <View style={{ gap: spacing.xs }}>
        <T kind="small" style={{ color: colors.bad }}>{message}</T>
        <Button label="Try again" icon="refresh" onPress={() => void start()} />
      </View>
    );
  }

  if (phase === 'idle') {
    return <Button label="Play recording" icon="play" onPress={() => void start()} />;
  }

  const loading = phase === 'checking' || (!clock.loaded && !clock.playing) || clock.buffering;
  const fraction = clock.total > 0 ? Math.min(1, clock.now / clock.total) : 0;
  const playing = clock.playing;
  return (
    <View style={{ gap: spacing.xs }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Button
          label={playing ? 'Pause' : 'Play'}
          icon={playing ? 'pause' : 'play'}
          variant="primary"
          loading={phase === 'checking'}
          onPress={toggle}
        />
        <Button label="−10 s" variant="ghost" onPress={() => seek(skipTarget(clock.now, -10, clock.total))} />
        <Button label="+10 s" variant="ghost" onPress={() => seek(skipTarget(clock.now, 10, clock.total))} />
      </View>
      <Pressable
        onPress={(e) => onBar(e.nativeEvent.locationX)}
        onLayout={onLayout}
        accessibilityRole="adjustable"
        accessibilityLabel="Recording position"
        accessibilityValue={{ text: `${formatClock(clock.now)} of ${formatClock(clock.total)}` }}
        style={{ paddingVertical: spacing.sm }}
      >
        <View style={{ height: 6, borderRadius: radius.pill, backgroundColor: colors.line, overflow: 'hidden' }}>
          <View style={{ width: `${fraction * 100}%`, height: 6, backgroundColor: colors.primary }} />
        </View>
      </Pressable>
      <T kind="caption">
        {formatClock(clock.now)} / {clock.total ? formatClock(clock.total) : '–:––'}
        {loading ? ' · loading…' : ''}
        {note ? ` · ${note}` : ''}
      </T>
    </View>
  );
}
