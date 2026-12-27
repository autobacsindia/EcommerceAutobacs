/**
 * Settings (the gear in the header): look, text size, alarm sound, pop-ups, app lock,
 * cache, version, help and sign out. Everything is saved on this phone
 * (src/settings) and survives restarts; nothing here is sent to the server.
 */
import { useCallback, useState, type ReactNode } from 'react';
import { Alert, Linking, Platform, Switch, View } from 'react-native';
import { router, useFocusEffect, type Href } from 'expo-router';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { refreshScreenData } from '../src/lib/freshness';
import { useQueryClient } from '@tanstack/react-query';
import type { AttendanceStatus } from '../src/api';
import { useEmployee, useSession } from '../src/auth/session';
import { confirmSignOut } from '../src/auth/confirmSignOut';
import { useAlarms } from '../src/alarms/AlarmProvider';
import { alarmPermission, testRing } from '../src/alarms/native';
import { savedTone, toneSupported } from '../src/alarms/tone';
import { webBase } from '../src/lib/webLinks';
import { versionLabel } from '../src/updates/useOtaUpdate';
import { colors, spacing } from '../src/theme';
import { Button, Card, haptic, Li, Screen, Segmented, T, type IconName } from '../src/ui';
import { StepSlider } from '../src/ui/StepSlider';
import {
  keepAlarmAudible,
  POPUP_GROUPS,
  settingsStore,
  themeSwitch,
  useSettings,
  VOLUME_LEVELS,
  type Appearance,
  type Settings,
  type TextSize,
  type VolumeLevel,
} from '../src/settings';
import { confirmIdentity, lockSupport } from '../src/settings/AppLock';
import { cannotTurnOn } from '../src/settings/lockRules';
import { clearCacheFiles, formatBytes, openPhoneNotificationSettings } from '../src/settings/device';

const VOLUME_TEXT: Record<VolumeLevel, string> = { 25: 'Soft', 50: 'Medium', 75: 'Loud', 100: 'Loudest' };

