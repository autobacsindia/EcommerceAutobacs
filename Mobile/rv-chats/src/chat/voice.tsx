/**
 * Voice messages (WhatsApp-style): record in the typing bar, play in the bubble.
 *
 * Loaded only where the binary has expo-audio (see VoiceGate in Composer /
 * MessageBubble): an older APK that receives this code over the air keeps
 * working, it just doesn't offer voice.
 *
 * Recording is AAC in an .m4a at 64 kbps mono — about 0.5 MB a minute, well
 * under the 10 MB file cap even at the 5-minute limit — uploaded through the
 * normal attachment path, so the server checks the bytes like any other file.
 */
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming, FadeIn } from 'react-native-reanimated';
import {
  AudioModule, AudioQuality, IOSOutputFormat, setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus, useAudioRecorder,
  useAudioRecorderState, type RecordingOptions,
} from 'expo-audio';
import type { Attachment, LocalFile } from '../api/types';
import { fileSource } from '../api';
import { nextVoiceRate, VOICE_MAX_MS, VOICE_MIN_MS, voiceClock, type VoiceRate } from '../lib/files';
import { colors, font } from '../theme';
import { pressHaptic, successHaptic, tapHaptic } from './haptics';
import { Pressable, Text } from '../ui/selectable';

const VOICE: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 44100,
  numberOfChannels: 1,
  bitRate: 64000,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM },
  web: { mimeType: 'audio/mp4', bitsPerSecond: 64000 },
};

/** Recording back off: sound goes to the loudspeaker again, not the earpiece. */
const playbackMode = () => setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});

export type RecorderHandle = { finish: (send: boolean) => void };

/**
 * The typing bar while recording: a pulsing red dot and the time. Held: "slide
 * to cancel" (the microphone under the finger decides — MicButton). Locked: a
 * bin to throw it away and the send arrow. Mounted only while recording — it
 * starts on mount, and leaving the chat mid-recording throws the recording away.
 */
export function VoiceRecorder({ ref, held = false, onSend, onCancel }: {
  ref?: Ref<RecorderHandle>;
  held?: boolean;
  onSend: (f: LocalFile) => void;
  onCancel: () => void;
}) {
  const recorder = useAudioRecorder(VOICE);
  const state = useAudioRecorderState(recorder, 250);
  const [ready, setReady] = useState(false);
  const done = useRef(false);
  const startedAt = useRef(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      // Left the chat while the permission prompt was open: do nothing more.
      if (!alive || done.current) return;
      if (!perm.granted) {
        Alert.alert('Microphone is off', 'Allow the microphone for RV Chat in your phone settings to send voice messages.');
        onCancel();
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (!alive || done.current) {
        void playbackMode();
        return;
      }
      await recorder.prepareToRecordAsync();
      if (!alive || done.current) return;
      recorder.record();
      startedAt.current = Date.now();
      pressHaptic();
      setReady(true);
    })().catch((e) => {
      if (!alive) return; // the recorder was released on the way out; nothing to tell
      Alert.alert('Could not record', e instanceof Error ? e.message : 'Please try again.');
      onCancel();
    });
    return () => {
      alive = false;
      // Left the screen mid-recording: stop and drop it.
      if (!done.current) void recorder.stop().catch(() => {}).finally(playbackMode);
    };
    // Once per mount: a new recording is a new mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const finish = async (send: boolean) => {
    if (done.current) return;
    done.current = true;
    // The clock, not the recorder's last report (up to a quarter second old when the finger lifts).
    const ms = startedAt.current ? Date.now() - startedAt.current : 0;
    try {
      await recorder.stop();
    } catch {
      // Already stopped (the time limit): the file is there all the same.
    }
    await playbackMode();
    const uri = recorder.uri;
    if (!send) {
      tapHaptic();
      onCancel();
      return;
    }
    if (!uri || ms < VOICE_MIN_MS) {
      Alert.alert('Too short', 'Hold the microphone while you speak, and let go to send.');
      onCancel();
      return;
    }
    successHaptic();
    onSend({ uri, name: `voice-message-${Date.now()}.m4a`, mime: 'audio/mp4' });
  };

  useImperativeHandle(ref, () => ({ finish: (send) => void finish(send) }));

  // The limit: stop and send what was said, so nothing is lost.
  useEffect(() => {
    if (ready && state.durationMillis >= VOICE_MAX_MS) void finish(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, state.durationMillis]);

  const pulse = useSharedValue(1);
  useEffect(() => {
    pulse.value = withRepeat(withTiming(0.25, { duration: 650 }), -1, true);
  }, [pulse]);
  const dot = useAnimatedStyle(() => ({ opacity: pulse.value }));

  return (
    <Animated.View entering={FadeIn.duration(150)} style={styles.recBar}>
      {held ? null : (
        <Pressable onPress={() => void finish(false)} style={styles.recIcon} accessibilityRole="button" accessibilityLabel="Delete recording" hitSlop={6}>
          <Ionicons name="trash-outline" size={22} color={colors.bad} />
        </Pressable>
      )}
      <View style={styles.recBox} accessibilityLiveRegion="polite" accessibilityLabel={`Recording, ${voiceClock(state.durationMillis)}`}>
        <Animated.View style={[styles.recDot, dot]} />
        <Text style={styles.recTime}>{voiceClock(state.durationMillis)}</Text>
        <Text style={styles.recHint} numberOfLines={1}>{!ready ? 'Starting…' : held ? '‹ Slide to cancel' : 'Recording…'}</Text>
      </View>
      {held ? null : (
        <Pressable
          onPress={() => void finish(true)}
          disabled={!ready}
          style={[styles.send, !ready && { opacity: 0.5 }]}
          accessibilityRole="button"
          accessibilityLabel="Send voice message"
        >
          <Ionicons name="send" size={19} color={colors.white} style={{ marginLeft: 3 }} />
        </Pressable>
      )}
    </Animated.View>
  );
}

