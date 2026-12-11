/**
 * Me: who is signed in and what this app shows them (from GET /auth/me — the
 * server's own view), app version, and sign out. HR things (attendance, leave,
 * payslips) live in the RV Team app; chat in RV Chats.
 */
import { View } from 'react-native';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useAccess, useMe, useSession } from '../../src/auth/session';
import { confirmSignOut } from '../../src/auth/confirmSignOut';
import { canChangeOwnPassword } from '../../src/lib/people';
import { orderListLabel, roleLine } from '../../src/lib/roles';
import { versionLabel } from '../../src/updates/useOtaUpdate';
import { useUnread } from '../../src/push/useUnread';
import { describePush } from '../../src/push/status';
import { usePushStatus } from '../../src/push/usePush';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, gradients, radius, shadow, spacing } from '../../src/theme';
import { Button, Card, Li, Screen, T } from '../../src/ui';
import { NavRow } from '../../src/ui/kit';
import { Avatar } from '../../src/ui/premium';

function Info({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <Li last={last}>
      <T kind="small">{label}</T>
      <T kind="bodyBold" style={{ flexShrink: 1, textAlign: 'right', marginLeft: spacing.md }}>{value}</T>
    </Li>
  );
}

export default function Me() {
  const me = useMe();
  const access = useAccess();
  const { signOut } = useSession();
  const unread = useUnread();
  const push = describePush(usePushStatus());
  const shows = [
    'Tasks and jobs',
    access.orderLists.length ? `Orders (${access.orderLists.map((l) => orderListLabel(l, me)).join(', ')})` : '',
    access.websiteLeads ? 'Website leads' : '',
    access.metaLeads ? 'Meta leads' : '',
  ].filter(Boolean);

  return (
    <Screen>
      <LinearGradient colors={gradients.hero} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.xl, padding: 18, ...shadow.card }}>
        <Avatar name={me.name} size={60} ring />
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="h1" numberOfLines={1} style={{ color: colors.white }}>{me.name}</T>
          <T kind="small" style={{ color: colors.greenLime }}>{roleLine(me)}</T>
        </View>
      </LinearGradient>

      <Card style={{ paddingVertical: 4 }}>
        {access.profile ? <NavRow icon="person-circle-outline" label="My profile" hint="Photo, name, phone, emergency contact" onPress={() => router.push('/profile')} /> : null}
        {/* A company login's password is its head's / the admin's to change (RV web hides the link too). */}
        {access.profile && canChangeOwnPassword(me) ? <NavRow icon="key-outline" label="Change password" hint="Signs every device out" onPress={() => router.push('/password')} /> : null}
        {access.help ? <NavRow icon="help-buoy-outline" label="Help" hint="How to use the panel" onPress={() => router.push('/help')} last /> : null}
      </Card>

      <Card style={{ paddingVertical: 4 }}>
        <NavRow icon="notifications-outline" label="Notifications" hint="Everything sent to you, newest first" count={unread} onPress={() => router.push('/inbox')} />
        <NavRow
          icon={push.on ? 'phone-portrait-outline' : 'notifications-off-outline'}
          label="Notification settings"
          hint={push.title === 'Checking notifications…' ? 'Which alerts ring this phone' : push.title}
          onPress={() => router.push('/notification-settings')}
        />
        <NavRow icon="alert-circle-outline" label="Problems log" hint="Report or follow up a problem" onPress={() => router.push('/problems')} />
        <NavRow icon="settings-outline" label="Settings" hint="Dark mode, sounds, text size, cache" onPress={() => router.push('/settings')} last />
      </Card>

      <Card style={{ paddingVertical: 4 }}>
        <Info label="Email" value={me.email} />
        <Info label="Team" value={me.role === 'admin' ? 'Admin' : me.staff?.teamLabel ?? '—'} last />
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <T kind="label">In this app for you</T>
        {shows.map((s) => <T key={s}>• {s}</T>)}
        <T kind="small">
          The same as your RV web menu. Everything else (product editing, marketing, reports) stays on RV web.
          Attendance, leave and pay are in the RV Team app.
        </T>
      </Card>

      <Button label="Sign out" variant="danger" icon="log-out-outline" onPress={() => confirmSignOut(me, signOut)} />
      <T kind="caption" style={{ textAlign: 'center' }}>
        RV Workspace {versionLabel(Constants.expoConfig?.version)}
      </T>
    </Screen>
  );
}
