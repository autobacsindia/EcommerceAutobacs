/**
 * Sales team report (RV web /team/sales-report and /admin/sales-report) — the GTM
 * head and the admin:
 *   - each person's follow-ups (against the daily target), WhatsApp messages and
 *     call taps for a day or a range (GET /staff/sales-activity/team);
 *   - reply time and closing rate over 7/30/90 days (GET /staff/gtm-metrics);
 *   - the admin also sets the two daily targets (PUT /staff/sales-activity/target).
 * Every figure is the server's; the team row only adds up the counts shown.
 * The server answers 403 to anyone else (maySeeTeamActivity / maySeeGtmMetrics).
 */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, gtmApi } from '../src/api';
import { useMe } from '../src/auth/session';
import { formatWhen } from '../src/lib/dates';
import { loaded } from '../src/lib/queryState';
import {
  COUNT_RULE, MAX_REPORT_DAYS, RANGE_PRESETS, TARGET_LABEL, minutesText, parseTarget, rangeOf, rangeProblem, sortPeople, teamTotals, weekdayOf,
  type PersonActivity, type RangePreset, type TargetField, type TeamActivity,
} from '../src/lib/salesActivity';
import { GTM_METRICS_KEY, SALES_ACTIVITY_KEY } from '../src/work/keys';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, ErrorState, Field, Li, Screen, Segmented, T } from '../src/ui';
import { DateField } from '../src/ui/DateField';
import { ListSkeleton } from '../src/ui/kit';
import { ChipRow, FilterChip } from '../src/ui/premium';
import { usePullRefresh } from '../src/ui/usePullRefresh';

