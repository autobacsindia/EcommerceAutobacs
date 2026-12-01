/**
 * Me: who is signed in and what this app shows them (from GET /auth/me — the
 * server's own view), app version, and sign out. HR things (attendance, leave,
 * payslips) live in the RV Employee app; chat in RV Chats.
 */
import { View } from 'react-native';
import Constants from 'expo-constants';
import { useAccess, useMe, useSession } from '../../src/auth/session';
import { confirmSignOut } from '../../src/auth/confirmSignOut';
import { orderListLabel, roleLine } from '../../src/lib/roles';
import { versionLabel } from '../../src/updates/useOtaUpdate';
import { spacing } from '../../src/theme';
import { Button, Card, Li, Screen, T } from '../../src/ui';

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
  const shows = [
    'Tasks and jobs',
    access.orderLists.length ? `Orders (${access.orderLists.map((l) => orderListLabel(l, me)).join(', ')})` : '',
    access.websiteLeads ? 'Website leads' : '',
    access.metaLeads ? 'Meta leads' : '',
  ].filter(Boolean);

  return (
    <Screen>
      <View style={{ gap: 2 }}>
        <T kind="h1">{me.name}</T>
        <T kind="small">{roleLine(me)}</T>
      </View>

      <Card style={{ paddingVertical: 4 }}>
        <Info label="Email" value={me.email} />
        <Info label="Team" value={me.role === 'admin' ? 'Admin' : me.staff?.teamLabel ?? '—'} last />
      </Card>

      <Card style={{ gap: spacing.sm }}>
        <T kind="label">In this app for you</T>
        {shows.map((s) => <T key={s}>• {s}</T>)}
        <T kind="small">
          The same as your RV web menu. Everything else (product editing, price tools, reports) stays on RV web.
          Attendance, leave and pay are in the RV Employee app.
        </T>
      </Card>

      <Button label="Sign out" variant="danger" icon="log-out-outline" onPress={() => confirmSignOut(me, signOut)} />
      <T kind="caption" style={{ textAlign: 'center' }}>
        RV Workspace {versionLabel(Constants.expoConfig?.version)}
      </T>
    </Screen>
  );
}
