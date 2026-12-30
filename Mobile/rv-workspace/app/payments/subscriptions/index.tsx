/**
 * Subscriptions and dues (GET /subscription-dues) — RV web's Payments, "Subscriptions & dues":
 * every tool and bill the team pays for, soonest due first. A team sees its own; accounts and
 * the admin see every team's. Tap one to check it, mark it paid, or edit it.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { duesApi, type Due } from '../../../src/api';
import { DUE_VIEWS, dueBill, dueIn, dueParams, paidWith, type DueView } from '../../../src/api/dues';
import { useAccess } from '../../../src/auth/session';
import { formatDay, formatMonth } from '../../../src/lib/dates';
import { rupees } from '../../../src/lib/format';
import { Choice } from '../../../src/returns/ReturnForms';
import { colors, spacing } from '../../../src/theme';
import { Button, Card, Chip, Screen, T, type Tone } from '../../../src/ui';
import { Empty, PagedList } from '../../../src/ui/kit';
import { ChipRow, FilterChip, SearchBar } from '../../../src/ui/premium';
import { Pressable } from '../../../src/ui/selectable';
import { TEAMS } from '../../../src/ui/TeamPicker';
import { useDebounced } from '../../../src/ui/useDebounced';
import { usePullRefresh } from '../../../src/ui/usePullRefresh';
import { SUBSCRIPTIONS_KEY } from '../../../src/work/keys';

const TONE: Record<string, Tone> = { waiting: 'warn', approved: 'info', paid: 'ok', rejected: 'bad', pending: 'warn', verified: 'ok' };

function DueCard({ s }: { s: Due }) {
  const chip = s.current ? { label: s.current.state === 'rejected' ? 'Payment rejected' : s.current.stateLabel, tone: TONE[s.current.state] }
    : s.can.markPaid ? { label: 'Ready to mark paid', tone: 'info' as Tone } : { label: s.statusLabel, tone: TONE[s.status] };
  return (
    <Pressable onPress={() => router.push({ pathname: '/payments/subscriptions/[id]', params: { id: s.id } })} accessibilityRole="button" accessibilityLabel={`Open ${s.name}`}>
      <Card style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
          <T kind="bodyBold" style={{ flex: 1 }}>{s.name}</T>
          <T kind="bodyBold">{dueBill(s)}</T>
        </View>
        <T kind="caption">{s.number} · {s.teamLabel} · {s.kindLabel} · {paidWith(s.payment)}</T>
        <T kind="small" style={{ color: s.overdue ? colors.bad : s.dueInDays <= 7 ? colors.warn : colors.muted }}>{formatDay(s.dueDate)} · {dueIn(s.dueInDays)}</T>
        <View style={{ flexDirection: 'row' }}><Chip label={chip.label} tone={chip.tone} /></View>
      </Card>
    </Pressable>
  );
}

export default function Subscriptions() {
  const desk = useAccess().paymentsDesk;
  const [view, setView] = useState<DueView>('all');
  const [team, setTeam] = useState('');
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const params = dueParams(view, q, desk ? team : '');
  const query = useInfiniteQuery({
    queryKey: [...SUBSCRIPTIONS_KEY, 'list', params], queryFn: ({ pageParam }) => duesApi.list(params, pageParam),
    initialPageParam: null as string | null, getNextPageParam: (last) => last.nextCursor,
  });
  const months = useQuery({ queryKey: [...SUBSCRIPTIONS_KEY, 'monthly', desk ? team : ''], queryFn: () => duesApi.monthly(desk ? team : '') });
  const summary = query.data?.pages[0]?.summary;
  return (
    <Screen {...usePullRefresh(query.refetch, months.refetch)}>
      <Stack.Screen options={{ title: 'Subscriptions and dues' }} />
      <T kind="small">Every tool, subscription and bill {desk ? 'each team pays' : 'your team pays'} for, and when it is next due. Accounts checks each one.</T>
      <Button label="Add one" variant="primary" icon="add-circle-outline" onPress={() => router.push('/payments/subscriptions/form')} />
      {months.data?.length ? (
        <Card style={{ gap: 4 }}>
          <T kind="label">Paid per month</T>
          {months.data.slice(0, 3).map((m) => <T key={m.month} kind="small">{formatMonth(m.month)}: {rupees(m.rupees)} · {m.bills} bill{m.bills === 1 ? '' : 's'}{m.unpriced ? ` · ${m.unpriced} without rupees yet` : ''}</T>)}
        </Card>
      ) : null}
      <ChipRow>{DUE_VIEWS.map((v) => <FilterChip key={v.value} label={v.label} on={view === v.value} onPress={() => setView(v.value)} />)}</ChipRow>
      {desk ? <Choice value={team} onChange={setTeam} options={[{ value: '', label: 'All teams' }, ...TEAMS]} /> : null}
      <SearchBar value={text} onChange={setText} placeholder="Name, what it is for, SD number" />
      {summary ? <T kind="caption">{summary.count}{summary.capped ? '+' : ''} item{summary.count === 1 ? '' : 's'}</T> : null}
      <PagedList query={query} what="Subscriptions" rowsOf={(p) => p.items}
        empty={<Empty icon="repeat-outline" title={q || view !== 'all' || team ? 'Nothing matches' : 'No subscriptions yet'} hint="Add the tools and bills your team pays for." />}
        render={(rows) => <View style={{ gap: spacing.sm }}>{rows.map((s) => <DueCard key={s.id} s={s} />)}</View>} />
    </Screen>
  );
}
