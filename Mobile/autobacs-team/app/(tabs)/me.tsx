/**
 * Me: my profile as HR holds it (GET /hr/me — read-only here; changes go
 * through HR), links to marks, documents, holidays and the team
 * calendar, app version,
 * and sign out. Bank/PAN show only the last 4 digits the server sends.
 */
import { useState } from 'react';
import { Alert, Linking, Platform, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../src/api';
import { router, type Href } from 'expo-router';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { useEmployee, useSession } from '../../src/auth/session';
import { confirmSignOut } from '../../src/auth/confirmSignOut';
import { formatDay, istDate } from '../../src/lib/dates';
import { versionLabel } from '../../src/updates/useOtaUpdate';
import { usePushStatus, type PushResult } from '../../src/push/push';
import { useAlarms } from '../../src/alarms/AlarmProvider';
import { useAnnouncementsUnread } from '../../src/announcements/useAnnouncements';
import { allAlarmsOff, needsClock } from '../../src/alarms/plan';
import { useCapabilities } from '../../src/auth/capabilities';
import { canSeeStaff } from '../../src/lib/staff';
import { OfficeChoices } from '../../src/staff/OfficeChoices';
import { OnTimeAlarmsBanner } from '../../src/alarms/OnTimeAlarms';
import { alarmPermission, testRing } from '../../src/alarms/native';
import { askAlwaysLocation } from '../../src/alarms/workSite';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Li, Screen, T, type IconName } from '../../src/ui';
import { useFeatureFlags } from '../../src/featureFlags';
import { useCalendarOpen } from '../../src/calendar/hooks';
import { readStatus } from '../../src/punch/status';
import { Pressable } from '../../src/ui/selectable';

const LINKS: { to: Href; label: string; hint: string; icon: IconName; feature?: string }[] = [
  { to: '/announcements' as Href, label: 'Announcements', hint: 'Notices from HR', icon: 'megaphone-outline' },
  { to: '/marks', label: 'Late and early marks', hint: 'Your marks this month', icon: 'stopwatch-outline' },
  { to: '/documents', label: 'My documents', hint: 'Offer letter, ID and other files', icon: 'folder-open-outline', feature: 'documents' },
  { to: '/calendar' as Href, label: 'Company calendar', hint: 'Meetings, holidays, leave and the salary date', icon: 'calendar-outline', feature: 'company-calendar' },
  { to: '/holidays', label: 'Holidays', hint: 'Days the company is closed', icon: 'sunny-outline' },
  { to: '/team-calendar', label: 'Team calendar', hint: 'Who on your team is on leave', icon: 'people-outline', feature: 'team-calendar' },
  { to: '/settings' as Href, label: 'Settings', hint: 'Dark mode, sounds, notifications, help', icon: 'settings-outline' },
];

const TYPE_LABEL: Record<string, string> = { full_time: 'Full time', part_time: 'Part time', contract: 'Contract', intern: 'Intern' };

/**
 * Face attendance data: staff can see whether their face is set up and remove
 * it (DELETE /hr/me/face deletes the stored template; HR's audit log records it).
 * They can set it up again from Today at any time. Face data never leaves our
 * own server.
 */
function FaceCard() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['status'], queryFn: readStatus });
  const withdraw = useMutation({
    mutationFn: () => api.withdrawFace(),
    meta: { haptic: true },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['status'] }),
    onError: (err) => Alert.alert('Could not remove', errorMessage(err)),
  });
  const face = status.data?.face;
  if (!face || !needsClock(status.data!)) return null;
  const on = face.status === 'enrolled' || face.status === 'reenrol_allowed';
  const confirm = () =>
    Alert.alert(
      'Remove my face data?',
      'Your saved face will be deleted from our server. You will need to set up face check again before your next clock-in.',
      [
        { text: 'Keep it', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => withdraw.mutate() },
      ],
    );
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="label">Face check</T>
      <T kind="small">
        {on
          ? `Set up${face.enrolledAt ? ` on ${formatDay(istDate(new Date(face.enrolledAt)))}` : ''}. Used only to confirm it is you when you clock in.`
          : 'Not set up. Open Today to set it up before clocking in.'}
      </T>
      {on ? (
        <Button
          label="Remove my face data"
          variant="outline"
          icon="trash-outline"
          onPress={confirm}
          loading={withdraw.isPending}
          disabled={withdraw.isPending}
        />
      ) : null}
    </Card>
  );
}

