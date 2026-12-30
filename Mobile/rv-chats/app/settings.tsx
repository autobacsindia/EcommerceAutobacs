/**
 * Settings (gear on the Chats header, and on the Me tab). Everything here is kept
 * on this phone (src/settings/settings.ts) and survives restarts.
 *
 *   Appearance     Light (default) / Dark / Same as phone — applies on restart
 *   Sounds         in-app sounds on/off, their volume, vibration, Test sound
 *   Notifications  each type's on/off as the PHONE has it, with a link to change it
 *   Chats          text size, Enter key sends
 *   Storage & app  clear cache, help, version, sign out
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, Platform, StyleSheet, Switch, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { useQueryClient } from '@tanstack/react-query';
import { useSession } from '../src/auth/session';
import { useCalls } from '../src/calls/CallProvider';
import { fullScreenCalls, openFullScreenCallSettings } from '../src/calls/nativeCalls';
import { colors, font, radius, scheme, spacing, useWallpaper, WALLPAPERS } from '../src/theme';
import { Button, Card, Screen, T } from '../src/ui';
import {
  bootSettings, CHAT_TEXT, updateSettings, useSettings, VOLUME_STEPS, WALLPAPER_CHOICES, type Settings, type TextSize, type ThemeChoice,
} from '../src/settings/settings';
import { playSound } from '../src/settings/sounds';
import { clearFileCache, prettyBytes, restartApp } from '../src/settings/device';
import { draftFileUris } from '../src/lib/drafts';
import { unsentFileUris, unsentWarning } from '../src/lib/outbox';
import {
  myPushToken, NOTIFICATION_TYPES, notificationChannelStates, openNotificationSettings, pushPermission, type ChannelState, type PushPermission,
} from '../src/push/push';
import { tapHaptic } from '../src/chat/haptics';
import { canUseAppLock, confirmIdentity } from '../src/settings/AppLock';
import { api, errorMessage } from '../src/api';
import { pauseChoices, pausedLine } from '../src/lib/format';
import { Pressable, Text } from '../src/ui/selectable';

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Same as phone' },
];
const SIZES: { value: TextSize; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Large' },
];

export default function SettingsScreen() {
  const s = useSettings();
  const wallpaper = useWallpaper();
  const calls = useCalls();
  const set = (patch: Partial<Settings>) => void updateSettings(patch);

  const chooseTheme = (theme: ThemeChoice) => {
    if (theme === s.theme) return;
    tapHaptic();
    void updateSettings({ theme });
    if (theme === bootSettings().theme) return; // back to what is showing: nothing to restart
    if (calls?.busy) {
      Alert.alert('Saved', 'The new colours will show the next time RV Chat starts. Finish your call first.');
      return;
    }
    Alert.alert('Restart RV Chat?', 'The new colours show after a quick restart. Your chats and drafts stay as they are.', [
      { text: 'Later', style: 'cancel' },
      { text: 'Restart now', onPress: () => void restartApp() },
    ]);
  };

  return (
    <Screen>
      <Section title="Appearance" icon="color-palette-outline">
        <Segmented options={THEMES} value={s.theme} onChange={chooseTheme} label="Colours" />
        <T kind="small">
          {s.theme !== bootSettings().theme
            ? 'Changes after RV Chat restarts.'
            : s.theme === 'system'
              ? `Follows your phone (now ${scheme === 'dark' ? 'dark' : 'light'}). Checked each time the app starts.`
              : 'Light matches the Autobacs website.'}
        </T>
      </Section>

      <Section title="Sounds and vibration" icon="volume-medium-outline">
        <SwitchRow
          label="In-app sounds"
          hint="A pop when your message is sent, and a ding for a new message while RV Chat is open."
          value={s.sounds}
          onChange={(sounds) => set({ sounds })}
        />
        <View style={[styles.block, !s.sounds && { opacity: 0.45 }]} pointerEvents={s.sounds ? 'auto' : 'none'}>
          <Text style={styles.rowLabel}>Volume</Text>
          <VolumeSteps value={s.volume} onChange={(volume) => set({ volume })} />
        </View>
        <T kind="small">
          This is RV Chat’s own volume. Calls ring, and notifications sound, at your phone’s volume — use the phone’s
          volume buttons for those. Apps can’t change the phone’s volume.
        </T>
        <SwitchRow
          label="Vibration"
          hint="Small taps on long-press, reactions and new messages."
          value={s.vibration}
          onChange={(vibration) => set({ vibration })}
        />
        <Button label="Test sound" icon="play-circle-outline" onPress={() => playSound('message', { force: true })} />
      </Section>

      <NotificationsSection />

      <Section title="Chats" icon="chatbubbles-outline">
        <Text style={styles.rowLabel}>Message text size</Text>
        <Segmented options={SIZES} value={s.textSize} onChange={(textSize) => set({ textSize })} label="Message text size" />
        <View style={[styles.preview, { backgroundColor: wallpaper }]}>
          <View style={[styles.previewBubble, { backgroundColor: colors.bubbleMine }]}>
            <Text style={[{ fontFamily: font.regular, color: colors.ink }, CHAT_TEXT[s.textSize]]}>
              This is how your messages will look.
            </Text>
          </View>
        </View>
        <Text style={styles.rowLabel}>Chat wallpaper</Text>
        <View style={styles.papers} accessibilityRole="radiogroup" accessibilityLabel="Chat wallpaper">
          {WALLPAPER_CHOICES.map((w) => (
            <Pressable
              key={w}
              onPress={() => set({ wallpaper: w })}
              style={[styles.paper, { backgroundColor: WALLPAPERS[w][scheme] }, s.wallpaper === w && styles.paperOn]}
              accessibilityRole="radio"
              accessibilityState={{ selected: s.wallpaper === w }}
              accessibilityLabel={`${w[0].toUpperCase()}${w.slice(1)} wallpaper`}
            >
              {s.wallpaper === w ? <Ionicons name="checkmark" size={20} color={colors.greenText} /> : null}
            </Pressable>
          ))}
        </View>
        <SwitchRow
          label="Enter key sends"
          hint="On: the keyboard’s Enter key sends the message. Off: Enter starts a new line, and the arrow sends."
          value={s.enterToSend}
          onChange={(enterToSend) => set({ enterToSend })}
        />
      </Section>

      <PrivacySection />

      <StorageSection />
    </Screen>
  );
}

function PrivacySection() {
  const s = useSettings();
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    void canUseAppLock().then(setAvailable);
  }, []);
  const toggle = (on: boolean) => {
    if (!on) {
      updateSettings({ appLock: false });
      return;
    }
    // Prove it works before turning it on, so nobody locks themselves out.
    void confirmIdentity('Turn on App lock').then((ok) => {
      if (ok) updateSettings({ appLock: true });
    });
  };
  return (
    <Section title="Privacy" icon="lock-closed-outline">
      {available === false ? (
        <T kind="small">
          App lock needs a fingerprint, face or screen lock set up on this phone{Platform.OS === 'web' ? ' (phone app only)' : ''}.
        </T>
      ) : (
        <SwitchRow
          label="App lock"
          hint="Ask for your fingerprint, face or phone PIN to open RV Chat, and again after a minute away. Calls still come through."
          value={s.appLock}
          onChange={toggle}
        />
      )}
    </Section>
  );
}

function NotificationsSection() {
  const [permission, setPermission] = useState<PushPermission>('unsupported');
  const [states, setStates] = useState<Record<string, ChannelState>>({});
  const [fullScreen, setFullScreen] = useState(fullScreenCalls);
  const check = useCallback(() => {
    void pushPermission().then(setPermission);
    void notificationChannelStates().then((s) => {
      setStates(s);
      setFullScreen(fullScreenCalls());
    });
  }, []);
  useEffect(() => {
    check();
    // Re-read when coming back from the phone's settings page.
    const sub = AppState.addEventListener('change', (st) => st === 'active' && check());
    return () => sub.remove();
  }, [check]);

  // Pause (do not disturb) — kept on the server per phone, so a closed app stays quiet too.
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [pausedUntil, setPausedUntil] = useState<string | null>(null);
  const [pausing, setPausing] = useState(false);
  useEffect(() => {
    let alive = true;
    void myPushToken().then((t) => {
      if (!alive || !t) return;
      setPushToken(t);
      api.pushPause(t).then((r) => alive && setPausedUntil(r.pausedUntil)).catch(() => {});
    });
    return () => {
      alive = false;
    };
  }, []);
  const pause = (until: Date | null) => {
    if (!pushToken || pausing) return;
    setPausing(true);
    api.setPushPause(pushToken, until ? until.toISOString() : null)
      .then((r) => setPausedUntil(r.pausedUntil))
      .catch((e) => Alert.alert(until ? 'Not paused' : 'Not resumed', errorMessage(e)))
      .finally(() => setPausing(false));
  };
  const choosePause = () =>
    Alert.alert('Pause notifications', 'No chat notifications on this phone for a while. Calls still ring.', [
      ...pauseChoices(new Date()).map((c) => ({ text: c.label, onPress: () => pause(c.until) })),
      { text: 'Cancel', style: 'cancel' as const },
    ]);
  // The server only reports a pause still running; one set here ends in the future.
  const [openedAt] = useState(() => new Date());
  const pausedNow = !!pausedUntil;

  return (
    <Section title="Notifications" icon="notifications-outline">
      {pushToken ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.rowLabel}>{pausedNow ? pausedLine(pausedUntil!, openedAt) : 'Pause notifications'}</Text>
          <Text style={styles.rowHint}>Quiet chat notifications on this phone for a while. Calls still ring.</Text>
          <Button
            label={pausedNow ? 'Resume now' : 'Pause…'}
            icon={pausedNow ? 'notifications-outline' : 'moon-outline'}
            loading={pausing}
            onPress={() => (pausedNow ? pause(null) : choosePause())}
          />
        </View>
      ) : null}
      {permission === 'denied' ? (
        <View style={styles.alert}>
          <Ionicons name="notifications-off-outline" size={18} color={colors.bad} />
          <T kind="small" style={{ flex: 1, color: colors.bad }}>
            Notifications are off for RV Chat on this phone. Turn them on so you don’t miss messages and calls.
          </T>
        </View>
      ) : null}
      {fullScreen === 'off' ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.rowLabel}>Calls on the lock screen are off</Text>
          <Text style={styles.rowHint}>
            Your phone still rings, but it does not open the call full screen while it is locked. Tap the button, then switch
            on “Allow full screen notifications” for RV Chat.
          </Text>
          <Button label="Show calls on the lock screen" icon="call-outline" onPress={openFullScreenCallSettings} />
        </View>
      ) : null}
      {Platform.OS === 'android'
        ? NOTIFICATION_TYPES.map((t) => {
            const st = permission === 'denied' ? 'off' : states[t.channel] ?? 'unknown';
            return (
              <Pressable
                key={t.channel}
                onPress={() => void openNotificationSettings(t.channel)}
                style={({ pressed }) => [styles.navRow, pressed && { opacity: 0.6 }]}
                accessibilityRole="button"
                accessibilityLabel={`${t.label}: ${st === 'off' ? 'off' : st === 'on' ? 'on' : ''}. Change in phone settings`}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowLabel}>{t.label}</Text>
                  <Text style={styles.rowHint}>{t.hint}</Text>
                </View>
                {st === 'unknown' ? null : (
                  <Text style={[styles.state, { color: st === 'on' ? colors.green : colors.bad }]}>{st === 'on' ? 'On' : 'Off'}</Text>
                )}
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            );
          })
        : null}
      <T kind="small">
        Android keeps each switch, so it is changed on the phone’s page. To quieten one chat, open it, tap its name, and
        choose “@ only” or “Off” — that works on the website too.
      </T>
      {Platform.OS !== 'web' ? (
        <Button label="Phone notification settings" icon="settings-outline" onPress={() => void openNotificationSettings()} />
      ) : null}
    </Section>
  );
}

function StorageSection() {
  const qc = useQueryClient();
  const { signOut, accounts, me } = useSession();
  const calls = useCalls();
  const [clearing, setClearing] = useState(false);

  const clear = () =>
    Alert.alert('Clear cache?', 'Frees space taken by opened files, photos and voice clips. Your chats stay — they load again from the server.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        onPress: () => {
          setClearing(true);
          void clearFileCache([...draftFileUris(), ...unsentFileUris()])
            .then((freed) => {
              qc.removeQueries({ type: 'inactive' });
              Alert.alert('Cache cleared', freed > 0 ? `Freed ${prettyBytes(freed)}.` : 'There was nothing to clear.');
            })
            .finally(() => setClearing(false));
        },
      },
    ]);

  const help = () =>
    Alert.alert(
      'Help',
      'For a problem with RV Chat, message your team head or post in the Team Report space with a screenshot. Say what you tapped and what you expected.',
    );

  const logOut = () => {
    if (calls?.busy) {
      Alert.alert('You are in a call', 'Finish the call first, then sign out.');
      return;
    }
    const others = accounts.length > 1;
    Alert.alert('Sign out?', unsentWarning(me?.userId ?? '') + (others
      ? 'This account is removed from this phone. You will carry on as your other account.'
      : 'You will stop getting chat notifications on this phone.'), [
      { text: 'Stay', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);
  };

  return (
    <Section title="Storage and app" icon="phone-portrait-outline">
      <Button label="Clear cache" icon="trash-outline" loading={clearing} onPress={clear} />
      <Button label="Help" icon="help-circle-outline" onPress={help} />
      <Button label="Sign out" variant="danger" icon="log-out-outline" onPress={logOut} />
      <T kind="caption" style={{ textAlign: 'center' }}>RV Chat {Constants.expoConfig?.version ?? ''}</T>
    </Section>
  );
}

// ── small pieces ────────────────────────────────────────────────────────────

function Section({ title, icon, children }: { title: string; icon: keyof typeof Ionicons.glyphMap; children: React.ReactNode }) {
  return (
    <Card style={{ gap: spacing.md }}>
      <View style={styles.sectionHead}>
        <Ionicons name={icon} size={18} color={colors.green} />
        <T kind="h2">{title}</T>
      </View>
      {children}
    </Card>
  );
}

function SwitchRow({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.switchRow}>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowLabel}>{label}</Text>
        {hint ? <Text style={styles.rowHint}>{hint}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.green, false: colors.line }}
        thumbColor={colors.white}
        accessibilityLabel={label}
      />
    </View>
  );
}

function Segmented<T extends string>({
  options, value, onChange, label,
}: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <View style={styles.segment} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            style={[styles.segBtn, on && styles.segOn]}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
          >
            <Text style={[styles.segText, on && styles.segTextOn]} numberOfLines={1} maxFontSizeMultiplier={1.25}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Five steps, 20% … 100%. Swipe up/down with TalkBack to change it. */
