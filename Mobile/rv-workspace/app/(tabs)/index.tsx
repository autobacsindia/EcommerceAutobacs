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
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, notifyApi, opsApi, soupApi, tasksApi, workApi } from '../../src/api';
import { useAccess, useMe } from '../../src/auth/session';
import { openTeamChat } from '../../src/lib/chatLink';
import { formatDay, formatWhen, greeting, istDate } from '../../src/lib/dates';
import { allLoaded } from '../../src/lib/queryState';
import { roleLine } from '../../src/lib/roles';
import { NOTICES_KEY } from '../../src/push/keys';
import { useUnread } from '../../src/push/useUnread';
import { routeFor } from '../../src/push/routes';
import { MyLevel } from '../../src/sales/MyLevel';
import { SalesMonthCard } from '../../src/sales/SalesMonthCard';
import { ProjectReminder } from '../../src/tasks/ProjectReminder';
import { TaskCard } from '../../src/tasks/TaskCard';
import { REMINDER_KEY, TASKS_ROOT, TODAY_KEY } from '../../src/tasks/keys';
import { WaitingCard } from '../../src/work/WaitingCard';
import { APPROVALS_KEY, HOME_KEY, ROAV_KEY, SALES_ACTIVITY_KEY, SUMMARY_KEY } from '../../src/work/keys';
import { LinearGradient } from 'expo-linear-gradient';
import { colors, font, gradients, radius, shadow, spacing } from '../../src/theme';
import { Card, ErrorState, Screen, T, type IconName } from '../../src/ui';
import { Bone } from '../../src/ui/kit';
import { SectionMenu } from '../../src/ui/SectionMenu';
import { Hero, HERO_OVERLAP } from '../../src/ui/Hero';
import { Fab, Illustrated, PressScale, ProgressRing, SectionTitle } from '../../src/ui/premium';
import { Ionicons } from '@expo/vector-icons';
import { searchPlaceholder } from '../../src/lib/globalSearch';
import { useSearchGroups } from '../../src/ui/useSearchGroups';
import { useFeature } from '../../src/featureFlags';
import { Pressable, Text } from '../../src/ui/selectable';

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
  // Feature switch "Tasks" (Developer head): no task rows on Home while it is off.
  const tasksOn = useFeature('tasks');
  const me = useMe();
  const access = useAccess();
  const showTasks = access.tasks && tasksOn;
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const unread = useUnread();
  const searchable = useSearchGroups();

  const summary = useQuery({ queryKey: SUMMARY_KEY, queryFn: () => workApi.taskSummary() });
  const dueToday = useQuery({ queryKey: [...TODAY_KEY, 'today'], queryFn: () => tasksApi.myTasks(null, { due: 'today' }), enabled: showTasks });
  const overdue = useQuery({ queryKey: [...TODAY_KEY, 'overdue'], queryFn: () => tasksApi.myTasks(null, { due: 'overdue' }), enabled: showTasks });
  const doneToday = useQuery({ queryKey: [...TODAY_KEY, 'done'], queryFn: () => tasksApi.myTasks(null, { state: 'done', due: 'today' }), enabled: showTasks });
  const latest = useQuery({ queryKey: [...NOTICES_KEY, 'home'], queryFn: () => notifyApi.list({ unread: true }) });
  const soup = useQuery({ queryKey: [...HOME_KEY, 'soup'], queryFn: () => soupApi.mine(), enabled: access.hotSoup, retry: 0 });
  const payments = useQuery({ queryKey: [...HOME_KEY, 'payments'], queryFn: () => workApi.payments(null), enabled: access.approvals });
  const transfers = useQuery({ queryKey: [...HOME_KEY, 'transfers'], queryFn: () => workApi.bankTransfers(null), enabled: access.approvals });

  // A team head: how many approvals wait (accounts and the admin see theirs as payments and transfers).
  const headApprovals = access.approvalsTab && !access.approvals;
  const hub = useQuery({ queryKey: [...APPROVALS_KEY, 'summary'], queryFn: () => opsApi.approvalSummary(), enabled: headApprovals });

  const s = summary.data;
  const today = istDate();
  const first = me.name.split(/\s+/)[0] || me.name;
  // Open tasks due today that are not already late (late ones sit in their own list).
  const todayOpen = (showTasks ? dueToday.data?.tasks ?? [] : []).filter((t) => !t.overdue);
  const late = showTasks ? overdue.data?.tasks ?? [] : [];
  const done = doneToday.data?.tasks.length ?? 0;
  const total = done + todayOpen.length + late.filter((t) => t.dueOn === today).length;
  // Never "Loading your day…" forever: a first load that failed (offline at launch) says so, with a retry.
  const day = allLoaded([dueToday, doneToday, overdue]);
  const ringReady = day === 'ready';
  const retryDay = () => { void dueToday.refetch(); void doneToday.refetch(); void overdue.refetch(); };
  const pct = total ? done / total : 1;
  const accept = [...late, ...todayOpen].filter((t) => t.needsAccept);
  const dueDates = tasksOn ? s?.approvals ?? 0 : 0;
  const soupOpen = soup.data ? soup.data.counts.burning + soup.data.counts.hot : 0;
  const payCount = payments.data ? (payments.data.summary?.count ?? payments.data.requests.length) : 0;
  const transferCount = transfers.data ? (transfers.data.summary?.count ?? transfers.data.transfers.length) : 0;

  // What is waiting, by section id (lib/sections.ts) — only numbers Home already loads.
  const hubCount = headApprovals ? hub.data?.total ?? 0 : 0;
  const counts = { approvals: payCount + transferCount + hubCount || undefined };
  // Queues with their own row or list above "What is waiting".
  const shown = [...(access.approvals ? ['payments_to_approve', 'bank_transfers_to_verify'] : []), ...(showTasks ? ['tasks_due'] : [])];

  return (
    <View style={{ flex: 1 }}>
      <Screen
        refreshing={refreshing}
        contentStyle={{ paddingBottom: 110 }}
        onRefresh={async () => {
          setRefreshing(true);
          try {
            await Promise.all([
              qc.invalidateQueries({ queryKey: SUMMARY_KEY }), qc.invalidateQueries({ queryKey: HOME_KEY }), qc.invalidateQueries({ queryKey: APPROVALS_KEY }),
              qc.invalidateQueries({ queryKey: SALES_ACTIVITY_KEY }), qc.invalidateQueries({ queryKey: ROAV_KEY }),
              qc.invalidateQueries({ queryKey: TASKS_ROOT }), qc.invalidateQueries({ queryKey: REMINDER_KEY }), qc.invalidateQueries({ queryKey: NOTICES_KEY }),
            ]);
          } finally {
            setRefreshing(false);
          }
        }}
      >
        <Hero line={`${formatDay(today)}  •  ${roleLine(me)}`} greeting={greeting()} name={first} />

        {showTasks ? (
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: 16, marginTop: -HERO_OVERLAP - spacing.md, borderRadius: radius.xl }}>
            {ringReady ? (
              <ProgressRing value={pct} label={total ? `${Math.round(pct * 100)}%` : '✓'} caption="Today" />
            ) : (
              <View style={{ width: 112, height: 112, borderRadius: 56, borderWidth: 11, borderColor: colors.greenSoft }} />
            )}
            <View style={{ flex: 1, gap: 10 }}>
              <View>
                <T kind="h2">{day === 'failed' ? 'Could not load your day' : !ringReady ? 'Loading your day…' : total ? `${done} of ${total} done today` : 'Nothing due today'}</T>
                {day === 'failed' ? (
                  <Pressable onPress={retryDay} accessibilityRole="button" hitSlop={8}>
                    <T kind="small" style={{ color: colors.green, fontWeight: '700' }}>Tap to try again</T>
                  </Pressable>
                ) : null}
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

        {/* GTM only: my level, no sale lately, and the last days of the month. */}
        {access.roavPoints ? <><MyLevel /><SalesMonthCard /></> : null}

        <View style={{ flexDirection: 'row', gap: 10 }}>
          {tasksOn ? <Quick icon="add" label="New task" solid onPress={go('/tasks/new')} /> : null}
          <Quick icon="notifications-outline" label="Alerts" count={unread} onPress={go('/inbox')} />
          {access.hotSoup ? <Quick icon="flame-outline" label="Hot soup" tone={soupOpen ? 'bad' : 'green'} count={soupOpen || null} onPress={go('/hot-soup')} /> : <Quick icon="alarm-outline" label="Delays" onPress={go('/delays')} />}
          <Quick icon="chatbubble-ellipses-outline" label="Chat" onPress={() => void openTeamChat()} />
        </View>

        {searchable.length ? (
          <PressScale
            onPress={go('/search')}
            accessibilityLabel={searchPlaceholder(searchable)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.card, borderRadius: radius.lg, paddingHorizontal: 14, height: 48, ...shadow.card }}
          >
            <Ionicons name="search" size={18} color={colors.muted} />
            <T kind="small" numberOfLines={1} style={{ flex: 1 }}>{searchPlaceholder(searchable)}</T>
          </PressScale>
        ) : null}

        {accept.length || dueDates || payCount || transferCount || hubCount ? (
          <View style={{ gap: spacing.sm }}>
            <SectionTitle title="Needs you" />
            {accept.length ? <NeedsRow icon="hand-right-outline" text={`${accept.length} new task${accept.length > 1 ? 's' : ''} to accept`} onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: accept[0].id } })} tone="info" /> : null}
            {hubCount ? <NeedsRow icon="shield-checkmark-outline" text={`${hubCount} approval${hubCount > 1 ? 's' : ''} waiting for you`} onPress={go('/approvals')} /> : null}
            {/* The head's count above already has the due dates in it. */}
            {dueDates && !hubCount ? <NeedsRow icon="calendar-outline" text={`${dueDates} due date${dueDates > 1 ? 's' : ''} to decide`} onPress={() => router.push({ pathname: '/tasks', params: { view: 'approvals' } })} /> : null}
            {payCount ? <NeedsRow icon="wallet-outline" text={`${payCount}${payments.data?.nextCursor && !payments.data.summary ? '+' : ''} payment${payCount === 1 ? '' : 's'} to approve`} onPress={go('/approvals')} /> : null}
            {transferCount ? <NeedsRow icon="business-outline" text={`${transferCount} bank transfer${transferCount === 1 ? '' : 's'} to check`} onPress={go({ pathname: '/approvals', params: { tab: 'transfers' } })} /> : null}
          </View>
        ) : null}

        <WaitingCard shown={shown} />

        {showTasks ? <ProjectReminder /> : null}

        {late.length ? (
          <View style={{ gap: spacing.sm }}>
            <SectionTitle title="Late" count={late.length} tone="bad" right={late.length > SHOW ? <SeeAll onPress={go('/tasks')} /> : null} />
            {late.slice(0, SHOW).map((t) => <TaskCard key={t.id} t={t} />)}
          </View>
        ) : null}

        {showTasks ? (
          <View style={{ gap: spacing.sm }}>
            <SectionTitle title="Due today" count={dueToday.data ? todayOpen.length : undefined} tone={todayOpen.length ? 'warn' : 'ok'} right={<SeeAll onPress={go('/tasks')} />} />
            {!dueToday.data && dueToday.error ? (
              <ErrorState message={errorMessage(dueToday.error)} onRetry={() => void dueToday.refetch()} />
            ) : !dueToday.data ? (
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

        <SectionMenu access={access} me={me} counts={counts} />
        <T kind="caption" style={{ textAlign: 'center' }}>
          Product editing, reports and HR (leave, attendance, salary — RV Team app) stay elsewhere.
        </T>
      </Screen>
      {showTasks ? <Fab onPress={go('/tasks/new')} /> : null}
    </View>
  );
}
