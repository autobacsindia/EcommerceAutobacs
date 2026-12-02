/**
 * Home: today at a glance, then everything this person can open.
 *   Tiles      the server's own counts (GET /staff/tasks/summary; accounts also
 *              the first-page counts of what waits for them). Never worked out here.
 *   Your work  one row per section the RV web menu gives this person (lib/roles.ts).
 * Pull down to refresh every number.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { openTeamChat } from '../../src/lib/chatLink';
import { router, type Href } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { workApi } from '../../src/api';
import { useAccess, useMe } from '../../src/auth/session';
import { greeting } from '../../src/lib/dates';
import { roleLine, WORK_QUEUE_LABELS } from '../../src/lib/roles';
import { HOME_KEY, SUMMARY_KEY } from '../../src/work/keys';
import { spacing } from '../../src/theme';
import { Card, Screen, T } from '../../src/ui';
import { NavRow, StatTile } from '../../src/ui/kit';

const go = (href: Href) => () => router.push(href);

const QUEUE_ICON = { procurement: 'cube-outline', deliveries: 'car-outline', decisions: 'call-outline', refunds: 'wallet-outline' } as const;
const QUEUE_HINT = {
  procurement: 'Stock checks, suppliers and shipping',
  deliveries: 'Parcels in transit, overdue first',
  decisions: 'Out-of-stock items waiting for the customer',
  refunds: 'Cancelled orders whose refund is due',
} as const;

export default function Home() {
  const me = useMe();
  const access = useAccess();
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);

  const summary = useQuery({ queryKey: SUMMARY_KEY, queryFn: () => workApi.taskSummary() });
  const payments = useQuery({ queryKey: [...HOME_KEY, 'payments'], queryFn: () => workApi.payments(null), enabled: access.approvals });
  const transfers = useQuery({ queryKey: [...HOME_KEY, 'transfers'], queryFn: () => workApi.bankTransfers(null), enabled: access.approvals });

  const s = summary.data;
  // First page + server summary: the count when the server sent one, else what is on the page (a "+" when more pages exist).
  const pagedCount = (d: { summary?: { count: number }; nextCursor: string | null } | undefined, rows: number) =>
    d ? (d.summary ? d.summary.count : `${rows}${d.nextCursor ? '+' : ''}`) : null;

  const first = me.name.split(/\s+/)[0] || me.name;
  const rows: { icon: Parameters<typeof NavRow>[0]['icon']; label: string; hint: string; href: Href; count?: number | null; show: boolean }[] = [
    { icon: 'notifications-outline', label: 'Notifications', hint: 'Task updates, mentions and due dates', href: '/inbox', count: s?.inbox, show: true },
    { icon: 'checkbox-outline', label: 'My tasks and jobs', hint: 'Due today, overdue and upcoming', href: '/tasks', show: access.tasks },
    { icon: 'shield-checkmark-outline', label: 'Waiting for approval', hint: 'Supplier payments, expenses and bank transfers', href: '/approvals', show: access.approvals },
    { icon: 'document-text-outline', label: 'Quotations', hint: me.staff?.isHead ? 'Your team’s quotes and discount requests' : 'Your quotes, on hold and accepted', href: '/quotations', show: access.quotations },
    ...access.workQueues.map((wq) => ({
      icon: QUEUE_ICON[wq], label: WORK_QUEUE_LABELS[wq], hint: QUEUE_HINT[wq],
      href: { pathname: '/work-queue', params: { queue: wq } } as Href, show: true,
    })),
    { icon: 'receipt-outline', label: 'Orders', hint: 'Status, parcels and tracking', href: '/orders', show: access.orderLists.length > 0 },
    { icon: 'return-down-back-outline', label: 'Returns', hint: 'Returned items your team handles', href: '/returns', show: access.returnQueues.length > 0 },
    { icon: 'cash-outline', label: 'Extra charges', hint: 'Extra amounts on paid orders', href: '/extra-charges', show: access.extraCharges },
    { icon: 'hourglass-outline', label: 'B2B / B2C · Pay later', hint: 'Shipped before payment — what is owed', href: '/pay-later', show: access.payLater },
    { icon: 'business-outline', label: 'Suppliers', hint: 'Contacts and how we pay them', href: '/suppliers', show: access.suppliers },
    { icon: 'chatbox-ellipses-outline', label: 'Supplier enquiries', hint: 'Price requests and replies', href: '/enquiries', show: access.enquiries },
    { icon: 'bug-outline', label: 'Website errors', hint: 'Problems customers hit on the website', href: '/site-errors', show: access.siteErrors },
    { icon: 'call-outline', label: 'Leads', hint: 'Follow-ups and next dates', href: '/leads', show: access.websiteLeads || access.metaLeads },
    { icon: 'stats-chart-outline', label: 'Team summary', hint: 'Open, late and done this week, by person', href: '/team', show: access.teamSummary },
    { icon: 'alarm-outline', label: 'My delays', hint: 'What you own that is late, due today or coming up', href: '/delays', show: access.delays },
    { icon: 'wallet-outline', label: 'Payments', hint: 'Raise an expense, follow what you raised', href: '/payments', show: access.payments },
    { icon: 'trophy-outline', label: 'My Roav Points', hint: 'This month’s points, slab and payout', href: '/roav-points', show: access.roavPoints },
    { icon: 'star-outline', label: 'Google reviews', hint: me.staff?.team === 'sales' ? 'Review screenshots you sent and their points' : 'Check review screenshots from GTM', href: '/google-reviews', show: access.googleReviews },
    { icon: 'bulb-outline', label: 'Problems log', hint: 'Report a problem, record what you tried', href: '/problems', show: true },
  ];
  const shown = rows.filter((r) => r.show);

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try {
          await Promise.all([qc.invalidateQueries({ queryKey: SUMMARY_KEY }), qc.invalidateQueries({ queryKey: HOME_KEY })]);
        } finally {
          setRefreshing(false);
        }
      }}
    >
      <View style={{ gap: 2 }}>
        <T kind="small">{greeting()},</T>
        <T kind="h1">{first}</T>
        <T kind="caption">{roleLine(me)}</T>
      </View>

      {summary.error ? (
        <Card><T kind="small">Could not load your numbers. Pull down to try again.</T></Card>
      ) : null}
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <StatTile label="Late tasks" value={s?.late} tone={s?.late ? 'bad' : 'ink'} icon="alert-circle-outline" loading={summary.isPending} onPress={go('/tasks')} />
        <StatTile label="Due today" value={s?.today} tone={s?.today ? 'warn' : 'ink'} icon="today-outline" loading={summary.isPending} onPress={go('/tasks')} />
        <StatTile label="Unread" value={s?.inbox} tone={s?.inbox ? 'info' : 'ink'} icon="notifications-outline" loading={summary.isPending} onPress={go('/inbox')} />
      </View>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <StatTile label="In progress" value={s?.inProgress} icon="play-circle-outline" loading={summary.isPending} />
        <StatTile label="Done this week" value={s?.doneWeek} tone="ok" icon="checkmark-done-outline" loading={summary.isPending} />
        <StatTile label="Dates to decide" value={s?.approvals} tone={s?.approvals ? 'warn' : 'ink'} icon="calendar-outline" loading={summary.isPending} onPress={go('/tasks')} />
      </View>

      {access.approvals ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <StatTile
            label="Payments to approve" icon="wallet-outline" onPress={go('/approvals')} loading={payments.isPending}
            value={pagedCount(payments.data, payments.data?.requests.length ?? 0)} tone="warn"
          />
          <StatTile
            label="Bank transfers to check" icon="business-outline" onPress={go({ pathname: '/approvals', params: { tab: 'transfers' } })}
            loading={transfers.isPending} value={pagedCount(transfers.data, transfers.data?.transfers.length ?? 0)} tone="warn"
          />
        </View>
      ) : null}

      <T kind="label">Your work</T>
      <Card style={{ paddingVertical: 2 }}>
        {shown.map((r) => (
          <NavRow key={r.label} icon={r.icon} label={r.label} hint={r.hint} count={r.count} onPress={go(r.href)} />
        ))}
        <NavRow icon="chatbubbles-outline" label="Team chat" hint="Opens the RV Chats app" onPress={() => void openTeamChat()} last />
      </Card>
      <T kind="caption" style={{ textAlign: 'center' }}>
        Product editing, price tools, reports and HR (leave, attendance, salary — RV Employee app) stay elsewhere.
      </T>
    </Screen>
  );
}
