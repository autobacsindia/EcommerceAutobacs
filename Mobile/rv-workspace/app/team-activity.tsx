/**
 * Team activity (RV web admin/team-activity): what each team holds now, how long
 * each step took, and one order's steps (this screen with ?order=). The admin
 * only, read only. A wait counts against the team the order was waiting on.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { adminCompanyApi, errorMessage } from '../src/api';
import type { PerfDays, PerfRow } from '../src/api/adminCompany';
import { activityTeam, hoursText, waitText } from '../src/lib/adminCompany';
import { formatWhen } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { loaded } from '../src/lib/queryState';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Li, Screen, Segmented, T } from '../src/ui';
import { DetailSkeleton, Empty, Section } from '../src/ui/kit';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { TEAM_ACTIVITY_KEY } from '../src/work/keys';

/** Loading, failed, or the data with a quiet line when a refresh failed. */
function Loaded<D>({ query, children }: { query: UseQueryResult<D>; children: (data: D) => React.ReactNode }) {
  const s = loaded(query);
  if (s.kind === 'loading') return <DetailSkeleton />;
  if (s.kind === 'failed') return <ErrorState message={errorMessage(s.error)} onRetry={() => void query.refetch()} />;
  return (
    <>
      {query.error ? <T kind="small" style={{ color: colors.warn }}>Could not refresh: {errorMessage(query.error)} Showing what was loaded.</T> : null}
      {children(s.data)}
    </>
  );
}

function Waiting() {
  const query = useQuery({ queryKey: [...TEAM_ACTIVITY_KEY, 'waiting'], queryFn: () => adminCompanyApi.waiting() });
  return (
    <Loaded query={query}>
      {(d) => (
        <>
          {d.teams.length ? (
            <Section title="By team">
              {d.teams.map((t, i) => (
                <Li key={t.team} last={i === d.teams.length - 1}>
                  <T kind="bodyBold" style={{ flex: 1 }}>{activityTeam(t.team)}</T>
                  <T kind="small">{t.waiting} waiting</T>
                  {t.overdue ? <Chip label={`${t.overdue} overdue`} tone="bad" /> : null}
                </Li>
              ))}
            </Section>
          ) : null}
          {d.truncated ? <T kind="caption">The list is capped, so some orders may be missing.</T> : null}
          {d.rows.length ? null : <Empty title="Nothing is waiting on any team right now" />}
          {d.rows.map((r) => (
            <Card key={`${r.orderId}-${r.stage}`} style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <T kind="bodyBold" style={{ flex: 1 }}>{r.orderNumber}</T>
                <Chip label={hoursText(r.waitingHours)} tone={r.overdue ? 'bad' : 'grey'} />
              </View>
              <T kind="caption">{r.customer} · {rupees(r.totalAmount)}</T>
              <T kind="small">{r.stageLabel}, waiting on {r.waitingFor}</T>
              {r.limitHours != null ? <T kind="caption">Limit {hoursText(r.limitHours)}{r.overdue ? ', overdue' : ''}</T> : null}
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                <Button label="See the steps" onPress={() => router.push({ pathname: '/team-activity', params: { order: r.orderId } })} style={{ flex: 1 }} />
                <Button label="Open order" onPress={() => router.push({ pathname: '/orders/[id]', params: { id: r.orderId, list: 'processing' } })} style={{ flex: 1 }} />
              </View>
            </Card>
          ))}
        </>
      )}
    </Loaded>
  );
}

