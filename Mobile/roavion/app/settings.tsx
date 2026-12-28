/**
 * Settings — opened from the gear on the Account tab.
 *
 * Everything here is saved on this phone (src/settings) and survives restarts.
 * Colours and text size are fixed when the app starts, so changing them shows a
 * "reopen the app" note instead of half-repainting the screens.
 *
 * Notifications are the one setting that is not local: the switch registers or
 * removes this phone on the server (src/notifications/push), the same calls the
 * "turn on updates" prompt and sign-out already use.
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Alert, AppState, BackHandler, Linking, Platform, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { clearVideoCacheAsync } from 'expo-video';
import { Ionicons } from '@expo/vector-icons';
import { colors, elevation, font, fs, radius, spacing, type } from '../src/theme';
import { PressScale, useToast } from '../src/ui';
import { useApp } from '../src/store';
import {
  BOOT, needsRestart, phoneScheme, settingsSaveFailed, updateSettings, useSettings,
  type AppearanceChoice, type ReelsSound, type TextSize,
} from '../src/settings';
import { disablePushForThisPhone, enablePush, isRegisteredOnThisPhone, permissionState } from '../src/notifications/push';
import { PRIVACY_URL, SUPPORT_EMAIL, SUPPORT_PHONE, WHATSAPP_URL, appVersionLabel } from '../src/support';
import { Text } from '../src/ui/selectable';

type IconName = keyof typeof Ionicons.glyphMap;

const open = (url: string) => Linking.openURL(url).catch(() => {});

export default function SettingsScreen() {
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { customer, signOut } = useApp();
  const settings = useSettings();
  const restart = needsRestart(BOOT, settings, phoneScheme());

  const save = (patch: Parameters<typeof updateSettings>[0]) => {
    updateSettings(patch);
    if (settingsSaveFailed()) toast.show({ message: 'Could not save on this phone. It applies until you close the app.', tone: 'error' });
  };

  // ── notifications (server-side registration for this phone) ──────────────
  const [pushOn, setPushOn] = useState<boolean | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const refreshPush = useCallback(() => {
    void isRegisteredOnThisPhone().then(setPushOn);
  }, []);
  useEffect(() => {
    refreshPush();
    // Coming back from the phone's settings may have changed the permission.
    const sub = AppState.addEventListener('change', (s) => s === 'active' && refreshPush());
    return () => sub.remove();
  }, [refreshPush, customer]);

  const togglePush = async (on: boolean) => {
    if (!customer) {
      router.push('/login?next=/settings');
      return;
    }
    setPushBusy(true);
    try {
      if (on) {
        const ok = await enablePush();
        setPushOn(ok);
        if (!ok) {
          if ((await permissionState()) === 'denied') {
            Alert.alert('Notifications are off for Autobacs', 'Turn them on in your phone settings to get order and stock alerts.', [
              { text: 'Not now', style: 'cancel' },
              { text: 'Open settings', onPress: () => void Linking.openSettings().catch(() => {}) },
            ]);
          } else {
            toast.show({ message: 'Could not turn on alerts. Please try again.', tone: 'error' });
          }
        }
      } else {
        await disablePushForThisPhone();
        setPushOn(false);
      }
    } finally {
      setPushBusy(false);
    }
  };

  // ── storage ───────────────────────────────────────────────────────────────
  const clearCache = () =>
    Alert.alert('Clear cache', 'Removes saved photos and videos from this phone to free space. You stay signed in; your cart and settings are kept.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        onPress: async () => {
          await Promise.allSettled([Image.clearDiskCache(), Image.clearMemoryCache(), clearVideoCacheAsync()]);
          // Screens not on show reload fresh next time; open ones keep their data.
          queryClient.removeQueries({ type: 'inactive' });
          toast.show({ message: 'Cache cleared', icon: 'checkmark-circle' });
        },
      },
    ]);

  const confirmSignOut = () =>
    Alert.alert('Log out', 'You can sign back in any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Log out', style: 'destructive', onPress: () => void signOut() },
    ]);

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
      <Section title="Appearance">
        <RadioList<AppearanceChoice>
          label="Theme"
          value={settings.appearance}
          onChange={(appearance) => save({ appearance })}
          options={[
            { value: 'light', label: 'Light', icon: 'sunny-outline' },
            { value: 'dark', label: 'Dark', icon: 'moon-outline' },
            { value: 'system', label: 'Same as phone', icon: 'phone-portrait-outline' },
          ]}
        />
        <Choice<TextSize>
          label="Text size"
          value={settings.textSize}
          onChange={(textSize) => save({ textSize })}
          options={[
            { value: 'normal', label: 'Normal' },
            { value: 'large', label: 'Large' },
          ]}
          last={!restart}
        />
        {restart && (
          <View style={s.notice} accessibilityLiveRegion="polite">
            <Ionicons name="refresh-circle-outline" size={20} color={colors.green} />
            <View style={{ flex: 1 }}>
              <Text style={s.noticeText}>Close and reopen Autobacs to see this change.</Text>
              {Platform.OS === 'android' && (
                <PressScale onPress={() => BackHandler.exitApp()} haptic="light" accessibilityRole="button" style={s.noticeBtn}>
                  <Text style={s.noticeBtnText}>Close app now</Text>
                </PressScale>
              )}
            </View>
          </View>
        )}
      </Section>

      <Section title="Sound and vibration">
        <Toggle icon="musical-notes-outline" label="App sounds" value={settings.sounds} onChange={(sounds) => save({ sounds })} />
        <View style={[s.row, s.rowBorder, s.column, !settings.sounds && s.disabled]}>
          <Text style={s.rowLabel}>Volume</Text>
          <VolumeBar value={settings.volume} disabled={!settings.sounds} onChange={(volume) => save({ volume })} />
          <Text style={s.hint}>{"For the app's own sounds, like the engine in the 3D garage. Your phone's volume buttons still set the overall volume."}</Text>
        </View>
        <Toggle icon="phone-portrait-outline" label="Vibration" hint="A light buzz on taps and confirmations." value={settings.vibration} onChange={(vibration) => save({ vibration })} last />
      </Section>

      <Section title="Reels">
        <Choice<ReelsSound>
          label="Reels start"
          value={settings.reelsSound}
          onChange={(reelsSound) => save({ reelsSound })}
          options={[
            { value: 'sound', label: 'With sound' },
            { value: 'muted', label: 'Muted' },
          ]}
        />
        <Toggle
          icon="wifi-outline"
          label="Autoplay on Wi-Fi only"
          hint="On mobile data, reels wait for a tap, which saves data."
          value={settings.reelsWifiOnly}
          onChange={(reelsWifiOnly) => save({ reelsWifiOnly })}
          last
        />
      </Section>

      <Section title="Notifications">
        <Toggle
          icon="notifications-outline"
          label="Order and stock alerts"
          hint={customer ? 'Order updates, back-in-stock and saved-item price alerts on this phone.' : 'Sign in to get order updates on this phone.'}
          value={!!pushOn}
          disabled={pushBusy || pushOn === null}
          onChange={(on) => void togglePush(on)}
        />
        <LinkRow icon="settings-outline" label="Phone notification settings" onPress={() => void Linking.openSettings().catch(() => {})} last />
      </Section>
      <Text style={s.footnote}>We only send alerts about your orders, items you asked about and items you saved, never ads.</Text>

      <Section title="Your details">
        {customer && <LinkRow icon="location-outline" label="Saved addresses" onPress={() => router.push('/addresses')} />}
        <LinkRow icon="car-sport-outline" label="Saved vehicles" onPress={() => router.push('/garage')} last />
      </Section>

      <Section title="Help and about">
        <LinkRow icon="call-outline" label="Call us" onPress={() => open(`tel:${SUPPORT_PHONE}`)} />
        <LinkRow icon="logo-whatsapp" label="WhatsApp us" onPress={() => open(WHATSAPP_URL)} />
        <LinkRow icon="mail-outline" label="Email support" onPress={() => open(`mailto:${SUPPORT_EMAIL}`)} />
        <LinkRow icon="shield-outline" label="Privacy policy" onPress={() => open(PRIVACY_URL)} />
        <LinkRow icon="trash-bin-outline" label="Clear cache" onPress={clearCache} />
        <View style={[s.row]} accessible accessibilityLabel={`App version ${appVersionLabel(Platform.OS)}`}>
          <RowIcon icon="information-circle-outline" />
          <Text style={s.rowLabel}>App version</Text>
          <Text style={s.value}>{appVersionLabel(Platform.OS)}</Text>
        </View>
      </Section>

      {customer && (
        <Section title="Account">
          <LinkRow icon="log-out-outline" label="Log out" onPress={confirmSignOut} danger last />
        </Section>
      )}
    </ScrollView>
  );
}

// ── building blocks ─────────────────────────────────────────────────────────

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ marginTop: spacing.xl }}>
      <Text style={s.groupTitle} accessibilityRole="header">{title}</Text>
      <View style={s.group}>{children}</View>
    </View>
  );
}

function RowIcon({ icon, danger }: { icon: IconName; danger?: boolean }) {
  return (
    <View style={[s.rowIcon, danger && { backgroundColor: colors.redSoft }]}>
      <Ionicons name={icon} size={18} color={danger ? colors.red : colors.green} />
    </View>
  );
}

function LinkRow({ icon, label, onPress, danger, last }: { icon: IconName; label: string; onPress: () => void; danger?: boolean; last?: boolean }) {
  return (
    <PressScale onPress={onPress} haptic="selection" scaleTo={0.985} style={[s.row, !last && s.rowBorder]} accessibilityRole="button" accessibilityLabel={label}>
      <RowIcon icon={icon} danger={danger} />
      <Text style={[s.rowLabel, s.linkLabel, danger && { color: colors.red }]} numberOfLines={1}>{label}</Text>
      <Ionicons name="chevron-forward" size={16} color={colors.chrome} />
    </PressScale>
  );
}

function Toggle({
  icon, label, hint, value, onChange, disabled, last,
}: { icon: IconName; label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; last?: boolean }) {
  return (
    <View style={[s.row, !last && s.rowBorder]}>
      <RowIcon icon={icon} />
      <View style={{ flex: 1, paddingVertical: spacing.md }}>
        <Text style={s.rowLabel}>{label}</Text>
        {hint ? <Text style={s.hint}>{hint}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: colors.green, false: colors.lineStrong }}
        thumbColor={colors.white}
        ios_backgroundColor={colors.lineStrong}
        accessibilityLabel={label}
      />
    </View>
  );
}

function Choice<T extends string>({
  label, value, options, onChange, last,
}: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; last?: boolean }) {
  return (
    <View style={[s.row, s.column, !last && s.rowBorder]}>
      <Text style={s.rowLabel}>{label}</Text>
      <View style={s.segment} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <PressScale
              key={o.value}
              onPress={() => onChange(o.value)}
              haptic="selection"
              style={[s.segmentItem, on && s.segmentOn]}
              accessibilityRole="radio"
              accessibilityState={{ selected: on, checked: on }}
              accessibilityLabel={o.label}
            >
              <Text style={[s.segmentText, on && s.segmentTextOn]} numberOfLines={1}>{o.label}</Text>
            </PressScale>
          );
        })}
      </View>
    </View>
  );
}

/** A short list with one choice ticked: for options too long for a segmented row. */
function RadioList<T extends string>({
  label, value, options, onChange,
}: { label: string; value: T; options: { value: T; label: string; icon: IconName }[]; onChange: (v: T) => void }) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <PressScale
            key={o.value}
            onPress={() => onChange(o.value)}
            haptic="selection"
            scaleTo={0.985}
            style={[s.row, s.rowBorder]}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, checked: on }}
            accessibilityLabel={`${label}: ${o.label}`}
          >
            <RowIcon icon={o.icon} />
            <Text style={[s.rowLabel, { flex: 1 }]}>{o.label}</Text>
            <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={on ? colors.green : colors.chrome} />
          </PressScale>
        );
      })}
    </View>
  );
}