export default function SettingsScreen() {
  const s = useSettings();
  const e = useEmployee();
  const { signOut } = useSession();
  const { resync } = useAlarms();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<string | null>(null);
  const [song, setSong] = useState(false);
  // On every return: the tone may just have been changed on its own screen.
  useFocusEffect(
    useCallback(() => {
      void savedTone().then((t) => setSong(!!t));
    }, []),
  );

  const web = Platform.OS === 'web';
  const enabled = qc.getQueryData<AttendanceStatus>(['status'])?.alarms?.enabled;
  // Admin logins (and anyone HR switched every alarm off for) get no alarms.
  const alarmsOff = !!enabled && !enabled.clockIn && !enabled.clockOut && !enabled.leftArea && !enabled.breakOver;

  const save = (patch: Partial<Settings>, opts: { alarms?: boolean; theme?: boolean } = {}) => {
    haptic.light();
    if (opts.theme) themeSwitch.reopen = true; // the app redraws every screen; come back here after
    void settingsStore.update(patch).then(() => {
      // Alarms already set ring on the old channel: set them again on the new one.
      if (opts.alarms) resync();
    });
  };
  const toggleAudio = (key: 'sound' | 'vibration', on: boolean) => {
    const next = keepAlarmAudible({ ...s, [key]: on }, key);
    save({ sound: next.sound, vibration: next.vibration }, { alarms: true });
    if (next.sound !== (key === 'sound' ? on : s.sound) || next.vibration !== (key === 'vibration' ? on : s.vibration)) {
      setMsg('Alarms always ring or vibrate, so the other one was turned back on.');
    }
  };
  /** On: only when this phone can lock, and only after one pass, so nobody shuts themselves out. Off asks too. */
  const switchLock = async (on: boolean) => {
    if (on) {
      const why = cannotTurnOn(await lockSupport());
      if (why) {
        Alert.alert('App lock is not on', why);
        return;
      }
    }
    if (await confirmIdentity(on ? 'Turn on App lock' : 'Turn off App lock')) save({ appLock: on });
  };
  const test = async () => {
    const p = await alarmPermission();
    if (p === 'granted') {
      await testRing();
      setMsg('A test alarm is ringing now.');
    } else {
      setMsg(p === 'denied' ? 'Notifications are off for this app. Turn them on in the phone settings below.' : 'Sounds play only in the phone app.');
    }
  };
  const clearCache = () =>
    Alert.alert('Clear cache?', 'Removes saved copies of payslips, photos and lists. They load again from the server. Your clock punches and settings stay.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        onPress: () => {
          let freed = 0;
          try {
            freed = clearCacheFiles();
          } catch {
            // the lists below are still refreshed
          }
          // Reload every screen's lists but keep the session (me, caps): a full
          // reset blanked the whole app and, offline, stuck it on an error card.
          void refreshScreenData(qc);
          setMsg(freed ? `Cache cleared (${formatBytes(freed)}).` : 'Cache cleared.');
        },
      },
    ]);

  return (
    <Screen>
      <Section icon="contrast-outline" title="Appearance">
        <Segmented<Appearance>
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
            { value: 'system', label: 'Same as phone' },
          ]}
          value={s.appearance}
          onChange={(v) => v !== s.appearance && save({ appearance: v }, { theme: true })}
        />
        <T kind="label" style={{ marginTop: spacing.sm }}>Text size</T>
        <Segmented<TextSize>
          options={[
            { value: 'normal', label: 'Normal' },
            { value: 'large', label: 'Large' },
          ]}
          value={s.textSize}
          onChange={(v) => v !== s.textSize && save({ textSize: v }, { theme: true })}
        />
      </Section>

      <Section icon="volume-high-outline" title="Sounds and alarms">
        {alarmsOff ? <T kind="small">Attendance alarms are off for your login. These settings still apply to message sounds.</T> : null}
        <Toggle label="Sound" hint="Alarm and message sounds. Off: alarms only vibrate." value={s.sound} onChange={(v) => toggleAudio('sound', v)} />
        <View style={{ gap: 2 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <T kind="bodyBold">Alarm volume</T>
            <T kind="small">{s.sound ? (song ? 'Song' : VOLUME_TEXT[s.volume]) : 'Off'}</T>
          </View>
          <StepSlider
            steps={VOLUME_LEVELS}
            value={s.volume}
            disabled={!s.sound || song}
            label="Alarm volume"
            valueText={(v) => VOLUME_TEXT[v]}
            onChange={(v) => save({ volume: v }, { alarms: true })}
          />
          <T kind="small">
            {song
              ? 'Your alarm is a song, which plays at its own loudness. Pick the built-in tone to use this slider.'
              : "How loud RV Team's own alarm tone is."}{' '}
            {"Apps cannot change the phone's main volume: alarms play at the phone's alarm volume, so use its volume buttons for that."}
          </T>
        </View>
        <Toggle label="Vibration" hint="Buzz with alarms." value={s.vibration} onChange={(v) => toggleAudio('vibration', v)} />
        {msg ? <T kind="small" style={{ color: colors.warn }}>{msg}</T> : null}
        {!web ? (
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Test sound" icon="play-circle-outline" onPress={() => void test()} style={{ flex: 1 }} />
            {toneSupported() ? (
              <Button label="Alarm tone" variant="ghost" icon="musical-notes-outline" onPress={() => router.push('/alarm-tone' as Href)} style={{ flex: 1 }} />
            ) : null}
          </View>
        ) : null}
      </Section>

      <Section icon="notifications-outline" title="Notifications">
        <T kind="small">Pop up while the app is open. A message you switch off still goes to the bell list. Attendance alarms always pop up.</T>
        {POPUP_GROUPS.map((g) => (
          <Toggle
            key={g.key}
            label={g.label}
            value={s.popups[g.key]}
            onChange={(v) => save({ popups: { ...s.popups, [g.key]: v } })}
          />
        ))}
        <T kind="small">{"To stop messages when the app is closed, or to turn notifications back on, use the phone's notification settings."}</T>
        {!web ? (
          <Button label="Phone notification settings" variant="ghost" icon="open-outline" onPress={() => void openPhoneNotificationSettings()} />
        ) : null}
      </Section>

      {!web ? (
        <Section icon="lock-closed-outline" title="Privacy">
          <Toggle
            label="App lock"
            hint="Fingerprint, face or phone PIN to open the app. Locks after a minute away. Clocking in or out and alarms always work without it."
            value={s.appLock}
            onChange={(on) => void switchLock(on)}
          />
        </Section>
      ) : null}

      <Section icon="information-circle-outline" title="App">
        <Li>
          <T kind="bodyBold">Version</T>
          <T kind="small">{versionLabel(Constants.expoConfig?.version)}</T>
        </Li>
        <Button label="Clear cache" variant="ghost" icon="trash-outline" onPress={clearCache} />
        <Button
          label="Help and contact"
          variant="ghost"
          icon="help-circle-outline"
          onPress={() => void Linking.openURL(`${webBase()}/contact`).catch(() => {})}
        />
        <T kind="small">For your attendance, leave or pay, ask HR or your team head.</T>
      </Section>

      <Button label="Sign out" variant="danger" icon="log-out-outline" onPress={() => void confirmSignOut(e, signOut)} />
    </Screen>
  );
}

function Section({ icon, title, children }: { icon: IconName; title: string; children: ReactNode }) {
  return (
    <Card style={{ gap: spacing.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Ionicons name={icon} size={18} color={colors.green} />
        <T kind="h2">{title}</T>
      </View>
      {children}
    </Card>
  );
}

function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
      <View style={{ flex: 1 }}>
        <T kind="bodyBold">{label}</T>
        {hint ? <T kind="small">{hint}</T> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={label}
        trackColor={{ false: colors.line, true: colors.green }}
        thumbColor={colors.white}
        ios_backgroundColor={colors.line}
      />
    </View>
  );
}
