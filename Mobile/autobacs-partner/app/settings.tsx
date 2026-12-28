/**
 * Settings: appearance, text size, sounds, notifications, storage, about.
 * Every choice is saved on this phone at once (src/settings) — there is no
 * Save button. Reachable signed in or not (look and text size matter on the
 * sign-in screens too); notification and log-out rows need a signed-in supplier.
 */
import { useEffect, useState } from 'react';
import { BackHandler, Linking, Platform, Switch, View } from 'react-native';
import { router, Stack } from 'expo-router';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { ME_KEY, useSession } from '../src/auth/session';
import { confirm } from '../src/lib/dialog';
import { SUPPORT } from '../src/lib/support';
import { confirmIdentity, phoneHasLock } from '../src/settings/AppLock';
import { ALERT_KINDS, ALERT_LABELS, clampVolume, VOLUME_STEP, type Appearance, type SettingsPatch } from '../src/settings/settings';
import { returnAfterLookChange, useSettings } from '../src/settings/SettingsProvider';
import { playAlert } from '../src/sound/alertSound';
import { colors, radius, spacing, themed } from '../src/theme';
import { Banner, Button, Chips, Divider, haptic, Screen, Section, T } from '../src/ui';
import { Pressable } from '../src/ui/selectable';

const APPEARANCE: { value: Appearance; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Same as phone' },
];

export default function SettingsScreen() {
  const { settings: s, update, saved } = useSettings();
  const { phase, signOut } = useSession();
  const qc = useQueryClient();
  const signedIn = phase === 'signedIn';
  const [note, setNote] = useState<{ tone: 'success' | 'warn'; text: string } | null>(null);
  // A look change re-mounts every screen (src/theme.ts): come back here afterwards.
  const setLook = (patch: Pick<SettingsPatch, 'appearance' | 'textSize'>) => {
    returnAfterLookChange('/settings');
    update(patch);
  };
  // Opened with no screen under it (deep link, or a web reload): Back goes to the start screen.
  const orphan = !router.canGoBack();
  useEffect(() => {
    if (!orphan) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      router.replace('/');
      return true;
    });
    return () => sub.remove();
  }, [orphan]);

  const testSound = () => {
    if (!s.sound || s.volume === 0) {
      setNote({ tone: 'warn', text: 'App sounds are off or the volume is 0. Turn them up to hear the test.' });
      return;
    }
    const played = playAlert(s.volume);
    if (s.vibration) haptic.success();
    setNote(played ? null : { tone: 'warn', text: 'This phone or app version cannot play the sound.' });
  };

  const setAppLock = async (on: boolean) => {
    if (!on) return update({ appLock: false });
    if (!(await phoneHasLock())) {
      setNote({ tone: 'warn', text: 'Set up a fingerprint, face or PIN in your phone settings first. If you already have one, update the app.' });
      return;
    }
    // Prove it works now, so nobody locks themselves out.
    if (!(await confirmIdentity('Turn on app lock'))) return;
    setNote(null);
    update({ appLock: true });
  };

  const clearCache = async () => {
    const yes = await confirm({
      title: 'Clear saved data?',
      message: 'Removes saved lists and photos on this phone so the app loads fresh copies. You stay signed in, and nothing on our server changes.',
      ok: 'Clear',
    });
    if (!yes) return;
    // Everything except "who am I": dropping that would bounce the app to its error screen.
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== ME_KEY[0] });
    await Promise.all([Image.clearMemoryCache().catch(() => false), Image.clearDiskCache().catch(() => false)]);
    haptic.success();
    setNote({ tone: 'success', text: 'Saved data cleared.' });
  };

  return (
    <Screen edges={['bottom']}>
      {orphan ? (
        <Stack.Screen
          options={{
            headerLeft: () => (
              <Pressable onPress={() => router.replace('/')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Back" style={{ marginRight: spacing.md }}>
                <Ionicons name="arrow-back" size={24} color={colors.ink} />
              </Pressable>
            ),
          }}
        />
      ) : null}
      {!saved ? <Banner tone="warn">This phone did not save that change. It works until you close the app.</Banner> : null}
      {note ? <Banner tone={note.tone} style={{ marginBottom: spacing.lg }}>{note.text}</Banner> : null}

      <Section title="Appearance" hint="Light matches the Autobacs website. Same as phone follows your phone's dark mode.">
        <Chips options={APPEARANCE} value={s.appearance} onChange={(appearance) => setLook({ appearance })} />
      </Section>

      <Section title="Text size" hint="Large makes the app's text bigger. Your phone's own text size still applies on top.">
        <Chips
          options={[{ value: 'normal', label: 'Normal' }, { value: 'large', label: 'Large' }]}
          value={s.textSize}
          onChange={(textSize) => setLook({ textSize })}
        />
      </Section>

      <Section title="Sounds" hint="This volume is for the app's own sounds, like the new-enquiry alert while the app is open. Apps cannot change your phone's main volume: use the phone's volume buttons for that.">
        <Toggle label="App sounds" value={s.sound} onChange={(sound) => update({ sound })} />
        <Volume value={s.volume} disabled={!s.sound} onChange={(volume) => update({ volume })} />
        <Divider />
        <Toggle label="Vibration" hint="Buzz on alerts and on saved changes" value={s.vibration} onChange={(vibration) => update({ vibration })} />
        <Button label="Test sound" variant="ghost" icon="volume-high-outline" onPress={testSound} />
      </Section>

      {signedIn ? (
        <Section title="Notifications" hint="Pop-ups on this phone. The Updates tab still lists everything, whatever you turn off here.">
          <Toggle label="Notifications" value={s.notifications} onChange={(notifications) => update({ notifications })} />
          <Divider />
          {ALERT_KINDS.map((k) => (
            <Toggle
              key={k}
              label={ALERT_LABELS[k].title}
              hint={ALERT_LABELS[k].hint}
              value={s.notifications && s.alerts[k]}
              disabled={!s.notifications}
              onChange={(on) => update({ alerts: { [k]: on } })}
            />
          ))}
          <Button label="Phone notification settings" variant="ghost" icon="open-outline" onPress={() => void Linking.openSettings()} />
        </Section>
      ) : null}

      {signedIn && Platform.OS !== 'web' ? (
        <Section title="App lock" hint="Asks when you open the app, and after a minute away. It does not ask when you come back from taking a photo or choosing a file.">
          <Toggle label="Lock with fingerprint, face or PIN" value={s.appLock} onChange={(on) => void setAppLock(on)} />
        </Section>
      ) : null}

      <Section title="Storage">
        <Button label="Clear saved data" variant="ghost" icon="trash-outline" onPress={() => void clearCache()} />
      </Section>

      <Section title="About" hint={`Questions: ${SUPPORT.email}`}>
        <Row label="App version" value={[Constants.expoConfig?.version ?? '—', Updates.updateId && !Updates.isEmbeddedLaunch ? Updates.updateId.slice(0, 7) : null].filter(Boolean).join(' · ')} />
        <Button label="Help and contact" variant="ghost" icon="help-circle-outline" onPress={() => router.push('/help')} />
      </Section>

      {signedIn ? <Button label="Log out" variant="outline" icon="log-out-outline" onPress={() => void signOut()} /> : null}
    </Screen>
  );
}

