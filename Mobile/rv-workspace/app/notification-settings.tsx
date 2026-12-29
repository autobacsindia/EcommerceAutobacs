/**
 * Notification settings: is the phone allowed to show them at all, and which
 * groups ring the phone. A muted group still lands in the notification centre —
 * only the push is skipped (the server checks this on every send). Each switch
 * shows the server's answer; nothing flips before the server has saved it.
 */
import { useEffect, useState } from 'react';
import { Linking, Platform, Switch, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, notifyApi, type NotifyGroup } from '../src/api';
import { NOTIFY_SETTINGS_KEY } from '../src/push/keys';
import { pushPermission, registerForPush, usePushStatus } from '../src/push/usePush';
import { describePush } from '../src/push/status';
import { colors, spacing } from '../src/theme';
import { Button, Card, ErrorState, Li, Screen, T } from '../src/ui';
import { ListSkeleton } from '../src/ui/kit';
import { SectionTitle } from '../src/ui/premium';

function PhoneCard() {
  const status = usePushStatus();
  const [perm, setPerm] = useState<Perm | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { pushPermission().then(setPerm, () => setPerm('unsupported')); }, [status]);
  if (!perm) return null;
  // The phone's permission wins when it says no; otherwise the set-up state says why it may not ring.
  const shown = perm === 'unsupported' ? 'unsupported' : perm !== 'granted' ? 'off' : status === 'unknown' || status === 'off' ? 'ready' : status;
  const look = describePush(shown);
  const hint = shown === 'off' && perm === 'denied' ? 'Turn them on for RV Workspace in your phone’s settings.' : look.hint;
  const on = look.on;
  return (
    <Card style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center', backgroundColor: on ? colors.greenSoft : colors.warnSoft, borderColor: on ? colors.greenSoft : colors.warnSoft }}>
      <Ionicons name={on ? 'notifications' : 'notifications-off-outline'} size={26} color={on ? colors.green : colors.warn} />
      <View style={{ flex: 1, gap: 2 }}>
        <T kind="bodyBold" style={{ color: on ? colors.green : colors.warn }}>{look.title}</T>
        {hint ? <T kind="small">{hint}</T> : null}
        {perm === 'denied' ? <Button label="Open phone settings" icon="settings-outline" onPress={() => void Linking.openSettings()} style={{ marginTop: 6 }} /> : null}
        {perm === 'undetermined' ? (
          <Button
            label="Turn on" variant="primary" loading={busy} style={{ marginTop: 6 }}
            onPress={async () => {
              setBusy(true);
              try { await registerForPush({ ask: true }); } finally { setBusy(false); setPerm(await pushPermission()); }
            }}
          />
        ) : null}
      </View>
    </Card>
  );
}

type Perm = Awaited<ReturnType<typeof pushPermission>>;

export default function NotificationSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: NOTIFY_SETTINGS_KEY, queryFn: () => notifyApi.settings() });
  const save = useMutation({
    mutationFn: (muted: NotifyGroup[]) => notifyApi.saveSettings(muted),
    meta: { haptic: true },
    onSuccess: (groups) => qc.setQueryData(NOTIFY_SETTINGS_KEY, groups),
  });

  return (
    <Screen>
      <PhoneCard />
      <SectionTitle title="Ring my phone for" />
      {q.isPending ? <ListSkeleton rows={4} /> : q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : (
        <Card style={{ paddingVertical: 4 }}>
          {q.data.map((g, i) => {
            const pending = save.isPending && save.variables && (save.variables.includes(g.key) !== g.muted);
            return (
              <Li key={g.key} last={i === q.data.length - 1}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T kind="bodyBold">{g.label}</T>
                  <T kind="caption">{g.hint}</T>
                </View>
                <Switch
                  value={!g.muted}
                  disabled={save.isPending}
                  onValueChange={(on) => {
                    const muted = q.data.filter((x) => (x.key === g.key ? !on : x.muted)).map((x) => x.key);
                    save.mutate(muted);
                  }}
                  trackColor={{ true: colors.green, false: colors.line }}
                  thumbColor={Platform.OS === 'android' ? colors.white : undefined}
                  accessibilityLabel={`${g.label}: ${g.muted ? 'off' : 'on'}`}
                  style={pending ? { opacity: 0.5 } : undefined}
                />
              </Li>
            );
          })}
        </Card>
      )}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      <T kind="caption">Muted ones still show in Notifications. On Android you can also change sound and vibration per group in the phone’s app settings.</T>
    </Screen>
  );
}