const PUSH_TEXT: Record<PushResult, string> = {
  registered: 'On. This phone gets alerts for leave, pay and clock-in reminders.',
  denied: 'Off on this phone. Turn on notifications for RV Team in Settings to get alerts.',
  unsupported: 'This version of the app cannot show phone alerts. Everything still shows under Notifications.',
  failed: 'Phone alerts are not set up yet. Everything still shows under Notifications.',
};

/** Phone alerts: what this install got, and the in-app list as the fallback. */
function AlertsCard() {
  // Web and the demo build never register; say so instead of showing nothing.
  const push = usePushStatus() ?? (Platform.OS === 'web' ? 'unsupported' : null);
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Ionicons name={push === 'registered' ? 'notifications' : 'notifications-off-outline'} size={18} color={push === 'registered' ? colors.green : colors.muted} />
        <T kind="label">Phone alerts</T>
      </View>
      {push ? <T kind="small">{PUSH_TEXT[push]}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="See notifications" icon="list-outline" onPress={() => router.push('/notifications')} style={{ flex: 1 }} />
        {push === 'denied' ? (
          <Button label="Settings" icon="settings-outline" onPress={() => void Linking.openSettings().catch(() => {})} style={{ flex: 1 }} />
        ) : null}
      </View>
    </Card>
  );
}

const WATCH_TEXT = {
  watching: 'On. While you are clocked in, the phone rings if you leave the work site.',
  off: 'Starts when you clock in (not during breaks or after clock-out).',
  no_permission: 'Off. Allow location "All the time" so the phone can ring when you leave the work site.',
  unsupported: 'Not available on this phone.',
} as const;

/**
 * Attendance alarms: a test ring, and the "All the time" location the
 * leave-the-work-site alarm needs (asked only here, with the reason shown).
 */
function AlarmsCard() {
  const { watch, scheduled, resync } = useAlarms();
  const [msg, setMsg] = useState<string | null>(null);
  const web = Platform.OS === 'web';
  const allow = async () => {
    const r = await askAlwaysLocation();
    if (r === 'granted') {
      setMsg(null);
      resync();
    } else {
      setMsg('Location "All the time" is off. Open Settings → Location → Allow all the time.');
    }
  };
  const test = async () => {
    const p = await alarmPermission();
    if (p === 'granted') {
      await testRing();
      setMsg('A test alarm is ringing now.');
    } else {
      setMsg(p === 'denied' ? 'Notifications are off for this app. Turn them on in Settings, or alarms cannot ring.' : 'Alarms ring only in the phone app.');
    }
  };
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Ionicons name="alarm-outline" size={18} color={colors.green} />
        <T kind="label">Attendance alarms</T>
      </View>
      <T kind="small">
        The phone rings (10+ seconds, with vibration) if you have not clocked in by your shift start, are still clocked in after your shift, stay on a break too long, or leave the work site while clocked in. Answer it with a reason. Your team head sees the reason.
      </T>
      {!web ? <T kind="small">Work-site alarm: {WATCH_TEXT[watch ?? 'off']}</T> : null}
      {!web && scheduled ? <T kind="small">{scheduled} alarm{scheduled === 1 ? '' : 's'} set for the coming days.</T> : null}
      {msg ? <T kind="small" style={{ color: colors.warn }}>{msg}</T> : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Play a test alarm" icon="volume-high-outline" onPress={() => void test()} style={{ flex: 1 }} />
        {watch === 'no_permission' ? (
          <Button label="Allow location" icon="location-outline" onPress={() => void allow()} style={{ flex: 1 }} />
        ) : null}
      </View>
      {!web ? <Button label="Alarm tone" variant="ghost" icon="musical-notes-outline" onPress={() => router.push('/alarm-tone' as Href)} /> : null}
      {msg?.includes('Settings') ? (
        <Button label="Open Settings" variant="ghost" icon="settings-outline" onPress={() => void Linking.openSettings().catch(() => {})} />
      ) : null}
    </Card>
  );
}

type InfoRow = { label: string; value: string | null | undefined };

/** Label/value rows; empty values are skipped and the LAST shown row has no divider. */
function InfoList({ rows }: { rows: InfoRow[] }) {
  const shown = rows.filter((r) => !!r.value);
  return (
    <>
      {shown.map((r, i) => (
        <Li key={r.label} last={i === shown.length - 1}>
          <T kind="small">{r.label}</T>
          <T kind="bodyBold" style={{ flexShrink: 1, textAlign: 'right', marginLeft: spacing.md }}>
            {r.value}
          </T>
        </Li>
      ))}
    </>
  );
}

