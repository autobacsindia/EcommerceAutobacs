/**
 * Home = "Today" (ClickUp Home / Todoist Today): a greeting, today's progress
 * ring, what needs me, what is late, what is due today, the newest
 * notifications, and then every section this person has (lib/roles.ts).
 *
 * Every number is the server's: the ring is done-today vs still-open-today
 * from the panel's own task lists (/staff/tasks?due=today), the tiles are
 * /staff/tasks/summary. Nothing is worked out on the phone. Pull to refresh.
 */
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { notifyApi, soupApi, tasksApi, workApi } from '../../src/api';
import { useAccess, useMe } from '../../src/auth/session';
import { openTeamChat } from '../../src/lib/chatLink';
import { formatDay, formatWhen, greeting, istDate } from '../../src/lib/dates';
import { roleLine, WORK_QUEUE_LABELS } from '../../src/lib/roles';
import { NOTICES_KEY } from '../../src/push/keys';
import { useUnread } from '../../src/push/useUnread';
import { routeFor } from '../../src/push/routes';
import { TaskCard } from '../../src/tasks/TaskCard';
import { TASKS_ROOT, TODAY_KEY } from '../../src/tasks/keys';
import { HOME_KEY, SUMMARY_KEY } from '../../src/work/keys';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, font, gradients, radius, shadow, spacing } from '../../src/theme';
import { Card, Screen, T, type IconName } from '../../src/ui';
import { Bone, NavRow } from '../../src/ui/kit';
import { Hero, HERO_OVERLAP } from '../../src/ui/Hero';
import { Fab, Illustrated, PressScale, ProgressRing, SectionTitle } from '../../src/ui/premium';
import { Ionicons } from '@expo/vector-icons';

function SeeAll({ label = 'View all', onPress }: { label?: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <T kind="label" style={{ color: colors.green, fontSize: 14 }}>{label}</T>
      <Ionicons name="arrow-forward" size={15} color={colors.green} />
    </Pressable>
  );
}

const go = (href: Href) => () => router.push(href);
const SHOW = 4;

const QUEUE_ICON = { procurement: 'cube-outline', deliveries: 'car-outline', decisions: 'call-outline', refunds: 'wallet-outline' } as const;
const QUEUE_HINT = {
  procurement: 'Stock checks, suppliers and shipping',
  deliveries: 'Parcels in transit, overdue first',
  decisions: 'Out-of-stock items waiting for the customer',
  refunds: 'Cancelled orders whose refund is due',
} as const;

/** One of the four big shortcut tiles. `solid` is the dark green main action. */
function Quick({ icon, label, count, onPress, tone = 'green', solid }: { icon: IconName; label: string; count?: number | null; onPress: () => void; tone?: 'green' | 'bad'; solid?: boolean }) {
  const fg = solid ? colors.white : tone === 'bad' ? colors.bad : colors.green;
  const inner = (
    <>
      <Ionicons name={icon} size={27} color={fg} />
      <Text style={{ fontFamily: font.medium, fontSize: 12.5, color: solid ? colors.white : colors.ink2, textAlign: 'center' }} numberOfLines={1} maxFontSizeMultiplier={1.15}>{label}</Text>
      {count ? (
        <View style={{ position: 'absolute', top: 6, right: 6, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: colors.bad, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontFamily: font.bold, fontSize: 10, color: colors.white }} maxFontSizeMultiplier={1}>{count > 99 ? '99+' : count}</Text>
        </View>
      ) : null}
    </>
  );
  const box = { height: 86, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 4 } as const;
  return (
    <View style={{ flex: 1 }}>
      <PressScale onPress={onPress} accessibilityLabel={count ? `${label}, ${count}` : label} style={[{ borderRadius: radius.lg, backgroundColor: colors.card }, solid ? shadow.raised : shadow.card]}>
        {solid ? (
          <LinearGradient colors={gradients.primary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={box}>{inner}</LinearGradient>
        ) : (
          <View style={box}>{inner}</View>
        )}
      </PressScale>
    </View>
  );
}

/** A tinted number box under "done today" (Late / Doing / This week). */
function Stat({ value, label, tone, bg }: { value: number | undefined; label: string; tone: string; bg: string }) {
  return (
    <View style={{ flex: 1, backgroundColor: bg, borderRadius: radius.md, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 2 }} accessible accessibilityLabel={`${label}: ${value ?? ''}`}>
      {value === undefined ? <Bone width={24} height={22} /> : <Text style={{ fontFamily: font.extrabold, fontSize: 21, lineHeight: 26, color: tone }} maxFontSizeMultiplier={1.15}>{value}</Text>}
      <Text style={{ fontFamily: font.medium, fontSize: 11.5, color: colors.ink2 }} numberOfLines={1} maxFontSizeMultiplier={1.15}>{label}</Text>
    </View>
  );
}

function NeedsRow({ icon, text, onPress, tone = 'warn' }: { icon: IconName; text: string; onPress: () => void; tone?: 'warn' | 'info' }) {
  return (
    <PressScale onPress={onPress} accessibilityLabel={text} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: tone === 'warn' ? colors.warnSoft : colors.infoSoft, borderRadius: radius.md, padding: 12 }}>
      <Ionicons name={icon} size={18} color={tone === 'warn' ? colors.warn : colors.info} />
      <T kind="bodyBold" style={{ flex: 1, color: tone === 'warn' ? colors.warn : colors.info }}>{text}</T>
      <Ionicons name="chevron-forward" size={16} color={tone === 'warn' ? colors.warn : colors.info} />
    </PressScale>
  );
}

