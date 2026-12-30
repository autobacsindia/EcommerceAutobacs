/**
 * Feature switches — the same page as RV web's Team → Feature switches. Turn a part
 * of any app (website, staff panel, customer app, RV Team, RV Workspace, RV Chat,
 * Partner) on or off without an app update. Only the Developer head may change one;
 * the admin sees them read-only. The server checks this on every change and writes
 * the audit log; a risky switch (Clock-in) needs its name typed before it goes off.
 */
import { useState } from 'react';
import { ScrollView, Switch, View } from 'react-native';
import { Stack } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../src/api';
import { featureSwitchesApi } from '../src/api/features';
import { useMe } from '../src/auth/session';
import { canChangeSwitches, confirmMatches, offCount, type FeatureApp, type FeatureSwitch } from '../src/lib/featureSwitches';
import { formatWhen } from '../src/lib/dates';
import { FEATURE_SWITCHES_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Loading, Screen, T } from '../src/ui';

function SwitchRow({ app, f, canChange }: { app: string; f: FeatureSwitch; canChange: boolean }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [typed, setTyped] = useState('');
  // Never optimistic: the switch moves only after the server has saved it.
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (v: { enabled: boolean; confirm?: string }) => featureSwitchesApi.set(app, f.key, v.enabled, v.confirm),
    onSuccess: () => { setAsking(false); setTyped(''); },
    onSettled: () => qc.invalidateQueries({ queryKey: FEATURE_SWITCHES_KEY }),
  });
  const flip = (next: boolean) => {
    if (!next && f.risky) { setAsking(true); return; }
    save.mutate({ enabled: next });
  };
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <T kind="bodyBold">{f.label}</T>
            {f.risky ? <Chip label="Careful" tone="bad" /> : null}
            {!f.enabled ? <Chip label="Off" tone="grey" /> : null}
          </View>
          <T kind="small">{f.description}</T>
          {f.updatedBy ? <T kind="caption">Changed by {f.updatedBy} · {formatWhen(f.updatedAt)}</T> : null}
        </View>
        <Switch
          value={f.enabled}
          onValueChange={flip}
          disabled={!canChange || save.isPending || asking}
          trackColor={{ true: colors.green, false: colors.line }}
          accessibilityLabel={`${f.label}: ${f.enabled ? 'on' : 'off'}`}
          accessibilityHint={canChange ? 'Turns this feature on or off for everyone' : 'Only the Developer head can change this'}
        />
      </View>
      {asking ? (
        <View style={{ gap: spacing.sm, borderWidth: 1, borderColor: colors.bad, borderRadius: 12, padding: spacing.md }}>
          <T kind="small">Turning this off affects everyone at once. Type <T kind="bodyBold">{f.label}</T> to confirm.</T>
          <Field label="Name of the switch" value={typed} onChangeText={setTyped} autoCapitalize="none" autoCorrect={false} />
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Button label="Cancel" onPress={() => { setAsking(false); setTyped(''); }} style={{ flex: 1 }} disabled={save.isPending} />
            <Button
              label="Turn off"
              variant="danger"
              disabled={!confirmMatches(f.label, typed)}
              loading={save.isPending}
              onPress={() => save.mutate({ enabled: false, confirm: typed })}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      ) : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
    </Card>
  );
}

export default function FeatureSwitches() {
  const me = useMe();
  const canChange = canChangeSwitches(me);
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const q = useQuery({ queryKey: FEATURE_SWITCHES_KEY, queryFn: featureSwitchesApi.list, staleTime: 15_000 });
  const apps: FeatureApp[] = q.data ?? [];
  const app = apps.find((a) => a.app === picked) ?? apps[0];
  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: FEATURE_SWITCHES_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Feature switches' }} />
      {!canChange ? <T kind="small">You can see the switches. Only the Developer head can change them.</T> : null}
      {q.isPending ? <Loading /> : q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : (
        <>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
            {apps.map((a) => {
              const off = offCount(a);
              return (
                <Button
                  key={a.app}
                  label={off ? `${a.label} · ${off} off` : a.label}
                  variant={a.app === app?.app ? 'primary' : 'outline'}
                  onPress={() => setPicked(a.app)}
                />
              );
            })}
          </ScrollView>
          {app ? (
            <View style={{ gap: spacing.sm }}>
              <T kind="caption">{app.audience === 'staff' ? 'Staff app' : 'Customers see this'} · phone apps pick up a change within a minute</T>
              {app.flags.map((f) => <SwitchRow key={f.key} app={app.app} f={f} canChange={canChange} />)}
            </View>
          ) : null}
        </>
      )}
    </Screen>
  );
}
