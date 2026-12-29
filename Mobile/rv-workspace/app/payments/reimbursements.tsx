/** Reimbursements in one month (RV web ReimbursementReport): per person and per task, for accounts and the admin. Every figure is the server's. The admin sets the fuel rate. */
import { useState } from 'react';
import { View } from 'react-native';
import { Stack } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, payReportsApi } from '../../src/api';
import { rateOf } from '../../src/api/payReports';
import { useMe } from '../../src/auth/session';
import { formatMonth, formatWhen, istMonth, shiftMonth } from '../../src/lib/dates';
import { rupees } from '../../src/lib/format';
import { ConfirmMoney } from '../../src/payments/ConfirmMoney';
import { KV, Problem } from '../../src/payments/parts';
import { useMoneySend } from '../../src/payments/useMoneySend';
import { spacing } from '../../src/theme';
import { Button, Card, ErrorState, Field, Screen, T } from '../../src/ui';
import { DetailSkeleton, Empty, Section } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';
import { usePullRefresh } from '../../src/ui/usePullRefresh';
import { EXPENSE_OPTIONS_KEY, REIMBURSEMENTS_KEY } from '../../src/work/keys';

function FuelRateCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...REIMBURSEMENTS_KEY, 'rate'], queryFn: () => payReportsApi.fuelRate() });
  const [text, setText] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const rate = rateOf(text ?? '');
  const save = useMoneySend({
    send: (n: number) => payReportsApi.setFuelRate(n),
    onSaved: async (s) => {
      setText(null); setAsking(false);
      await Promise.all([REIMBURSEMENTS_KEY, EXPENSE_OPTIONS_KEY].map((queryKey) => qc.invalidateQueries({ queryKey })));
      showToast({ text: `The fuel rate is ${rupees(s.fuelRatePerKm)} per km.`, icon: 'checkmark-circle-outline', tone: 'ok' });
    },
    onRefused: () => { setAsking(false); return q.refetch(); },
  });
  const s = q.data;
  return (
    <Section title="Fuel rate">
      {s ? <T kind="bodyBold">{rupees(s.fuelRatePerKm)} per km</T> : <T kind="small">{q.error ? errorMessage(q.error) : 'Loading…'}</T>}
      {s?.updatedByName ? <T kind="caption">Set by {s.updatedByName}{s.updatedAt ? `, ${formatWhen(s.updatedAt)}` : ''}</T> : null}
      <T kind="caption">New fuel claims use this rate. Claims already raised keep theirs.</T>
      <Problem text={save.error} />
      {!s ? null : text === null ? <Button label="Change the rate" onPress={() => { save.reset(); setText(String(s.fuelRatePerKm)); }} />
        : asking && rate ? <ConfirmMoney question={`Pay ${rupees(rate)} per km on new fuel claims?`} yes="Yes, save" busy={save.busy} onBack={() => setAsking(false)} onYes={() => save.submit(rate)} />
        : (
          <>
            <Field label="₹ per km" value={text} onChangeText={setText} keyboardType="decimal-pad" />
            <Button label="Save" variant="primary" disabled={!rate} onPress={() => setAsking(true)} />
            <Button label="Back" variant="ghost" onPress={() => setText(null)} />
          </>
        )}
    </Section>
  );
}

export default function Reimbursements() {
  const admin = useMe().role === 'admin';
  const now = istMonth();
  const [month, setMonth] = useState(now);
  const q = useQuery({ queryKey: [...REIMBURSEMENTS_KEY, 'report', month], queryFn: () => payReportsApi.report(month), staleTime: 0 });
  const r = q.data;
  const claims = (n: number) => `${n} claim${n === 1 ? '' : 's'}`;
  const km = (n: number) => (n > 0 ? `, ${n.toLocaleString('en-IN')} km` : '');
  return (
    <Screen {...usePullRefresh(q.refetch)}>
      <Stack.Screen options={{ title: 'Reimbursements' }} />
      {admin ? <FuelRateCard /> : null}
      <T kind="h2">Spent in {formatMonth(month)}</T>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Earlier" icon="chevron-back-outline" onPress={() => setMonth(shiftMonth(month, -1))} style={{ flex: 1 }} />
        <Button label="Later" disabled={month >= now} onPress={() => setMonth(shiftMonth(month, 1))} style={{ flex: 1 }} />
      </View>
      {q.error && !r ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : !r ? <DetailSkeleton /> : (
        <>
          <Card style={{ gap: 4 }}>
            <T kind="h2">{rupees(r.total.amount)}</T>
            <T kind="small">{claims(r.total.count)}{km(r.total.km)}</T>
            <T kind="small">{rupees(r.total.paid)} paid, {rupees(r.total.waiting)} not paid yet</T>
          </Card>
          <T kind="label">Per person</T>
          {r.people.length ? r.people.map((p) => (
            <Card key={p.id} style={{ gap: 4 }}>
              <T kind="bodyBold">{p.name}: {rupees(p.amount)}</T>
              <T kind="caption">{[p.teamLabel, claims(p.count)].filter(Boolean).join(' · ')}</T>
              <KV k="Fuel" v={p.byType.fuel ? `${rupees(p.byType.fuel)}${km(p.km)}` : null} />
              <KV k="Food" v={p.byType.food ? rupees(p.byType.food) : null} />
              <KV k="Transport" v={p.byType.transport ? rupees(p.byType.transport) : null} />
              <KV k="Others" v={p.byType.other ? rupees(p.byType.other) : null} />
              <KV k="Paid" v={rupees(p.paid)} />
            </Card>
          )) : <Empty title="No reimbursements in this month" />}
          <T kind="label">Per task</T>
          {r.tasks.length ? r.tasks.map((t) => (
            <Card key={t.id} style={{ gap: 4 }}>
              <T kind="bodyBold">{t.code}: {rupees(t.amount)}</T>
              <T kind="small">{t.title}</T>
              <T kind="caption">{claims(t.count)}{km(t.km)}, {rupees(t.paid)} paid</T>
            </Card>
          )) : <T kind="small">No claims linked to a task in this month.</T>}
          {r.capped ? <T kind="caption">Showing the largest 200 people and tasks.</T> : null}
        </>
      )}
    </Screen>
  );
}