export default function Home() {
  const me = useMe();
  const access = useAccess();
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const unread = useUnread();

  const summary = useQuery({ queryKey: SUMMARY_KEY, queryFn: () => workApi.taskSummary() });
  const dueToday = useQuery({ queryKey: [...TODAY_KEY, 'today'], queryFn: () => tasksApi.myTasks(null, { due: 'today' }), enabled: access.tasks });
  const overdue = useQuery({ queryKey: [...TODAY_KEY, 'overdue'], queryFn: () => tasksApi.myTasks(null, { due: 'overdue' }), enabled: access.tasks });
  const doneToday = useQuery({ queryKey: [...TODAY_KEY, 'done'], queryFn: () => tasksApi.myTasks(null, { state: 'done', due: 'today' }), enabled: access.tasks });
  const latest = useQuery({ queryKey: [...NOTICES_KEY, 'home'], queryFn: () => notifyApi.list({ unread: true }) });
  const soup = useQuery({ queryKey: [...HOME_KEY, 'soup'], queryFn: () => soupApi.mine(), enabled: access.hotSoup, retry: 0 });
  const payments = useQuery({ queryKey: [...HOME_KEY, 'payments'], queryFn: () => workApi.payments(null), enabled: access.approvals });
  const transfers = useQuery({ queryKey: [...HOME_KEY, 'transfers'], queryFn: () => workApi.bankTransfers(null), enabled: access.approvals });

  const s = summary.data;
  const today = istDate();
  const first = me.name.split(/\s+/)[0] || me.name;
  // Open tasks due today that are not already late (late ones sit in their own list).
  const todayOpen = (dueToday.data?.tasks ?? []).filter((t) => !t.overdue);
  const late = overdue.data?.tasks ?? [];
  const done = doneToday.data?.tasks.length ?? 0;
  const total = done + todayOpen.length + late.filter((t) => t.dueOn === today).length;
  const ringReady = dueToday.data && doneToday.data && overdue.data;
  const pct = total ? done / total : 1;
  const accept = [...late, ...todayOpen].filter((t) => t.needsAccept);
  const soupOpen = soup.data ? soup.data.counts.burning + soup.data.counts.hot : 0;
  const payCount = payments.data ? (payments.data.summary?.count ?? payments.data.requests.length) : 0;
  const transferCount = transfers.data ? (transfers.data.summary?.count ?? transfers.data.transfers.length) : 0;

  const rows: { icon: Parameters<typeof NavRow>[0]['icon']; label: string; hint: string; href: Href; show: boolean }[] = [
    { icon: 'sparkles-outline', label: 'Sprocket', hint: 'Your work assistant: today’s briefing and quick look-ups', href: '/sprocket', show: access.sprocket },
    { icon: 'shield-checkmark-outline', label: 'Waiting for approval', hint: 'Supplier payments, expenses, bank transfers, supplier credit and changes', href: '/approvals', show: access.approvals },
    { icon: 'arrow-undo-circle-outline', label: 'Refunds', hint: 'Cancelled orders and returned items — money going back to customers', href: '/refunds', show: access.refunds },
    { icon: 'document-text-outline', label: 'Quotations', hint: me.staff?.isHead ? 'Your team’s quotes and discount requests' : 'Your quotes, on hold and accepted', href: '/quotations', show: access.quotations },
    { icon: 'add-circle-outline', label: 'New quotation', hint: 'For a customer who called or messaged', href: '/quotations/new', show: access.newQuotation },
    { icon: 'cash-outline', label: 'Payment first', hint: 'A customer ready to pay now — order first, then how to pay', href: '/quotations/pay-first', show: access.newQuotation },
    ...access.workQueues.map((wq) => ({
      icon: QUEUE_ICON[wq], label: WORK_QUEUE_LABELS[wq], hint: QUEUE_HINT[wq],
      href: { pathname: '/work-queue', params: { queue: wq } } as Href, show: true,
    })),
    { icon: 'receipt-outline', label: 'Orders', hint: 'Status, parcels and tracking', href: '/orders', show: access.orderLists.length > 0 },
    { icon: 'return-down-back-outline', label: 'Returns', hint: 'Check, pick up, inspect and chase the supplier', href: '/returns', show: access.returnQueues.length > 0 },
    { icon: 'document-attach-outline', label: 'GST invoices', hint: 'Dispatched orders waiting for their GST invoice', href: '/gst-invoices', show: access.gstInvoices },
    { icon: 'cash-outline', label: 'Extra charges', hint: 'Extra amounts on paid orders', href: '/extra-charges', show: access.extraCharges },
    { icon: 'wallet-outline', label: 'Extra payments received', hint: 'Money customers paid outside the website', href: '/extra-received', show: access.extraReceived },
    { icon: 'hourglass-outline', label: 'B2B / B2C · Pay later', hint: 'Shipped before payment — what is owed', href: '/pay-later', show: access.payLater },
    { icon: 'people-outline', label: 'Customers · B2B / B2C', hint: 'Website customers: business or personal, GST details', href: '/customers', show: access.customers },
    { icon: 'time-outline', label: 'Past sales', hint: 'Offline sales entered from bills', href: '/past-sales', show: access.pastSales },
    { icon: 'star-outline', label: 'Service ratings', hint: 'How customers rated each salesperson, by month', href: '/sales-ratings', show: access.salesRatings },
    { icon: 'business-outline', label: 'Suppliers', hint: access.supplierEdit ? 'Add, edit and how we pay them' : 'Contacts and how we pay them', href: '/suppliers', show: access.suppliers },
    { icon: 'chatbox-ellipses-outline', label: 'Supplier enquiries', hint: 'Ask suppliers for prices, see replies, close', href: '/enquiries', show: access.enquiries },
    { icon: 'people-circle-outline', label: 'Supplier partners', hint: 'Partner sign-ups, their products, stock and price changes', href: '/partners', show: access.partners },
    { icon: 'megaphone-outline', label: 'Marketing', hint: 'Products, coupons, banners, festival look, leads, orders', href: '/marketing', show: access.marketing },
    { icon: 'pricetag-outline', label: 'Delivery fees', hint: 'The courier rates customers are charged at checkout', href: '/delivery-fees', show: access.deliveryFees },
    { icon: 'bug-outline', label: 'Website errors', hint: 'Problems customers hit on the website', href: '/site-errors', show: access.siteErrors },
    { icon: 'call-outline', label: 'Leads', hint: 'Follow-ups and next dates', href: '/leads', show: access.websiteLeads || access.metaLeads },
    { icon: 'stats-chart-outline', label: 'Team summary', hint: 'Open, late and done this week, by person', href: '/team', show: access.teamSummary },
    { icon: 'alarm-outline', label: 'My delays', hint: 'What you own that is late, due today or coming up', href: '/delays', show: access.delays },
    { icon: 'wallet-outline', label: 'Payments', hint: access.paymentsDesk ? 'Every team’s requests, hold or release, supplier credit' : 'Pay a supplier, raise an expense, follow what you raised', href: '/payments', show: access.payments },
    { icon: 'business-outline', label: 'Bank transfers', hint: 'Customers who paid by bank transfer, and what Accounts decided', href: '/bank-transfers', show: access.bankTransfers },
    { icon: 'trophy-outline', label: 'My Roav Points', hint: 'This month’s points, slab and payout', href: '/roav-points', show: access.roavPoints },
    { icon: 'trophy-outline', label: 'Roav Points', hint: 'Everyone’s points, each entry and the month totals — view only', href: '/roav-points-all', show: access.roavPointsAll },
    { icon: 'star-outline', label: 'Google reviews', hint: me.staff?.team === 'sales' ? 'Review screenshots you sent and their points' : 'Check review screenshots from GTM', href: '/google-reviews', show: access.googleReviews },
    { icon: 'bulb-outline', label: 'Problems log', hint: 'Report a problem, record what you tried', href: '/problems', show: true },
    { icon: 'calculator-outline', label: 'Price calculator', hint: 'Landed cost, selling price, GST and profit (estimate)', href: '/price-calculator', show: access.priceTools },
    { icon: 'cube-outline', label: 'Shipping calculator', hint: 'Estimated delivery charge to a pincode', href: '/shipping-calculator', show: access.priceTools },
    { icon: 'school-outline', label: 'Lessons', hint: 'How the work is done here: notes, videos, PDFs', href: '/lessons', show: access.learning },
    { icon: 'ribbon-outline', label: 'Training', hint: 'Lessons in order, a test, then sign-off', href: '/training', show: access.learning },
    { icon: 'people-outline', label: 'My team', hint: me.staff?.isHead ? 'Members and invites; add or remove people' : 'Who is on your team', href: '/members', show: access.myTeam },
    { icon: 'person-remove-outline', label: 'Past members', hint: 'People who left, their work and handover note', href: '/past-members', show: access.myTeam },
    { icon: 'swap-horizontal-outline', label: 'Handover', hint: 'Someone leaving: last day, note and open work', href: '/handover', show: access.handover },
  ];
  const shown = rows.filter((r) => r.show);

  return (
    <View style={{ flex: 1 }}>
      <Screen
        refreshing={refreshing}
        contentStyle={{ paddingBottom: 110 }}
        onRefresh={async () => {
          setRefreshing(true);
          try {
            await Promise.all([
              qc.invalidateQueries({ queryKey: SUMMARY_KEY }), qc.invalidateQueries({ queryKey: HOME_KEY }),
              qc.invalidateQueries({ queryKey: TASKS_ROOT }), qc.invalidateQueries({ queryKey: NOTICES_KEY }),
            ]);
          } finally {
            setRefreshing(false);
          }
        }}
      >
        <Hero line={`${formatDay(today)}  •  ${roleLine(me)}`} greeting={greeting()} name={first} />

        {access.tasks ? (
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: 16, marginTop: -HERO_OVERLAP - spacing.md, borderRadius: radius.xl }}>
            {ringReady ? (
              <ProgressRing value={pct} label={total ? `${Math.round(pct * 100)}%` : '✓'} caption="Today" />
            ) : (
              <View style={{ width: 112, height: 112, borderRadius: 56, borderWidth: 11, borderColor: colors.greenSoft }} />
            )}
            <View style={{ flex: 1, gap: 10 }}>
              <View>
                <T kind="h2">{!ringReady ? 'Loading your day…' : total ? `${done} of ${total} done today` : 'Nothing due today'}</T>
                <T kind="small">{!ringReady ? ' ' : late.length ? `${late.length} late — start there` : todayOpen.length ? 'Keep going' : 'You are all caught up 🎉'}</T>
              </View>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <Stat value={s?.late} label="Late" tone={colors.bad} bg={colors.badSoft} />
                <Stat value={s?.inProgress} label="Doing" tone={colors.info} bg={colors.infoSoft} />
                <Stat value={s?.doneWeek} label="This week" tone={colors.green} bg={colors.greenSoft} />
              </View>
            </View>
          </Card>
        ) : <View style={{ marginTop: -HERO_OVERLAP }} />}

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Quick icon="add" label="New task" solid onPress={go('/tasks/new')} />
          <Quick icon="notifications-outline" label="Alerts" count={unread} onPress={go('/inbox')} />
          {access.hotSoup ? <Quick icon="flame-outline" label="Hot soup" tone={soupOpen ? 'bad' : 'green'} count={soupOpen || null} onPress={go('/hot-soup')} /> : <Quick icon="alarm-outline" label="Delays" onPress={go('/delays')} />}
          <Quick icon="chatbubble-ellipses-outline" label="Chat" onPress={() => void openTeamChat()} />
        </View>

        {accept.length || s?.approvals || payCount || transferCount ? (
          <View style={{ gap: spacing.sm }}>
            <SectionTitle title="Needs you" />
            {accept.length ? <NeedsRow icon="hand-right-outline" text={`${accept.length} new task${accept.length > 1 ? 's' : ''} to accept`} onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: accept[0].id } })} tone="info" /> : null}
            {s?.approvals ? <NeedsRow icon="calendar-outline" text={`${s.approvals} due date${s.approvals > 1 ? 's' : ''} to decide`} onPress={go('/tasks')} /> : null}
            {payCount ? <NeedsRow icon="wallet-outline" text={`${payCount}${payments.data?.nextCursor && !payments.data.summary ? '+' : ''} payments to approve`} onPress={go('/approvals')} /> : null}
            {transferCount ? <NeedsRow icon="business-outline" text={`${transferCount} bank transfers to check`} onPress={go({ pathname: '/approvals', params: { tab: 'transfers' } })} /> : null}
          </View>
        ) : null}

        {late.length ? (
          <View style={{ gap: spacing.sm }}>
            <SectionTitle title="Late" count={late.length} tone="bad" right={late.length > SHOW ? <SeeAll onPress={go('/tasks')} /> : null} />
            {late.slice(0, SHOW).map((t) => <TaskCard key={t.id} t={t} />)}
          </View>
        ) : null}

        {access.tasks ? (
          <View style={{ gap: spacing.sm }}>
            <SectionTitle title="Due today" count={dueToday.data ? todayOpen.length : undefined} tone={todayOpen.length ? 'warn' : 'ok'} right={<SeeAll onPress={go('/tasks')} />} />
            {!dueToday.data ? (
              <Card style={{ gap: 10 }}><Bone width="70%" height={14} /><Bone width="40%" /></Card>
            ) : todayOpen.length ? (
              todayOpen.slice(0, SHOW + 2).map((t) => <TaskCard key={t.id} t={t} />)
            ) : (
              <Card style={{ padding: 0, borderRadius: radius.xl, overflow: 'hidden' }}>
                <Illustrated icon="sunny-outline" tone="done" title={done ? 'Today’s list is done' : 'A clear day'} hint={done ? `You finished ${done} today. Nice work. 🙌` : 'Nothing is due today. Plan ahead from Tasks.'} />
              </Card>
            )}
            {todayOpen.length > SHOW + 2 ? <SeeAll label={`+${todayOpen.length - SHOW - 2} more in Tasks`} onPress={go('/tasks')} /> : null}
          </View>
        ) : null}

        {latest.data?.items.length ? (
          <View style={{ gap: spacing.sm }}>
            <SectionTitle title="New for you" count={unread} right={<SeeAll label="All" onPress={go('/inbox')} />} />
            <Card style={{ paddingVertical: 4 }}>
              {latest.data.items.slice(0, 3).map((n, i, a) => (
                <PressScale
                  key={n.id}
                  onPress={() => {
                    notifyApi.setRead(n.id, true).then(() => qc.invalidateQueries({ queryKey: NOTICES_KEY }), () => undefined);
                    router.push(routeFor(n.path, access) as never);
                  }}
                  accessibilityLabel={`${n.title}. ${n.body}`}
                  style={{ flexDirection: 'row', gap: 10, paddingVertical: 10, borderBottomWidth: i === a.length - 1 ? 0 : 1, borderBottomColor: colors.line }}
                >
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.green, marginTop: 7 }} />
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold" numberOfLines={1}>{n.title}</T>
                    <T kind="small" numberOfLines={1}>{n.body}</T>
                  </View>
                  <T kind="caption">{formatWhen(n.at).replace('Today, ', '')}</T>
                </PressScale>
              ))}
            </Card>
          </View>
        ) : null}

        <SectionTitle title="Everything else" />
        <Card style={{ paddingVertical: 2 }}>
          {shown.map((r, i) => (
            <NavRow key={r.label} icon={r.icon} label={r.label} hint={r.hint} onPress={go(r.href)} last={i === shown.length - 1} />
          ))}
        </Card>
        <T kind="caption" style={{ textAlign: 'center' }}>
          Product editing, reports and HR (leave, attendance, salary — RV Team app) stay elsewhere.
        </T>
      </Screen>
      {access.tasks ? <Fab onPress={go('/tasks/new')} /> : null}
    </View>
  );
}
