/**
 * Settings: this phone's own choices for RV Workspace — look, sounds, text size,
 * notifications, cache, version, help and sign out. Look and text size restart
 * the app (every screen's colours are fixed when it starts: see src/theme.ts);
 * the rest apply at once. Saved on the phone only (src/settings/).
 */
import { useState, type ReactNode } from 'react';
import { Alert, Appearance, Linking, Platform, Switch, View } from 'react-native';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import { Directory, Paths } from 'expo-file-system';
import { ME_KEY, useAccess, useMe, useSession } from '../src/auth/session';
import { confirmSignOut } from '../src/auth/confirmSignOut';
import { needsRestart, type Prefs, type TextSize, type ThemeChoice } from '../src/settings/prefs';
import { getPrefs, setPrefs, usePrefs } from '../src/settings/store';
import { confirmIdentity, lockSupport } from '../src/settings/AppLock';
import { cannotTurnOn } from '../src/settings/lockRules';
import { restartApp } from '../src/settings/restart';
import { versionLabel } from '../src/updates/useOtaUpdate';
import { colors, font, radius, spacing } from '../src/theme';
import { Button, Card, Li, Screen, T, haptic, type IconName } from '../src/ui';
import { NavRow } from '../src/ui/kit';
import { SectionTitle } from '../src/ui/premium';
import { showToast } from '../src/ui/toast';
import { Pressable } from '../src/ui/selectable';

const native = Platform.OS === 'ios' || Platform.OS === 'android';

/** A row of 2–3 choices; the chosen one is a filled pill. */
function Choice<V extends string>({ value, options, onChange, label }: {
  value: V; options: { value: V; label: string; icon: IconName }[]; onChange: (v: V) => void; label: string;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', backgroundColor: colors.track, borderRadius: radius.md, padding: 3 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => { if (!on) onChange(o.value); }}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.label}
            style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingVertical: 9, borderRadius: 11, backgroundColor: on ? colors.card : 'transparent' }}
          >
            <Ionicons name={o.icon} size={15} color={on ? colors.green : colors.muted} />
            <T kind="label" style={{ color: on ? colors.green : colors.muted }}>{o.label}</T>
          </Pressable>
        );
      })}
    </View>
  );
}

function Toggle({ label, hint, value, onChange, last }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void; last?: boolean }) {
  return (
    <Li last={last}>
      <View style={{ flex: 1, gap: 2, paddingRight: spacing.md }}>
        <T kind="bodyBold">{label}</T>
        <T kind="caption">{hint}</T>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.green, false: colors.line }}
        thumbColor={Platform.OS === 'android' ? colors.white : undefined}
        accessibilityLabel={`${label}: ${value ? 'on' : 'off'}`}
      />
    </Li>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <SectionTitle title={title} />
      {children}
    </>
  );
}

/** Save a change; a look/text-size change asks first, then restarts. */
async function change(patch: Partial<Prefs>): Promise<void> {
  const before = getPrefs();
  const after = { ...before, ...patch };
  const restart = needsRestart(before, after, Appearance.getColorScheme());
  const save = async () => {
    try {
      await setPrefs(patch);
      haptic.light();
      if (restart) await restartApp();
    } catch {
      showToast({ text: 'Could not save that setting on this phone. Please try again.', tone: 'bad' });
    }
  };
  if (!restart || Platform.OS === 'web') return save();
  Alert.alert('Restart the app?', 'The app restarts for a moment so every screen changes together. Nothing you saved is lost.', [
    { text: 'Not now', style: 'cancel' },
    { text: 'Restart', onPress: () => void save() },
  ]);
}

/** On: only when this phone can lock, and only after one pass, so nobody shuts themselves out. Off asks too. */
async function switchLock(on: boolean): Promise<void> {
  if (on) {
    const why = cannotTurnOn(await lockSupport());
    if (why) { Alert.alert('App lock is not on', why); return; }
  }
  if (await confirmIdentity(on ? 'Turn on App lock' : 'Turn off App lock')) await change({ appLock: on });
}

async function testSound(): Promise<void> {
  if (!native) return;
  const perm = await Notifications.getPermissionsAsync();
  if (!perm.granted) {
    showToast({ text: 'Turn on notifications for RV Workspace first.', tone: 'bad' });
    return;
  }
  await Notifications.scheduleNotificationAsync({
    content: { title: 'RV Workspace', body: 'This is how an alert sounds.', sound: true },
    trigger: Platform.OS === 'android' ? { channelId: 'tasks' } : null,
  });
}

