/**
 * GTM: today's follow-up target (GET /staff/sales-activity/me) — the ring, how many
 * are left, new leads taken, overdue follow-ups, the streak, badges and the last 7
 * days. The same card as RV web's DailyTargetCard. Every number is the server's.
 * Refreshes every minute and whenever a call tap / follow-up invalidates SALES_ACTIVITY_KEY.
 * Badges are for fun: they are not Roav Points.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { gtmApi } from '../api';
import { loaded } from '../lib/queryState';
import { COUNT_RULE, leftText, progressOf, streakText, weekdayOf } from '../lib/salesActivity';
import { SALES_ACTIVITY_KEY } from '../work/keys';
import { colors, spacing } from '../theme';
import { Card, Chip, T } from '../ui';
import { Bone } from '../ui/kit';
import { ProgressRing } from '../ui/premium';
import { Pressable } from '../ui/selectable';

export function DailyTargetCard() {
  const q = useQuery({ queryKey: [...SALES_ACTIVITY_KEY, 'me'], queryFn: () => gtmApi.myDay(), refetchInterval: 60_000, staleTime: 15_000 });
  const [why, setWhy] = useState(false);
  const v = loaded(q);
  if (v.kind === 'loading') {
    return <Card style={{ gap: spacing.sm }}><Bone width={120} height={24} /><Bone width="70%" /><Bone width="50%" /></Card>;
  }
  if (v.kind === 'failed') {
    return <Card><T kind="small" style={{ color: colors.bad }}>Could not load today’s target. It will try again in a minute.</T></Card>;
  }
  const d = v.data;
  const maxWeek = Math.max(d.target, ...d.week.map((w) => w.followUps), 1);
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <ProgressRing value={progressOf(d.followUps, d.target)} size={96} label={String(d.followUps)} caption={`of ${d.target}`} />
        <View style={{ flex: 1, gap: 4 }}>
          <T kind="label">Today’s follow-ups</T>
          <T kind="bodyBold" style={{ color: d.left <= 0 ? colors.green : colors.ink }}>{leftText(d)}</T>
          <T kind="small">{streakText(d.streak, d.streakCapped)}</T>
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        <Chip icon="person-add-outline" tone={d.takenLeft <= 0 ? 'ok' : 'grey'} label={`New leads taken ${d.taken} / ${d.takenTarget}`} />
        {d.overdue !== null ? (
          <Chip icon="alarm-outline" tone={d.overdue > 0 ? 'bad' : 'ok'} label={d.overdue > 0 ? `${d.overdue} follow-up${d.overdue === 1 ? '' : 's'} overdue` : 'Nothing overdue'} />
        ) : null}
        <Chip icon="logo-whatsapp" label={`${d.messages} WhatsApp messages`} />
        <Chip icon="call-outline" label={`${d.calls} call taps`} />
      </View>
      <View accessible accessibilityLabel="Last 7 days" style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 76 }}>
        {d.week.map((w) => (
          <View key={w.day} style={{ flex: 1, alignItems: 'center', gap: 2 }}>
            <T kind="caption">{w.followUps}</T>
            <View
              style={{
                width: '100%', borderTopLeftRadius: 4, borderTopRightRadius: 4,
                height: Math.max(3, Math.round((w.followUps / maxWeek) * 40)),
                backgroundColor: w.followUps >= d.target ? colors.greenBright : colors.badSoft,
              }}
            />
            <T kind="caption">{weekdayOf(w.day)}</T>
          </View>
        ))}
      </View>
      {d.badges.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {d.badges.map((b) => <Chip key={b.key} icon="ribbon-outline" tone="warn" label={b.label} />)}
        </View>
      ) : null}
      {q.error ? <T kind="caption" style={{ color: colors.warn }}>Could not refresh. Showing what was loaded.</T> : null}
      <Pressable onPress={() => setWhy((x) => !x)} accessibilityRole="button" accessibilityState={{ expanded: why }} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Ionicons name="information-circle-outline" size={16} color={colors.muted} />
        <T kind="caption">What counts?</T>
      </Pressable>
      {why ? <T kind="small">{COUNT_RULE} Badges are for fun. They are not Roav Points.</T> : null}
    </Card>
  );
}