function VolumeSteps({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const i = Math.max(0, VOLUME_STEPS.findIndex((v) => v === value));
  const step = (d: number) => onChange(VOLUME_STEPS[Math.min(VOLUME_STEPS.length - 1, Math.max(0, i + d))]);
  return (
    <View
      style={styles.volume}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Volume"
      accessibilityValue={{ min: 20, max: 100, now: Math.round(value * 100), text: `${Math.round(value * 100)} percent` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
    >
      <Ionicons name="volume-low-outline" size={18} color={colors.muted} />
      {VOLUME_STEPS.map((v, k) => (
        <Pressable key={v} onPress={() => onChange(v)} hitSlop={6} style={styles.volHit}>
          <View style={[styles.volBar, { height: 8 + k * 4 }, k <= i ? { backgroundColor: colors.green } : null]} />
        </Pressable>
      ))}
      <Ionicons name="volume-high-outline" size={18} color={colors.muted} />
      <Text style={styles.volText}>{Math.round(value * 100)}%</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  papers: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  paper: { width: 44, height: 60, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  paperOn: { borderWidth: 2, borderColor: colors.green },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  block: { gap: spacing.sm },
  rowLabel: { fontFamily: font.medium, fontSize: 15, color: colors.ink },
  rowHint: { fontFamily: font.regular, fontSize: 12.5, lineHeight: 17, color: colors.muted, marginTop: 2 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  navRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 4 },
  state: { fontFamily: font.bold, fontSize: 13 },
  alert: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: colors.badSoft, borderRadius: 10, padding: 10 },
  segment: { flexDirection: 'row', backgroundColor: colors.page, borderRadius: radius.pill, padding: 3, borderWidth: 1, borderColor: colors.line },
  segBtn: { flex: 1, paddingVertical: 8, borderRadius: radius.pill, alignItems: 'center' },
  segOn: { backgroundColor: colors.green },
  segText: { fontFamily: font.medium, fontSize: 13.5, color: colors.ink2 },
  segTextOn: { color: colors.white, fontFamily: font.bold },
  preview: { borderRadius: radius.md, padding: spacing.md, alignItems: 'flex-end' },
  previewBubble: { borderRadius: 14, borderTopRightRadius: 3, paddingHorizontal: 10, paddingVertical: 6, maxWidth: '85%' },
  volume: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  volHit: { paddingVertical: 4, justifyContent: 'flex-end', height: 32 },
  volBar: { width: 18, borderRadius: 4, backgroundColor: colors.track },
  volText: { marginLeft: 'auto', fontFamily: font.bold, fontSize: 13, color: colors.muted },
});