function Toggle({ label, hint, value, disabled, onChange }: { label: string; hint?: string; value: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={[styles.row, disabled && { opacity: 0.5 }]}>
      <View style={{ flex: 1 }}>
        <T kind="bodyBold">{label}</T>
        {hint ? <T kind="small">{hint}</T> : null}
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={(v) => {
          haptic.light();
          onChange(v);
        }}
        trackColor={{ false: colors.chrome, true: colors.green }}
        thumbColor={colors.white}
        accessibilityLabel={label}
      />
    </View>
  );
}

/** 0–100 in steps of 10: tap a bar, or − / +. No slider library needed. */
function Volume({ value, disabled, onChange }: { value: number; disabled: boolean; onChange: (v: number) => void }) {
  const set = (v: number) => {
    const next = clampVolume(v);
    if (next !== value) onChange(next);
  };
  const bars = 100 / VOLUME_STEP;
  return (
    <View
      style={[styles.volume, disabled && { opacity: 0.5 }]}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="App sound volume"
      accessibilityValue={{ min: 0, max: 100, now: value, text: `${value} percent` }}
      accessibilityState={{ disabled }}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'increment') set(value + VOLUME_STEP);
        if (e.nativeEvent.actionName === 'decrement') set(value - VOLUME_STEP);
      }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
    >
      <Pressable onPress={() => set(value - VOLUME_STEP)} disabled={disabled || value === 0} hitSlop={8} accessibilityLabel="Quieter">
        <Ionicons name="volume-low-outline" size={22} color={colors.muted} />
      </Pressable>
      <View style={styles.bars}>
        {Array.from({ length: bars }, (_, i) => {
          const level = (i + 1) * VOLUME_STEP;
          return (
            <Pressable
              key={level}
              onPress={() => set(level === value ? level - VOLUME_STEP : level)}
              disabled={disabled}
              style={[styles.bar, { height: 8 + i * 2, backgroundColor: level <= value ? colors.green : colors.line }]}
              hitSlop={{ top: 12, bottom: 12 }}
            />
          );
        })}
      </View>
      <Pressable onPress={() => set(value + VOLUME_STEP)} disabled={disabled || value === 100} hitSlop={8} accessibilityLabel="Louder">
        <Ionicons name="volume-high-outline" size={22} color={colors.muted} />
      </Pressable>
      <T kind="label" style={{ width: 40, textAlign: 'right' }}>{value}%</T>
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <T kind="small" style={{ flex: 1 }}>{label}</T>
      <T style={{ color: colors.ink }} selectable>{value}</T>
    </View>
  );
}

const styles = themed(() => ({
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.md, paddingVertical: spacing.sm },
  volume: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing.sm, paddingVertical: spacing.md },
  bars: { flex: 1, flexDirection: 'row' as const, alignItems: 'flex-end' as const, gap: 4, height: 28 },
  bar: { flex: 1, borderRadius: radius.sm / 2 },
}));
