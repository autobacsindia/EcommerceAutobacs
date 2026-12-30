/** Meta leads: who did what, what is late, and every reason given (RV web MetaLeadActivity). Heads and the admin; the server refuses everyone else. */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { errorMessage, leadsApi } from '../api';
import { formatWhen } from '../lib/dates';
import { ACTIVITY_DAYS, activityCells, lateBy } from '../lib/metaLead';
import { colors, spacing } from '../theme';
import { Card, Chip, ErrorState, Li, Segmented, T } from '../ui';
import { ListSkeleton, Section } from '../ui/kit';
import { Pressable } from '../ui/selectable';

type Days = (typeof ACTIVITY_DAYS)[number]['value'];
const open = (id: string) => router.push({ pathname: '/meta-leads/[id]', params: { id } });

export function MetaActivity() {
  const [days, setDays] = useState<Days>('7');
  // Under ['leads', 'meta'], so a follow-up written anywhere refreshes it too.
  const q = useQuery({ queryKey: ['leads', 'meta', 'activity', days], queryFn: () => leadsApi.metaActivity(Number(days) as 1 | 7 | 30), refetchInterval: 60_000 });
  const d = q.data;
  return (
    <>
      <Segmented value={days} onChange={setDays} options={[...ACTIVITY_DAYS]} />
      {q.isPending ? <ListSkeleton /> : null}
      {q.error && !d ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : null}
      {d ? (
        <>
          {!d.people.length ? <Card><T kind="small">No activity in this period.</T></Card> : null}
          {d.people.map((p) => (
            <Card key={p.userId ?? p.name} style={{ gap: spacing.sm }}>
              <T kind="bodyBold">{p.name}</T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.sm }}>
                {activityCells(p).map((c) => (
                  <View key={c.label} style={{ width: '33.3%' }}>
                    <T kind="bodyBold" style={c.bad ? { color: colors.bad } : undefined}>{c.value}</T>
                    <T kind="caption">{c.label}</T>
                  </View>
                ))}
              </View>
            </Card>
          ))}
          <Section title={`Overdue right now (${d.overdue.length})`}>
            {!d.overdue.length ? <T kind="small">Nothing is late.</T> : d.overdue.map((o, i) => (
              <Pressable key={o.id} onPress={() => open(o.id)} accessibilityRole="button" accessibilityLabel={`Meta lead ${o.name || 'No name'}`}>
                <Li last={i === d.overdue.length - 1}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T kind="bodyBold">{o.name || 'No name'}</T>
                    <T kind="small">{[o.product || o.tab, o.followingUp].filter(Boolean).join(' · ')}</T>
                    <T kind="small" style={{ color: colors.bad }}>Late by {lateBy(o.overdueMinutes)}</T>
                    {o.lateReason ? <T kind="small">Reason: {o.lateReason}</T> : null}
                    {o.explanationOpen ? <Chip label="Question open" tone="warn" /> : null}
                  </View>
                </Li>
              </Pressable>
            ))}
          </Section>
          <Section title="Reasons and explanations">
            {!d.reasons.length ? <T kind="small">None in this period.</T> : d.reasons.map((r, i) => (
              <Pressable key={`${r.leadId}-${i}`} onPress={() => open(r.leadId)} accessibilityRole="button" accessibilityLabel={`${r.label}, ${r.who}`}>
                <Li last={i === d.reasons.length - 1}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T kind="bodyBold">{r.label}</T>
                    <T kind="caption">{[r.who, r.product || r.tab, formatWhen(r.at)].filter(Boolean).join(' · ')}</T>
                    <T>{r.text}</T>
                  </View>
                </Li>
              </Pressable>
            ))}
          </Section>
        </>
      ) : null}
    </>
  );
}
