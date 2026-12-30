/**
 * The call on screen — drawn over every page by CallProvider, so a call
 * survives moving around the app.
 *
 *  - Someone is calling: full screen, their photo with a soft pulse, Decline / Answer.
 *  - Voice call: light screen in the app's colours, their photo, timer, and
 *    Speaker / Mute / End.
 *  - Video call: their video full screen (dark surround, like the camera
 *    screen), my own small picture in the corner, and Flip / Camera / Mute /
 *    Speaker / End.
 *  - Minimised: a green "Return to call · 2:14" bar on top, so you can read or
 *    send messages during a call.
 *  - Rejoin (app reopened during a call) and the short "Call ended" card.
 */
import { useEffect, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { selectionHaptic } from '../chat/haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { colors, font, radius, spacing } from '../theme';
import { Avatar } from '../ui/chat';
import { formatDuration } from './callState';
import { remoteVideoUrl, streamUrl, videoView } from './media';
import { useCalls } from './CallProvider';
import { Pressable, Text } from '../ui/selectable';

type IconName = keyof typeof Ionicons.glyphMap;

/** react-native-webrtc's video view; null in Expo Go / the web preview (no video there). */
const Video = videoView();

/**
 * Seconds since the call connected, ticking once a second while `on`. Counted
 * from when THIS phone saw it connect: the server's answeredAt compared with a
 * phone clock that runs fast or slow showed 0:00 for minutes, or extra time.
 */
function useElapsed(from: string | null | undefined, on: boolean): number {
  const key = on && from ? from : null;
  const [tick, setTick] = useState<{ key: string | null; s: number }>({ key: null, s: 0 });
  useEffect(() => {
    if (!key) return undefined;
    const start = Date.now();
    const t = setInterval(() => setTick({ key, s: Math.floor((Date.now() - start) / 1000) }), 1000);
    return () => clearInterval(t);
  }, [key]);
  return key && tick.key === key ? tick.s : 0;
}

function RoundButton({
  icon, label, onPress, active = false, tone = 'plain', size = 60, dark = false,
}: {
  icon: IconName; label: string; onPress: () => void; active?: boolean; tone?: 'plain' | 'end' | 'answer'; size?: number; dark?: boolean;
}) {
  const bg =
    tone === 'end' ? colors.bad : tone === 'answer' ? colors.green : active ? (dark ? colors.white : colors.green) : dark ? 'rgba(255,255,255,0.16)' : colors.surface;
  const fg = tone !== 'plain' ? colors.white : active ? (dark ? colors.cam : colors.white) : dark ? colors.white : colors.ink;
  return (
    <View style={styles.btnWrap}>
      <Pressable
        onPress={() => {
          selectionHaptic();
          onPress();
        }}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={tone === 'plain' ? { selected: active } : undefined}
        hitSlop={6}
        style={({ pressed }) => [
          styles.btn,
          { width: size, height: size, borderRadius: size / 2, backgroundColor: bg },
          !dark && tone === 'plain' && !active && styles.btnRaised,
          pressed && { opacity: 0.75, transform: [{ scale: 0.96 }] },
        ]}
      >
        <Ionicons name={icon} size={size * 0.42} color={fg} style={tone === 'end' && icon === 'call' ? styles.hangUp : undefined} />
      </Pressable>
      <Text style={[styles.btnLabel, dark && { color: colors.white }]} maxFontSizeMultiplier={1.3} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/** Their photo with a soft, slow pulse while ringing. */
function PulsingAvatar({ name, url, pulse }: { name: string; url?: string | null; pulse: boolean }) {
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = pulse ? withRepeat(withTiming(1, { duration: 1600, easing: Easing.out(Easing.quad) }), -1, false) : 0;
  }, [pulse, p]);
  const ring = useAnimatedStyle(() => ({ opacity: pulse ? 0.45 * (1 - p.value) : 0, transform: [{ scale: 1 + p.value * 0.45 }] }));
  return (
    <View style={styles.avatarBox}>
      <Animated.View style={[styles.pulse, ring]} />
      <Avatar name={name} url={url} size={128} />
    </View>
  );
}

export function CallScreen() {
  const calls = useCalls();
  const insets = useSafeAreaInsets();
  const state = calls?.state;
  const phase = state?.phase ?? 'idle';
  const connected = phase === 'connected' || phase === 'reconnecting';
  const seconds = useElapsed(state?.call?.answeredAt, connected);
  // Android back while a call fills the screen: tuck the call into its bar
  // (the call carries on) instead of acting on the screen hidden underneath.
  const fills = !state?.minimised && ['outgoing', 'connecting', 'connected', 'reconnecting'].includes(phase);
  const minimise = calls?.minimise;
  const overLock = !!calls?.overLock;
  useEffect(() => {
    if (!fills || !minimise) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      // On a locked phone there is nothing to go back to but the call.
      if (!overLock) minimise(true);
      return true;
    });
    return () => sub.remove();
  }, [fills, minimise, overLock]);
  if (!calls || !state || phase === 'idle') return null;

  const peer = state.peer;
  const name = peer?.name || 'Your colleague';
  const video = state.call?.media === 'video';
  const kind = video ? 'video call' : 'voice call';

  // ── ended / error ──
  if (phase === 'ended') {
    return (
      <View style={[styles.toastWrap, { top: insets.top + 8 }]} pointerEvents="box-none">
        <Pressable style={styles.toast} onPress={calls.dismiss} accessibilityRole="alert" accessibilityLabel={state.notice ?? 'Call ended'}>
          <View style={[styles.toastIcon, { backgroundColor: colors.badSoft }]}>
            <Ionicons name="call" size={16} color={colors.bad} style={{ transform: [{ rotate: '135deg' }] }} />
          </View>
          <Text style={styles.toastText}>{state.notice ?? 'Call ended'}</Text>
          <Ionicons name="close" size={18} color={colors.muted} />
        </Pressable>
      </View>
    );
  }

  // ── a call of mine is live on another device / before the app restarted ──
  if (phase === 'rejoin') {
    return (
      <View style={[styles.toastWrap, { top: insets.top + 8 }]} pointerEvents="box-none">
        <View style={styles.toast}>
          <View style={[styles.toastIcon, { backgroundColor: colors.greenSoft }]}>
            <Ionicons name={video ? 'videocam' : 'call'} size={16} color={colors.green} />
          </View>
          <Text style={styles.toastText} numberOfLines={2}>{`You're in a ${kind} with ${name}`}</Text>
          <Pressable onPress={() => void calls.rejoin()} style={styles.pill} accessibilityRole="button" accessibilityLabel="Rejoin the call">
            <Text style={styles.pillText}>Rejoin</Text>
          </Pressable>
          <Pressable onPress={calls.dismiss} hitSlop={10} accessibilityRole="button" accessibilityLabel="Hide this">
            <Ionicons name="close" size={18} color={colors.muted} />
          </Pressable>
        </View>
      </View>
    );
  }

  // ── minimised: a bar on top, the app usable underneath ──
  if (state.minimised && phase !== 'incoming' && !overLock) {
    return (
      <Pressable
        onPress={() => calls.minimise(false)}
        style={[styles.bar, { paddingTop: insets.top + 6 }]}
        accessibilityRole="button"
        accessibilityLabel={`Return to the call with ${name}`}
      >
        <Ionicons name={video ? 'videocam' : 'call'} size={15} color={colors.white} />
        <Text style={styles.barText} numberOfLines={1}>
          {connected ? `Return to call · ${formatDuration(seconds)}` : `Calling ${name}…`}
        </Text>
      </Pressable>
    );
  }

  const status =
    calls.answering ? 'Connecting…'
      : phase === 'incoming' ? `Incoming ${kind}`
      : phase === 'outgoing' ? 'Ringing…'
        : phase === 'connecting' ? 'Connecting…'
          : phase === 'reconnecting' ? 'Reconnecting…'
            : formatDuration(seconds);

  const remoteUrl = remoteVideoUrl(calls.remoteStream);
  const localUrl = streamUrl(calls.localStream);
  const showRemoteVideo = !!(video && Video && remoteUrl && connected);
  const dark = video && phase !== 'incoming';

  return (
    <View style={[styles.full, dark ? styles.fullDark : styles.fullLight]} accessibilityViewIsModal>
      {showRemoteVideo && Video ? <Video streamURL={remoteUrl!} style={StyleSheet.absoluteFill} objectFit="cover" zOrder={0} /> : null}

      <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]}>
        {phase !== 'incoming' && !overLock ? (
          <Pressable onPress={() => calls.minimise(true)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Minimise the call" style={styles.topBtn}>
            <Ionicons name="chevron-down" size={24} color={dark ? colors.white : colors.ink} />
          </Pressable>
        ) : (
          <View style={styles.topBtn} />
        )}
        <View style={styles.lock}>
          <Ionicons name="lock-closed" size={11} color={dark ? colors.camText : colors.muted} />
          <Text style={[styles.lockText, dark && { color: colors.camText }]}>Autobacs staff call</Text>
        </View>
        <View style={styles.topBtn} />
      </View>

      {showRemoteVideo ? (
        <View style={styles.videoHead}>
          <Text style={[styles.name, styles.onDark]} numberOfLines={1}>{name}</Text>
          <Text style={[styles.status, styles.onDark]}>{status}</Text>
        </View>
      ) : (
        <View style={styles.centre}>
          <PulsingAvatar name={name} url={peer?.avatarUrl} pulse={(phase === 'incoming' && !calls.answering) || phase === 'outgoing'} />
          <Text style={[styles.name, dark && styles.onDark]} numberOfLines={2}>{name}</Text>
          <Text style={[styles.status, dark && styles.onDark]} accessibilityLiveRegion="polite">{status}</Text>
        </View>
      )}

      {/* my own camera, small, top right */}
      {video && Video && localUrl && !calls.cameraOff && phase !== 'incoming' ? (
        <View style={[styles.self, { top: insets.top + 56 }]}>
          <Video streamURL={localUrl} style={StyleSheet.absoluteFill} objectFit="cover" mirror zOrder={1} />
        </View>
      ) : null}

      <View style={[styles.controls, { paddingBottom: insets.bottom + spacing.xl }, dark && styles.controlsDark]}>
        {phase === 'incoming' && calls.answering ? null : phase === 'incoming' ? (
          <View style={styles.row}>
            <RoundButton icon="close" label="Decline" tone="end" size={70} onPress={() => void calls.decline()} />
            <RoundButton icon={video ? 'videocam' : 'call'} label="Answer" tone="answer" size={70} onPress={() => void calls.answer()} />
          </View>
        ) : (
          <View style={styles.row}>
            {video ? <RoundButton icon="camera-reverse-outline" label="Flip" dark={dark} onPress={calls.flipCamera} /> : null}
            {video ? (
              <RoundButton
                icon={calls.cameraOff ? 'videocam-off' : 'videocam-outline'}
                label={calls.cameraOff ? 'Camera off' : 'Camera'}
                active={calls.cameraOff}
                dark={dark}
                onPress={calls.toggleCamera}
              />
            ) : null}
            <RoundButton icon={calls.muted ? 'mic-off' : 'mic-outline'} label={calls.muted ? 'Muted' : 'Mute'} active={calls.muted} dark={dark} onPress={calls.toggleMute} />
            <RoundButton icon={calls.speaker ? 'volume-high' : 'volume-medium-outline'} label="Speaker" active={calls.speaker} dark={dark} onPress={calls.toggleSpeaker} />
            <RoundButton icon="call" label="End" tone="end" dark={dark} onPress={() => void calls.hangUp()} />
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  full: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 100, elevation: 100 },
  fullLight: { backgroundColor: colors.greenSoft },
  fullDark: { backgroundColor: colors.cam },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg },
  topBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  lock: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  lockText: { fontFamily: font.medium, fontSize: 12, color: colors.muted },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, paddingHorizontal: spacing.xl, paddingBottom: 40 },
  videoHead: { flex: 1, alignItems: 'center', paddingTop: spacing.md, gap: 2 },
  avatarBox: { width: 180, height: 180, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm },
  pulse: { position: 'absolute', width: 128, height: 128, borderRadius: 64, backgroundColor: colors.green },
  name: { fontFamily: font.heading, fontSize: 26, lineHeight: 32, color: colors.ink, textAlign: 'center' },
  status: { fontFamily: font.medium, fontSize: 16, color: colors.muted, fontVariant: ['tabular-nums'] },
  onDark: {
    color: colors.white, textShadowColor: 'rgba(0,0,0,0.45)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 1 },
  },
  self: {
    position: 'absolute', right: spacing.lg, width: 104, height: 150, borderRadius: radius.lg, overflow: 'hidden',
    backgroundColor: colors.cam, borderWidth: 2, borderColor: 'rgba(255,255,255,0.7)',
  },
  controls: { paddingTop: spacing.xl, paddingHorizontal: spacing.lg },
  controlsDark: { backgroundColor: 'rgba(0,0,0,0.35)', borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  row: { flexDirection: 'row', justifyContent: 'space-evenly', alignItems: 'flex-start', maxWidth: 520, width: '100%', alignSelf: 'center' },
  btnWrap: { alignItems: 'center', gap: 6, minWidth: 64 },
  btn: { alignItems: 'center', justifyContent: 'center' },
  hangUp: { transform: [{ rotate: '135deg' }] },
  btnRaised: {
    elevation: 2, shadowColor: colors.shadow, shadowOpacity: 0.12, shadowRadius: 6, shadowOffset: { width: 0, height: 2 },
  },
  btnLabel: { fontFamily: font.medium, fontSize: 12, color: colors.ink2 },
  bar: {
    position: 'absolute', left: 0, right: 0, top: 0, zIndex: 100, elevation: 100, backgroundColor: colors.green,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingBottom: 8,
  },
  barText: { fontFamily: font.bold, fontSize: 14, color: colors.white },
  toastWrap: { position: 'absolute', left: spacing.md, right: spacing.md, zIndex: 100, elevation: 100, alignItems: 'center' },
  toast: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radius.lg,
    paddingVertical: 10, paddingHorizontal: spacing.md, maxWidth: 520, width: '100%',
    elevation: 6, shadowColor: colors.shadow, shadowOpacity: 0.16, shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
  },
  toastIcon: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  toastText: { flex: 1, fontFamily: font.medium, fontSize: 14, color: colors.ink },
  pill: { backgroundColor: colors.green, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 7 },
  pillText: { fontFamily: font.bold, fontSize: 13, color: colors.white },
});
