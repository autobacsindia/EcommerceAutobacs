/**
 * Company overview (RV web admin/overview): one India day's numbers, money
 * waiting, each team, what is overdue and what staff did. The admin only, read
 * only. Queues have no history, so on a past day they are marked "now".
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, type Href } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { adminCompanyApi, errorMessage } from '../src/api';
import type { Overview } from '../src/api/adminCompany';
import { amountLine, feedOrderId, FIRST_DAY, goodDay, hoursText, paidLabel, toPayLine, waitText } from '../src/lib/adminCompany';
import { addDays, formatDay, formatWhen, istDate } from '../src/lib/dates';
import { rupees } from '../src/lib/format';
import { money } from '../src/lib/money';
import { loaded } from '../src/lib/queryState';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Li, Screen, T, type Tone } from '../src/ui';
import { DateField } from '../src/ui/DateField';
import { DetailSkeleton, Section } from '../src/ui/kit';
import { Pressable } from '../src/ui/selectable';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { OVERVIEW_KEY } from '../src/work/keys';

const FEED_FIRST = 15;
const openOrder = (id: string) => router.push({ pathname: '/orders/[id]', params: { id, list: 'processing' } });

function Line({ label, value, hint, tone, now, href, last }: { label: string; value: string | number; hint?: string; tone?: Tone; now?: boolean; href?: Href; last?: boolean }) {
  const body = (
    <Li last={last}>
      <View style={{ flex: 1, gap: 2 }}>
        <T>{label}</T>
        {hint ? <T kind="caption">{hint}</T> : null}
        {now ? <T kind="caption" style={{ color: colors.info }}>Now, not for this date</T> : null}
      </View>
      <T kind="h2" style={tone === 'warn' ? { color: colors.warn } : undefined}>{value}</T>
    </Li>
  );
  return href ? <Pressable onPress={() => router.push(href)} accessibilityRole="button" accessibilityLabel={`${label}: ${value}`}>{body}</Pressable> : body;
}

function Body({ d }: { d: Overview }) {
  const [allFeed, setAllFeed] = useState(false);
  const past = !d.day.isToday;
  const at = new Date(d.generatedAt).getTime();
  const { today: t, money: m } = d;
  const foreign = (m.paidThisMonth.foreign ?? []).map((x) => money(x.amount, x.currency)).join(', ');
  const feed = allFeed ? d.feed : d.feed.slice(0, FEED_FIRST);
  return (
    <>
      {past ? <Card><T kind="small">Looking back at {formatDay(d.day.date)}. Orders, consultations, payments and staff actions are for that day. Lines marked “now” show today’s queue.</T></Card> : null}
      <Section title={past ? formatDay(d.day.date) : 'Today'}>
        <Line label="Orders paid" value={t.paidOrders} hint={`${rupees(t.paidValue)} · ${t.gtmOrders} GTM, ${t.websiteOrders} website`} href="/orders" />
        <Line label="Payment links waiting" value={t.salesLinksWaiting} hint="GTM orders the customer has not paid yet" now={past} />
        {past
          ? <Line label="Consultations received" value={t.consultationsReceived} href="/marketing/consultations" />
          : <Line label="New consultations" value={t.newConsultations} tone={t.newConsultations ? 'warn' : undefined} href="/marketing/consultations" />}
        <Line label="Open support tickets" value={t.openSupportTickets} now={past} href="/support" last />
      </Section>
      <Section title="Money waiting">
        <Line label="Waiting for accounts to approve" value={m.awaitingApproval.n} hint={amountLine(m.awaitingApproval)} now={past} href="/payments" />
        <Line label="Approved, for you to pay" value={m.toPay.n} hint={toPayLine(m.toPay)} now={past} href="/payments" />
        <Line label="Item refunds to pay" value={m.itemRefundsToPay} hint="Approved by accounts, waiting for you" tone={m.itemRefundsToPay ? 'warn' : undefined} now={past} href="/refunds" />
        <Line label={paidLabel(d.day)} value={rupees(m.paidThisMonth.amount)} last href="/payments"
          hint={[m.paidThisMonth.byTeam.map((x) => `${x.label} ${rupees(x.amount)}`).join(' · ') || 'Nothing yet', foreign ? `Also ${foreign} from foreign accounts, not in this total` : ''].filter(Boolean).join('. ')} />
      </Section>
      <Section title="Teams" right={<Button label="Team activity" variant="ghost" onPress={() => router.push('/team-activity')} />}>
        {d.teams.map((x, i) => (
          <Li key={x.team} last={i === d.teams.length - 1}>
            <View style={{ flex: 1, gap: 2 }}>
              <T kind="bodyBold">{x.label}</T>
              <T kind="caption">{x.members} people{x.online != null ? ` · ${x.online} online` : ''}</T>
              <T kind="caption">{past ? `${x.actionsOnDay} actions that day · ${x.actionsThisWeek} in the 7 days to it` : `${x.actionsOnDay} actions today · ${x.actionsThisWeek} this week`}</T>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              <Chip label={`${x.waiting} waiting${past ? ' now' : ''}`} tone="grey" />
              {x.overdue ? <Chip label={`${x.overdue} overdue`} tone="bad" /> : null}
            </View>
          </Li>
        ))}
      </Section>
      {!past && d.overdue.length ? (
        <Section title="Overdue now">
          {d.overdue.map((r, i) => (
            <Pressable key={`${r.orderId}-${r.stageLabel}`} onPress={() => openOrder(r.orderId)} accessibilityRole="button" accessibilityLabel={`Open order ${r.orderNumber}`}>
              <Li last={i === d.overdue.length - 1}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T kind="bodyBold">{r.orderNumber}</T>
                  <T kind="small">{r.customer} · {r.stageLabel}</T>
                  <T kind="caption" style={{ color: colors.bad }}>On {r.waitingFor} for {hoursText(r.waitingHours)}</T>
                </View>
              </Li>
            </Pressable>
          ))}
        </Section>
      ) : null}
      <Section title="People">
        {d.people.map((p, i) => (
          <Li key={p.id} last={i === d.people.length - 1}>
            <View style={{ flex: 1, gap: 2 }}>
              <T kind="bodyBold">{p.name}</T>
              <T kind="caption">{p.role || p.teamLabel} · {past ? `${p.actionsOnDay} that day, ${p.actionsThisWeek} in 7 days` : `${p.actionsThisWeek} actions this week`}</T>
              <T kind="caption">{!p.lastAction ? (past ? 'No activity those 7 days' : 'No activity this week') : past ? `Last ${formatWhen(p.lastAction)}` : `Last ${waitText(Math.max(0, at - Date.parse(p.lastAction)))} ago`}</T>
            </View>
            {p.online != null ? <Chip label={p.online ? 'Online' : 'Offline'} tone={p.online ? 'ok' : 'grey'} /> : null}
          </Li>
        ))}
      </Section>
      <Section title={past ? 'What everyone did that day' : 'What everyone has been doing'}>
        {d.feed.length ? null : <T kind="small">{past ? 'No staff activity that day.' : 'No staff activity yet.'}</T>}
        {feed.map((f, i) => {
          const order = feedOrderId(f.link);
          const row = (
            <Li last={i === feed.length - 1}>
              <View style={{ flex: 1, gap: 2 }}>
                <T kind="small"><T kind="bodyBold">{f.who}</T>{f.team ? ` (${f.team})` : ''} {f.text}</T>
                <T kind="caption">{formatWhen(f.at)} · {f.area}{order ? ' · tap to open the order' : ''}</T>
              </View>
            </Li>
          );
          return order ? <Pressable key={i} onPress={() => openOrder(order)} accessibilityRole="button">{row}</Pressable> : <View key={i}>{row}</View>;
        })}
        {!allFeed && d.feed.length > FEED_FIRST ? <Button label={`Show all ${d.feed.length}`} onPress={() => setAllFeed(true)} /> : null}
      </Section>
    </>
  );
}

export default function CompanyOverview() {
  const qc = useQueryClient();
  const today = istDate();
  // null = live. A chosen day stays chosen after midnight.
  const [picked, setPicked] = useState<string | null>(null);
  const day = picked ?? today;
  const pick = (ymd: string) => { if (goodDay(ymd, today)) setPicked(ymd === today ? null : ymd); };
  const query = useQuery({
    queryKey: [...OVERVIEW_KEY, picked ?? 'today'],
    queryFn: () => adminCompanyApi.overview(picked ?? undefined),
    refetchInterval: picked ? false : 60_000,
  });
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: OVERVIEW_KEY }));
  const state = loaded(query);
  return (
    <Screen {...pull}>
      <Stack.Screen options={{ title: 'Company overview' }} />
      <DateField label="Day" value={day} onChange={pick} min={FIRST_DAY} max={today} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Day before" disabled={day <= FIRST_DAY} onPress={() => pick(addDays(day, -1))} style={{ flex: 1 }} />
        <Button label="Next day" disabled={day >= today} onPress={() => pick(addDays(day, 1))} style={{ flex: 1 }} />
        <Button label="Today" disabled={!picked} onPress={() => setPicked(null)} style={{ flex: 1 }} />
      </View>
      {state.kind === 'loading' ? <DetailSkeleton /> : state.kind === 'failed' ? <ErrorState message={errorMessage(state.error)} onRetry={() => void query.refetch()} /> : (
        <>
          <T kind="caption">{query.error ? `Could not refresh: ${errorMessage(query.error)} Showing` : 'Updated'} {formatWhen(state.data.generatedAt)}</T>
          <Body key={state.data.day.date} d={state.data} />
        </>
      )}
    </Screen>
  );
}