function PerfList({ title, rows }: { title: string; rows: (PerfRow & { id?: string; name?: string })[] }) {
  return (
    <Section title={title}>
      {rows.length ? null : <T kind="small">Nothing in this period.</T>}
      {rows.map((r, i) => (
        <Li key={r.id ?? r.team} last={i === rows.length - 1}>
          <View style={{ flex: 1, gap: 2 }}>
            <T kind="bodyBold">{r.name ?? activityTeam(r.team)}</T>
            <T kind="caption">{r.name ? `${activityTeam(r.team)} · ` : ''}{r.steps} steps · typical wait {r.medianHours != null ? hoursText(r.medianHours) : 'not known'}</T>
          </View>
          <T kind="bodyBold" style={{ color: r.late ? colors.bad : colors.muted }}>{r.late} late ({r.lateShare}%)</T>
        </Li>
      ))}
    </Section>
  );
}

function Speed() {
  const [days, setDays] = useState<PerfDays>('30');
  const query = useQuery({ queryKey: [...TEAM_ACTIVITY_KEY, 'performance', days], queryFn: () => adminCompanyApi.performance(days) });
  return (
    <>
      <Segmented value={days} onChange={setDays} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} />
      <Loaded query={query}>
        {(d) => (
          <>
            <T kind="caption">{d.orders} orders in this period{d.truncated ? ' (the list is capped)' : ''}. “Typical” is the middle wait; “late” means past that step’s limit.</T>
            <PerfList title="By team" rows={d.teams} />
            <PerfList title="By person" rows={d.people} />
          </>
        )}
      </Loaded>
    </>
  );
}

function Steps({ orderId }: { orderId: string }) {
  const query = useQuery({ queryKey: [...TEAM_ACTIVITY_KEY, 'order', orderId], queryFn: () => adminCompanyApi.timeline(orderId) });
  return (
    <Loaded query={query}>
      {(d) => (
        <>
          <Card style={{ gap: 4 }}>
            <T kind="h2">Order {d.orderNumber}</T>
            <T kind="small">{d.customer} · {rupees(d.totalAmount)} · {d.seller ? `sold by ${d.seller}` : 'website order'}</T>
            {d.waitingNow.map((w) => <T key={w.stage} kind="small" style={{ color: colors.warn }}>Waiting now: {w.stageLabel}, on {w.waitingFor} since {formatWhen(w.since)}</T>)}
            <Button label="Open order" onPress={() => router.push({ pathname: '/orders/[id]', params: { id: d.orderId, list: 'processing' } })} />
          </Card>
          <Section title="Steps">
            {d.steps.length ? null : <T kind="small">No steps recorded yet.</T>}
            {d.steps.map((s, i) => (
              <Li key={i} last={i === d.steps.length - 1}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T kind="bodyBold">{s.label}{s.item ? `: ${s.item}` : ''}</T>
                  <T kind="caption">{formatWhen(s.at)}{s.by ? ` · ${s.by}${s.byTeam ? ` (${activityTeam(s.byTeam)})` : ''}` : ''}</T>
                  {s.waited ? (
                    <T kind="caption" style={s.waited.late ? { color: colors.bad } : undefined}>
                      Waited {waitText(s.waited.ms)} at “{s.waited.stageLabel}” on {activityTeam(s.waited.team)}{s.waited.late && s.waited.limitHours != null ? `, late (limit ${hoursText(s.waited.limitHours)})` : ''}
                    </T>
                  ) : null}
                  {s.note ? <T kind="small">{s.note}</T> : null}
                </View>
              </Li>
            ))}
          </Section>
        </>
      )}
    </Loaded>
  );
}

export default function TeamActivity() {
  const qc = useQueryClient();
  const { order } = useLocalSearchParams<{ order?: string }>();
  const [tab, setTab] = useState<'waiting' | 'speed'>('waiting');
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: TEAM_ACTIVITY_KEY }));
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: order ? 'Order steps' : 'Team activity' }} />
      {order ? <Steps orderId={order} /> : (
        <>
          <Segmented value={tab} onChange={setTab} options={[{ value: 'waiting', label: 'Waiting now' }, { value: 'speed', label: 'Performance' }]} />
          {tab === 'waiting' ? <Waiting /> : <Speed />}
        </>
      )}
    </Screen>
  );
}