export default function Me() {
  // Feature switches (Developer head): a switched-off screen leaves this list.
  const flags = useFeatureFlags();
  const calendar = useCalendarOpen();
  const links = LINKS.filter((l) => (l.feature === 'company-calendar' ? calendar : !l.feature || flags?.[l.feature] !== false));
  const alarmOn = flags?.alarm !== false;
  const e = useEmployee();
  const office = useCapabilities();
  const status = useQuery({ queryKey: ['status'], queryFn: readStatus });
  const newNotices = useAnnouncementsUnread();
  const { signOut } = useSession();
  const ec = e.emergencyContact;
  return (
    <Screen>
      <View style={{ gap: 2 }}>
        <T kind="h1">{e.name}</T>
        <T kind="small">
          {[e.designation, e.team ? `${e.team[0].toUpperCase()}${e.team.slice(1)} team` : '', e.employeeCode].filter(Boolean).join(' · ')}
        </T>
      </View>

      <Card style={{ paddingVertical: 4 }}>
        {links.map((l, i) => (
          <Pressable key={l.label} onPress={() => router.push(l.to)} accessibilityRole="button" accessibilityHint={l.hint}>
            <Li last={i === links.length - 1}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1 }}>
                <Ionicons name={l.icon} size={20} color={colors.green} />
                <View style={{ flex: 1 }}>
                  <T kind="bodyBold">{l.label}</T>
                  <T kind="small">{l.hint}</T>
                </View>
              </View>
              {l.to === '/announcements' && newNotices > 0 ? (
                <View
                  accessibilityLabel={`${newNotices} new`}
                  style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' }}
                >
                  <T kind="caption" style={{ color: '#fff' }}>{newNotices > 99 ? '99+' : String(newNotices)}</T>
                </View>
              ) : null}
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Li>
          </Pressable>
        ))}
      </Card>

      <Card style={{ paddingVertical: 4 }}>
        <T kind="label" style={{ marginTop: 8 }}>
          Work
        </T>
        <InfoList
          rows={[
            { label: 'Joined', value: e.joinDate ? `${formatDay(e.joinDate)} ${e.joinDate.slice(0, 4)}` : null },
            { label: 'Type', value: e.employmentType ? TYPE_LABEL[e.employmentType] ?? e.employmentType : null },
            { label: 'Work email', value: e.workEmail },
            { label: 'Phone', value: e.phone },
          ]}
        />
      </Card>

      {e.bank?.accountLast4 || e.panLast4 || e.uan ? (
        <Card style={{ paddingVertical: 4 }}>
          <T kind="label" style={{ marginTop: 8 }}>
            Pay details
          </T>
          <InfoList
            rows={[
              { label: 'Bank account', value: e.bank?.accountLast4 ? `••${e.bank.accountLast4}` : null },
              { label: 'IFSC', value: e.bank?.ifsc },
              { label: 'PAN', value: e.panLast4 ? `••${e.panLast4}` : null },
              { label: 'UAN (PF)', value: e.uan },
            ]}
          />
        </Card>
      ) : null}

      {ec?.name ? (
        <Card style={{ paddingVertical: 4 }}>
          <T kind="label" style={{ marginTop: 8 }}>
            Emergency contact
          </T>
          <InfoList rows={[{ label: ec.relation || 'Contact', value: ec.name }, { label: 'Phone', value: ec.phone }]} />
        </Card>
      ) : null}

      <OnTimeAlarmsBanner />
      {alarmOn && !allAlarmsOff(status.data?.alarms) ? <AlarmsCard /> : null}
      <AlertsCard />
      {canSeeStaff(office) ? <OfficeChoices employee={e} byAdmin={!!office.isAdmin} self /> : null}

      <FaceCard />

      <T kind="small">Something wrong here? Ask HR to change it.</T>
      <Button label="Sign out" variant="danger" icon="log-out-outline" onPress={() => void confirmSignOut(e, signOut)} />
      <T kind="caption" style={{ textAlign: 'center' }}>
        RV Team {versionLabel(Constants.expoConfig?.version)}
      </T>
    </Screen>
  );
}
