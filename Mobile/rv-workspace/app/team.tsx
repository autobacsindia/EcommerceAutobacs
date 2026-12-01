/**
 * Team summary (team heads, admin): the server's numbers for the team's tasks —
 * open, late, due today, next 7 days, done this week; by status; by person; and
 * the late ones (GET /staff/tasks/overview). A head sees their own team; the
 * admin picks one. Nothing is counted on the phone.
 */
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, workApi } from '../src/api';
import { useMe } from '../src/auth/session';
import { formatDay } from '../src/lib/dates';
import { TEAM_KEY } from '../src/work/keys';
import { colors, radius, spacing } from '../src/theme';
import { Card, ErrorState, Li, Screen, T } from '../src/ui';
import { DetailSkeleton, Empty, Section, StatTile } from '../src/ui/kit';

/** The teams the admin can pick (labels as on RV web). */
const TEAMS: { value: string; label: string }[] = [
  { value: 'sales', label: 'GTM' },
  { value: 'accounts', label: 'Accounts' },
  { value: 'procurement', label: 'Procurement' },
  { value: 'operations', label: 'Operations' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'hr', label: 'HR' },
  { value: 'developer', label: 'Developer' },
];

function TeamPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
      {TEAMS.map((t) => {
        const on = t.value === value;
        return (
          <Pressable
            key={t.value}
            onPress={() => onChange(t.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={{
              paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1,
              borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card,
            }}
          >
            <T kind="label" style={{ color: on ? colors.green : colors.ink2 }}>{t.label}</T>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export default function TeamSummary() {
  const me = useMe();
  const qc = useQueryClient();
  const admin = me.role === 'admin';
  const [team, setTeam] = useState<string>(admin ? 'sales' : me.staff?.team ?? '');
  const [refreshing, setRefreshing] = useState(false);
  const query = useQuery({
    queryKey: [...TEAM_KEY, team],
    queryFn: () => workApi.teamOverview(admin ? team : undefined),
  });
  const label = TEAMS.find((t) => t.value === team)?.label ?? me.staff?.teamLabel ?? '';

  return (
    <Screen
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        try { await qc.invalidateQueries({ queryKey: TEAM_KEY }); } finally { setRefreshing(false); }
      }}
    >
      <Stack.Screen options={{ title: 'Team summary' }} />
      {admin ? <TeamPicker value={team} onChange={setTeam} /> : <T kind="h1">{label}</T>}

      {query.isPending ? <DetailSkeleton /> : query.error ? (
        <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />
      ) : (() => {
        const o = query.data;
        const c = o.counts;
        return (
          <>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <StatTile label="Open tasks" value={c.open} icon="list-outline" />
              <StatTile label="Late" value={c.late} tone={c.late ? 'bad' : 'ink'} icon="alert-circle-outline" />
              <StatTile label="Due today" value={c.today} tone={c.today ? 'warn' : 'ink'} icon="today-outline" />
            </View>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <StatTile label="Next 7 days" value={c.nextWeek} icon="calendar-outline" />
              <StatTile label="No one on it" value={c.unassigned} tone={c.unassigned ? 'warn' : 'ink'} icon="person-remove-outline" />
              <StatTile label="Done this week" value={c.doneWeek} tone="ok" icon="checkmark-done-outline" />
            </View>
            {o.capped ? <T kind="caption">Very many tasks — the numbers stop at the server’s limit.</T> : null}

            {o.byStatus.length ? (
              <Section title="By status">
                {o.byStatus.map((s, i) => (
                  <Li key={s.status} last={i === o.byStatus.length - 1}>
                    <T>{s.label}</T>
                    <T kind="bodyBold">{s.count}</T>
                  </Li>
                ))}
              </Section>
            ) : null}

            <Section title="By person">
              {o.people.length ? o.people.map((p, i) => (
                <Li key={p.id} last={i === o.people.length - 1 && !o.morePeople}>
                  <T kind="bodyBold" style={{ flex: 1 }} numberOfLines={1}>{p.name || '—'}</T>
                  <T kind="small">{p.open} open</T>
                  <T kind="bodyBold" style={{ color: p.late ? colors.bad : colors.muted, minWidth: 58, textAlign: 'right' }}>{p.late} late</T>
                </Li>
              )) : <T kind="small">No open tasks.</T>}
              {o.morePeople ? <T kind="caption">+{o.morePeople} more on RV web</T> : null}
            </Section>

            {o.late.length ? (
              <Section title="Late tasks">
                {o.late.map((t, i) => (
                  <Pressable key={t.id} onPress={() => router.push({ pathname: '/tasks/[id]', params: { id: t.id } })} accessibilityRole="button">
                    <Li last={i === o.late.length - 1}>
                      <View style={{ flex: 1, gap: 2 }}>
                        <T kind="bodyBold" numberOfLines={2}>{t.title}</T>
                        <T kind="caption">{t.code}{t.dueOn ? ` · due ${formatDay(t.dueOn.slice(0, 10))}` : ''}</T>
                      </View>
                    </Li>
                  </Pressable>
                ))}
              </Section>
            ) : <Empty title="Nothing late" hint="Every task in the team is on time." />}
            <Card><T kind="caption">Same numbers as the Tasks overview on RV web.</T></Card>
          </>
        );
      })()}
    </Screen>
  );
}