/** Empty the phone's temporary files (downloaded PDFs, photos being sent). Never throws. */
function clearFileCache(): void {
  try {
    for (const item of new Directory(Paths.cache).list()) {
      try { item.delete(); } catch { /* in use — skip it */ }
    }
  } catch { /* no cache folder on this platform */ }
}

export default function Settings() {
  const prefs = usePrefs();
  const me = useMe();
  const access = useAccess();
  const { signOut } = useSession();
  const qc = useQueryClient();
  const [cleared, setCleared] = useState(false);

  return (
    <Screen>
      <Block title="Appearance">
        <Card style={{ gap: spacing.md }}>
          <T kind="label">Theme</T>
          <Choice<ThemeChoice>
            label="Theme"
            value={prefs.theme}
            onChange={(theme) => void change({ theme })}
            options={[
              { value: 'light', label: 'Light', icon: 'sunny-outline' },
              { value: 'dark', label: 'Dark', icon: 'moon-outline' },
              { value: 'system', label: 'Phone', icon: 'phone-portrait-outline' },
            ]}
          />
          <T kind="caption">“Phone” follows your phone’s light or dark setting (checked when the app starts).</T>
          <T kind="label" style={{ marginTop: spacing.sm }}>Text size</T>
          <Choice<TextSize>
            label="Text size"
            value={prefs.textSize}
            onChange={(textSize) => void change({ textSize })}
            options={[
              { value: 'normal', label: 'Normal', icon: 'text-outline' },
              { value: 'large', label: 'Large', icon: 'text' },
            ]}
          />
        </Card>
      </Block>

      <Block title="Sounds">
        <Card style={{ paddingVertical: 4 }}>
          <Toggle label="Alert sound" hint="Ring when an alert arrives while the app is open" value={prefs.sound} onChange={(sound) => void change({ sound })} />
          <Toggle label="Vibration" hint="Small buzzes when you save, tap or something fails" value={prefs.vibrate} onChange={(vibrate) => void change({ vibrate })} last />
        </Card>
        <T kind="caption">Volume follows your phone’s notification volume — apps can’t change the phone’s volume. Use the volume buttons, or the phone’s sound settings.</T>
        {native ? (
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Test sound" icon="volume-high-outline" disabled={!prefs.sound} onPress={() => void testSound().catch(() => showToast({ text: 'Could not play the test sound.', tone: 'bad' }))} style={{ flex: 1 }} />
            <Button label="Phone sound" icon="settings-outline" onPress={() => void Linking.openSettings()} style={{ flex: 1 }} />
          </View>
        ) : null}
      </Block>

      <Block title="Notifications">
        <Card style={{ paddingVertical: 4 }}>
          <NavRow icon="notifications-outline" label="Which alerts ring this phone" hint="Tasks, mentions, reminders, approvals" onPress={() => router.push('/notification-settings')} />
          <NavRow icon="phone-portrait-outline" label="Phone notification settings" hint="Allow, sound and vibration per group" onPress={() => void Linking.openSettings()} last />
        </Card>
      </Block>

      {native ? (
        <Block title="Privacy">
          <Card style={{ paddingVertical: 4 }}>
            <Toggle label="App lock" hint="Fingerprint, face or phone PIN to open the app. Locks after a minute away." value={prefs.appLock} onChange={(on) => void switchLock(on)} last />
          </Card>
        </Block>
      ) : null}

      <Block title="Storage">
        <Card style={{ gap: spacing.sm }}>
          <T kind="small">Clears saved lists and downloaded files on this phone. They load fresh from the server; nothing on the server changes.</T>
          <Button
            label={cleared ? 'Cleared' : 'Clear cache'}
            icon={cleared ? 'checkmark' : 'trash-outline'}
            disabled={cleared}
            onPress={() => {
              qc.removeQueries({ predicate: (q) => q.queryKey[0] !== ME_KEY[0] });
              clearFileCache();
              setCleared(true);
              haptic.success();
              showToast({ text: 'Cache cleared' });
            }}
          />
        </Card>
      </Block>

      <Block title="About">
        <Card style={{ paddingVertical: 4 }}>
          {access.help ? <NavRow icon="help-buoy-outline" label="Help" hint="How to use the panel" onPress={() => router.push('/help')} /> : null}
          <NavRow icon="alert-circle-outline" label="Report a problem" hint="Tell the tech team what went wrong" onPress={() => router.push('/problems')} />
          <Li last>
            <T kind="small">App version</T>
            <T kind="bodyBold" style={{ fontFamily: font.medium }}>{versionLabel(Constants.expoConfig?.version)}</T>
          </Li>
        </Card>
      </Block>

      <Button label="Sign out" variant="danger" icon="log-out-outline" onPress={() => confirmSignOut(me, signOut)} />
    </Screen>
  );
}