/** A fixed, gentle "waveform" (the file has no level data): bars of varied height that fill as it plays. */
const BARS = [6, 11, 16, 9, 20, 14, 7, 18, 12, 22, 10, 15, 8, 19, 13, 17, 9, 21, 11, 6, 14, 18, 10, 16, 7, 12];

/** The voice message playing right now (any bubble), so a second one does not talk over it. */
let nowPlaying: { pause: () => void } | null = null;

/** Play / pause, progress and length inside a message bubble. */
export function VoicePlayer({ a, mine }: { a: Attachment; mine: boolean }) {
  const [source, setSource] = useState<{ uri: string; headers: Record<string, string> } | null>(null);
  useEffect(() => {
    let alive = true;
    // The file sits behind sign-in (only people in the chat may read it).
    void fileSource(a.url).then((s) => alive && setSource(s)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [a.url]);
  const player = useAudioPlayer(source, { updateInterval: 200 });
  const status = useAudioPlayerStatus(player);
  const duration = status.duration > 0 ? status.duration : 0;
  const progress = duration ? Math.min(1, status.currentTime / duration) : 0;
  const ended = duration > 0 && status.currentTime >= duration - 0.05;
  // WhatsApp's speed button: 1× → 1.5× → 2×, shown while playing or paused part-way.
  const [rate, setRate] = useState<VoiceRate>(1);
  const changeRate = () => {
    tapHaptic();
    const next = nextVoiceRate(rate);
    setRate(next);
    try {
      player.setPlaybackRate(next);
    } catch {
      /* not supported on this phone: plays at normal speed */
    }
  };

  const toggle = () => {
    tapHaptic();
    if (status.playing) {
      player.pause();
      return;
    }
    if (ended) void player.seekTo(0);
    void playbackMode();
    // One voice message at a time: starting this one stops whichever was playing.
    if (nowPlaying && nowPlaying !== player) {
      try {
        nowPlaying.pause();
      } catch {
        /* that bubble has left the screen and its player is gone */
      }
    }
    nowPlaying = player;
    try {
      player.setPlaybackRate(rate);
    } catch {
      /* normal speed */
    }
    player.play();
  };

  // White play icon on top: ink2 is near-white in dark mode, so others' messages use mutedBadge.
  const tint = mine ? colors.green : colors.mutedBadge;
  return (
    <View style={styles.player}>
      <Pressable
        onPress={toggle}
        disabled={!source}
        style={[styles.playBtn, { backgroundColor: tint }, !source && { opacity: 0.5 }]}
        accessibilityRole="button"
        accessibilityLabel={status.playing ? 'Pause voice message' : 'Play voice message'}
      >
        <Ionicons name={status.playing ? 'pause' : 'play'} size={18} color={colors.white} style={status.playing ? null : { marginLeft: 2 }} />
      </Pressable>
      <View style={{ flex: 1, gap: 3 }}>
        <View style={styles.wave} accessibilityElementsHidden>
          {BARS.map((h, i) => (
            <View
              key={i}
              style={[styles.bar, { height: h, backgroundColor: i / BARS.length < progress ? tint : colors.track }]}
            />
          ))}
        </View>
        <Text style={styles.playTime}>
          {status.playing || (status.currentTime > 0 && !ended) ? voiceClock(status.currentTime * 1000) : voiceClock(duration * 1000)}
        </Text>
      </View>
      {status.playing || (status.currentTime > 0 && !ended) ? (
        <Pressable onPress={changeRate} style={styles.rate} accessibilityRole="button" accessibilityLabel={`Speed ${rate} times. Tap to change`} hitSlop={6}>
          <Text style={styles.rateText}>{rate}×</Text>
        </Pressable>
      ) : (
        <Ionicons name="mic" size={18} color={mine ? colors.green : colors.muted} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  recBar: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  recIcon: { width: 44, height: 48, alignItems: 'center', justifyContent: 'center' },
  recBox: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderRadius: 24, paddingHorizontal: 16,
    backgroundColor: colors.surface, elevation: 1, shadowColor: colors.shadow, shadowOpacity: 0.08, shadowRadius: 1, shadowOffset: { width: 0, height: 1 },
  },
  recDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.bad },
  recTime: { fontFamily: font.bold, fontSize: 16, color: colors.ink, fontVariant: ['tabular-nums'] },
  recHint: { flex: 1, fontFamily: font.regular, fontSize: 13.5, color: colors.muted },
  send: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
  player: { flexDirection: 'row', alignItems: 'center', gap: 10, width: 240, maxWidth: '100%', paddingVertical: 4, marginBottom: 2 },
  playBtn: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 24 },
  bar: { width: 3, borderRadius: 1.5 },
  rate: { minWidth: 34, height: 22, borderRadius: 11, backgroundColor: colors.mutedBadge, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  rateText: { fontFamily: font.bold, fontSize: 11.5, color: colors.white },
  playTime: { fontFamily: font.regular, fontSize: 11.5, color: colors.muted, fontVariant: ['tabular-nums'] },
});
