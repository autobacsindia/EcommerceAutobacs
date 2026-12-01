/**
 * Me: my profile as HR holds it (GET /hr/me — read-only here; changes go
 * through HR), links to marks/overtime, documents, holidays and the team
 * calendar, app version,
 * and sign out. Bank/PAN show only the last 4 digits the server sends.
 */
import { Alert, Pressable, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../../src/api';
import { router, type Href } from 'expo-router';
import Constants from 'expo-constants';
import { Ionicons } from '@expo/vector-icons';
import { useEmployee, useSession } from '../../src/auth/session';
import { confirmSignOut } from '../../src/auth/confirmSignOut';
import { formatDay } from '../../src/lib/dates';
import { versionLabel } from '../../src/updates/useOtaUpdate';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Li, Screen, T, type IconName } from '../../src/ui';

const LINKS: { to: Href; label: string; hint: string; icon: IconName }[] = [
  { to: '/marks', label: 'Marks and overtime', hint: 'Late, early and overtime this month', icon: 'stopwatch-outline' },
  { to: '/documents', label: 'My documents', hint: 'Offer letter, ID and other files', icon: 'folder-open-outline' },
  { to: '/holidays', label: 'Holidays', hint: 'Days the company is closed', icon: 'sunny-outline' },
  { to: '/team-calendar', label: 'Team calendar', hint: 'Who on your team is on leave', icon: 'people-outline' },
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
  const status = useQuery({ queryKey: ['status'], queryFn: () => api.status() });
  const withdraw = useMutation({
    mutationFn: () => api.withdrawFace(),
    meta: { haptic: true },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['status'] }),
    onError: (err) => Alert.alert('Could not remove', errorMessage(err)),
  });
  const face = status.data?.face;
  if (!face || status.data?.manualAttendance) return null;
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
          ? `Set up${face.enrolledAt ? ` on ${formatDay(face.enrolledAt.slice(0, 10))}` : ''}. Used only to confirm it is you when you clock in.`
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

function Info({ label, value, last }: { label: string; value: string | null | undefined; last?: boolean }) {
  if (!value) return null;
  return (
    <Li last={last}>
      <T kind="small">{label}</T>
      <T kind="bodyBold" style={{ flexShrink: 1, textAlign: 'right', marginLeft: spacing.md }}>
        {value}
      </T>
    </Li>
  );
}

export default function Me() {
  const e = useEmployee();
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
        {LINKS.map((l, i) => (
          <Pressable key={l.label} onPress={() => router.push(l.to)} accessibilityRole="button" accessibilityHint={l.hint}>
            <Li last={i === LINKS.length - 1}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, flex: 1 }}>
                <Ionicons name={l.icon} size={20} color={colors.green} />
                <View style={{ flex: 1 }}>
                  <T kind="bodyBold">{l.label}</T>
                  <T kind="small">{l.hint}</T>
                </View>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Li>
          </Pressable>
        ))}
      </Card>

      <Card style={{ paddingVertical: 4 }}>
        <T kind="label" style={{ marginTop: 8 }}>
          Work
        </T>
        <Info label="Joined" value={e.joinDate ? `${formatDay(e.joinDate)} ${e.joinDate.slice(0, 4)}` : null} />
        <Info label="Type" value={e.employmentType ? TYPE_LABEL[e.employmentType] ?? e.employmentType : null} />
        <Info label="Work email" value={e.workEmail} />
        <Info label="Phone" value={e.phone} last />
      </Card>

      {e.bank?.accountLast4 || e.panLast4 || e.uan ? (
        <Card style={{ paddingVertical: 4 }}>
          <T kind="label" style={{ marginTop: 8 }}>
            Pay details
          </T>
          <Info label="Bank account" value={e.bank?.accountLast4 ? `••${e.bank.accountLast4}` : null} />
          <Info label="IFSC" value={e.bank?.ifsc} />
          <Info label="PAN" value={e.panLast4 ? `••${e.panLast4}` : null} />
          <Info label="UAN (PF)" value={e.uan} last />
        </Card>
      ) : null}

      {ec?.name ? (
        <Card style={{ paddingVertical: 4 }}>
          <T kind="label" style={{ marginTop: 8 }}>
            Emergency contact
          </T>
          <Info label={ec.relation || 'Contact'} value={ec.name} />
          <Info label="Phone" value={ec.phone} last />
        </Card>
      ) : null}

      <FaceCard />

      <T kind="small">Something wrong here? Ask HR to change it.</T>
      <Button label="Sign out" variant="danger" icon="log-out-outline" onPress={() => void confirmSignOut(e, signOut)} />
      <T kind="caption" style={{ textAlign: 'center' }}>
        RV Employee {versionLabel(Constants.expoConfig?.version)}
      </T>
    </Screen>
  );
}