const STEPS = 10;

/** 0–1 in ten steps: tap a bar, or the − / + ends. A screen reader swipes up/down. */
function VolumeBar({ value, onChange, disabled }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const level = Math.round(value * STEPS);
  const set = (n: number) => onChange(Math.max(0, Math.min(STEPS, n)) / STEPS);
  return (
    <View
      style={s.volume}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Volume"
      accessibilityValue={{ min: 0, max: 100, now: level * 10, text: `${level * 10} percent` }}
      accessibilityState={{ disabled }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => !disabled && set(level + (e.nativeEvent.actionName === 'increment' ? 1 : -1))}
    >
      <PressScale onPress={() => set(level - 1)} disabled={disabled} haptic="selection" style={s.volumeEnd} accessibilityLabel="Quieter">
        <Ionicons name="volume-low-outline" size={20} color={colors.muted} />
      </PressScale>
      <View style={s.volumeBars}>
        {Array.from({ length: STEPS }, (_, i) => (
          <PressScale
            key={i}
            onPress={() => set(i + 1)}
            disabled={disabled}
            haptic="selection"
            style={s.volumeHit}
            accessibilityElementsHidden
            importantForAccessibility="no"
          >
            <View style={[s.volumeStep, { height: 10 + i * 2 }, i < level && s.volumeStepOn]} />
          </PressScale>
        ))}
      </View>
      <PressScale onPress={() => set(level + 1)} disabled={disabled} haptic="selection" style={s.volumeEnd} accessibilityLabel="Louder">
        <Ionicons name="volume-high-outline" size={20} color={colors.muted} />
      </PressScale>
      <Text style={s.volumeText}>{level * 10}%</Text>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl },

  groupTitle: { ...type.overline, color: colors.muted, marginBottom: spacing.sm, marginLeft: 4 },
  group: { backgroundColor: colors.card, borderRadius: radius.lg, overflow: 'hidden', ...elevation.e1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingLeft: spacing.lg, paddingRight: spacing.md, minHeight: 54 },
  column: { flexDirection: 'column', alignItems: 'stretch', gap: spacing.sm, paddingVertical: spacing.md, paddingRight: spacing.lg },
  rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
  linkLabel: { flex: 1 },
  rowLabel: { fontFamily: font.medium, fontSize: fs(15), color: colors.ink },
  hint: { ...type.caption, color: colors.muted, marginTop: 2 },
  value: { marginLeft: 'auto', ...type.small, color: colors.muted },
  disabled: { opacity: 0.45 },
  footnote: { ...type.caption, color: colors.muted, marginTop: spacing.sm, marginHorizontal: 4 },

  segment: { flexDirection: 'row', backgroundColor: colors.searchFill, borderRadius: radius.pill, padding: 3 },
  segmentItem: { flex: 1, minHeight: 36, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
  segmentOn: { backgroundColor: colors.card, ...elevation.e1 },
  segmentText: { fontFamily: font.medium, fontSize: fs(13.5), color: colors.muted },
  segmentTextOn: { fontFamily: font.bold, color: colors.green },

  notice: {
    flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', margin: spacing.md, marginTop: 0,
    padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.greenFaint,
  },
  noticeText: { ...type.small, color: colors.ink },
  noticeBtn: { alignSelf: 'flex-start', marginTop: spacing.sm, paddingVertical: 6, paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: colors.green },
  noticeBtnText: { fontFamily: font.bold, fontSize: fs(13), color: colors.white },

  volume: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  volumeEnd: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  volumeBars: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', height: 36 },
  volumeHit: { flex: 1, height: 36, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 6 },
  volumeStep: { width: 10, borderRadius: 3, backgroundColor: colors.line },
  volumeStepOn: { backgroundColor: colors.green },
  volumeText: { width: 42, textAlign: 'right', ...type.small, color: colors.ink2 },
});