function PersonCard({ p, target, oneDay, last }: { p: PersonActivity; target: number; oneDay: boolean; last: boolean }) {
  const [open, setOpen] = useState(false);
  const hit = oneDay && p.totals.followUps >= target;
  return (
    <Li last={last}>
      <View style={{ flex: 1, gap: 4 }}>
        <Pressable disabled={oneDay} onPress={() => setOpen((x) => !x)} accessibilityRole="button" accessibilityState={{ expanded: open }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {!oneDay ? <Ionicons name={open ? 'chevron-down' : 'chevron-forward'} size={16} color={colors.muted} /> : null}
          <T kind="bodyBold" style={{ flex: 1 }}>{p.name || 'Former member'}</T>
          {p.head ? <Chip label="Head" /> : null}
        </Pressable>
        <T kind="small">
          <T kind="bodyBold" style={hit ? { color: colors.green } : undefined}>{p.totals.followUps}{oneDay ? ` / ${target}` : ''}</T> follow-ups · {p.totals.messages} WhatsApp · {p.totals.calls} call taps
        </T>
        {!oneDay ? <T kind="caption">Average {p.averagePerWorkday} a workday · at target {p.daysAtTarget} of {p.workdays} days</T> : null}
        {open ? (
          <View style={{ gap: 2, marginTop: 4 }}>
            {[...p.days].reverse().map((d) => (
              <View key={d.day} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <T kind="caption">{weekdayOf(d.day)} {d.day.slice(5)}</T>
                <T kind="caption" style={d.followUps >= target ? { color: colors.green } : undefined}>{d.followUps} · {d.messages} msg · {d.calls} calls</T>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </Li>
  );
}

function ActivityList({ data }: { data: TeamActivity }) {
  const oneDay = data.from === data.to;
  const people = sortPeople(data.people);
  if (!people.length) return <Card><T kind="small">No one is in the GTM team yet.</T></Card>;
  const team = teamTotals(people);
  return (
    <>
      <T kind="caption">{oneDay ? `${weekdayOf(data.from)} ${data.from}` : `${data.from} to ${data.to}`} · daily target {data.target}</T>
      <Card style={{ paddingVertical: 4 }}>
        {/* Never the last line: the Team total sits under them. */}
        {people.map((p) => <PersonCard key={p.id} p={p} target={data.target} oneDay={oneDay} last={false} />)}
        <Li last>
          <T kind="bodyBold" style={{ flex: 1 }}>Team</T>
          <T kind="small">{team.followUps} follow-ups · {team.messages} WhatsApp · {team.calls} calls</T>
        </Li>
      </Card>
    </>
  );
}

const METRIC_DAYS = [7, 30, 90] as const;
type MetricDays = (typeof METRIC_DAYS)[number];

function ReplyAndClosing() {
  const [days, setDays] = useState<MetricDays>(30);
  const q = useQuery({ queryKey: [...GTM_METRICS_KEY, days], queryFn: () => gtmApi.metrics(days), placeholderData: keepPreviousData });
  const v = loaded(q);
  return (
    <View style={{ gap: spacing.sm }}>
      <T kind="h2">Reply time and closing rate</T>
      <Segmented value={String(days) as '7' | '30' | '90'} onChange={(x) => setDays(Number(x) as MetricDays)} options={METRIC_DAYS.map((d) => ({ value: String(d) as '7' | '30' | '90', label: `${d} days` }))} />
      {v.kind === 'loading' ? <ListSkeleton rows={3} /> : null}
      {v.kind === 'failed' ? <ErrorState message={errorMessage(v.error)} onRetry={() => void q.refetch()} /> : null}
      {v.kind === 'ready' ? (
        <>
          <Card style={{ paddingVertical: 4 }}>
            {[...v.data.people].sort((a, b) => a.name.localeCompare(b.name)).map((p, i, a) => (
              <Li key={p.userId} last={i === a.length - 1}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T kind="bodyBold">{p.name}</T>
                  <T kind="small">Reply time {minutesText(p.replyTime.avgOfficeMinutes)}{p.replyTime.replies > 0 ? ` (${p.replyTime.replies} replies)` : ''}</T>
                  <T kind="caption">{p.closing.responded} customers responded to · {p.closing.closed} paid orders</T>
                </View>
                <T kind="bodyBold">{p.closing.ratePercent === null ? '—' : `${p.closing.ratePercent}%`}</T>
              </Li>
            ))}
            {!v.data.people.length ? <T kind="small" style={{ padding: spacing.sm }}>Nobody to show.</T> : null}
          </Card>
          <T kind="caption"><T kind="caption" style={{ color: colors.ink }}>Reply time:</T> {v.data.definitions.replyTime}</T>
          <T kind="caption"><T kind="caption" style={{ color: colors.ink }}>Closing rate:</T> {v.data.definitions.closing}</T>
          {q.error ? <T kind="caption" style={{ color: colors.warn }}>Could not refresh. Showing what was loaded.</T> : null}
        </>
      ) : null}
    </View>
  );
}

/** Admin only: a daily target (1–500) for everyone in GTM. */
function TargetEditor({ field }: { field: TargetField }) {
  const qc = useQueryClient();
  const current = useQuery({ queryKey: [...SALES_ACTIVITY_KEY, 'target'], queryFn: () => gtmApi.target() });
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const save = useMutation({
    meta: { haptic: true },
    mutationFn: (value: number) => gtmApi.setTarget(field, value),
    onSuccess: (t) => {
      qc.setQueryData([...SALES_ACTIVITY_KEY, 'target'], t);
      void qc.invalidateQueries({ queryKey: SALES_ACTIVITY_KEY });
      setDraft('');
      setMessage(`Saved. It is now ${t[field]}.`);
    },
    onError: (e) => setMessage(errorMessage(e)),
  });
  const value = draft === '' ? String(current.data?.[field] ?? '') : draft;
  const n = parseTarget(value);
  const changed = !!current.data && n !== null && n !== current.data[field];
  return (
    <Card style={{ gap: spacing.sm }}>
      <Field
        label={TARGET_LABEL[field]}
        value={value}
        onChangeText={(t) => { setDraft(t.replace(/\D/g, '')); setMessage(''); }}
        keyboardType="number-pad"
        editable={!current.isPending}
        error={value !== '' && n === null ? 'A whole number from 1 to 500.' : undefined}
      />
      <Button label="Save" variant="primary" disabled={!changed} loading={save.isPending} onPress={() => { if (n !== null) save.mutate(n); }} />
      {message ? <T kind="small">{message}</T> : null}
      {current.data?.updatedByName ? (
        <T kind="caption">Last changed by {current.data.updatedByName}{current.data.updatedAt ? `, ${formatWhen(current.data.updatedAt)}` : ''}.</T>
      ) : null}
    </Card>
  );
}

export default function SalesReport() {
  const qc = useQueryClient();
  const isAdmin = useMe().role === 'admin';
  const [preset, setPreset] = useState<RangePreset>('today');
  const [custom, setCustom] = useState(() => rangeOf('week'));
  const [why, setWhy] = useState(false);
  const range = preset === 'custom' ? custom : rangeOf(preset);
  const problem = preset === 'custom' ? rangeProblem(custom.from, custom.to) : '';
  const activity = useQuery({
    queryKey: [...SALES_ACTIVITY_KEY, 'team', range.from, range.to],
    queryFn: () => gtmApi.teamActivity(range.from, range.to),
    enabled: !problem,
    placeholderData: keepPreviousData,
    refetchInterval: preset === 'today' ? 60_000 : false,
  });
  const pull = usePullRefresh(
    () => qc.invalidateQueries({ queryKey: SALES_ACTIVITY_KEY }),
    () => qc.invalidateQueries({ queryKey: GTM_METRICS_KEY }),
  );
  const v = loaded(activity);

  return (
    <Screen {...pull}>
      <T kind="small">What each person in GTM did: follow-ups against the daily target, WhatsApp messages and calls.</T>
      {isAdmin ? <TargetEditor field="dailyFollowUps" /> : null}
      {isAdmin ? <TargetEditor field="dailyNewLeads" /> : null}

      <ChipRow>
        {RANGE_PRESETS.map((p) => <FilterChip key={p.key} label={p.label} on={preset === p.key} onPress={() => setPreset(p.key)} />)}
      </ChipRow>
      {preset === 'custom' ? (
        <Card style={{ gap: spacing.sm }}>
          <DateField label="From" value={custom.from} onChange={(from) => setCustom((c) => ({ ...c, from }))} />
          <DateField label="To" value={custom.to} onChange={(to) => setCustom((c) => ({ ...c, to }))} />
          <T kind="caption">Up to {MAX_REPORT_DAYS} days.</T>
        </Card>
      ) : null}
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {!problem && v.kind === 'loading' ? <ListSkeleton rows={4} /> : null}
      {!problem && v.kind === 'failed' ? <ErrorState message={errorMessage(v.error)} onRetry={() => void activity.refetch()} /> : null}
      {!problem && v.kind === 'ready' ? <ActivityList data={v.data} /> : null}
      {!problem && v.kind === 'ready' && activity.error ? <T kind="caption" style={{ color: colors.warn }}>Could not refresh. Showing what was loaded.</T> : null}
      <Pressable onPress={() => setWhy((x) => !x)} accessibilityRole="button" accessibilityState={{ expanded: why }} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Ionicons name="information-circle-outline" size={16} color={colors.muted} />
        <T kind="caption">What counts as a follow-up?</T>
      </Pressable>
      {why ? <T kind="small">{COUNT_RULE} Call taps count presses of the Call button in the panel; calls made straight from a phone are not seen.</T> : null}

      <ReplyAndClosing />
    </Screen>
  );
}
