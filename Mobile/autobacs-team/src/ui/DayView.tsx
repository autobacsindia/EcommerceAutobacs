/**
 * One day in full: what it counts as, every clock-in/out and where, breaks,
 * and the requests about it with their answers. Read only; the one action is
 * "Ask HR to fix this day" on my own days. Words live in src/lib/dayDetail.ts.
 */
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage, type DayDetail } from '../api';
import { addDays, formatClock, formatDay, formatMinutes, formatTime, isRealDate, istDate } from '../lib/dates';
import { alarmAnswer, alarmTitle, breakRows, figureRows, FIX_MAX_AGE_DAYS, noteText, punchLine } from '../lib/dayDetail';
import { dayChip, leaveChip, PUNCH_DONE } from '../lib/labels';
import { canSeeStaff } from '../lib/staff';
import { useCapabilities } from '../auth/capabilities';
import { Note } from '../calendar/ui';
import { DayEditor } from '../staff/DayEditor';
import { spacing } from '../theme';
import { Button, Card, Chip, ComingSoon, EmptyState, ErrorState, FadeIn, Li, LinkRow, Row, Screen, SkeletonList, T, type Tone } from '.';

const FIX: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting for HR', tone: 'info' },
  approved: { label: 'Fixed', tone: 'ok' },
  rejected: { label: 'Not fixed', tone: 'bad' },
  cancelled: { label: 'Cancelled', tone: 'grey' },
};

export function DayView({ date, employeeId }: { date: string; employeeId?: string }) {
  const self = !employeeId;
  const valid = isRealDate(date);
  // Under ['month'] / ['staff', id]: whatever refreshes the lists refreshes the open day too.
  const q = useQuery({
    queryKey: self ? ['month', 'day', date] : ['staff', employeeId, 'day', date],
    queryFn: () => api.attendanceDay(date, employeeId),
    enabled: valid,
  });
  if (!valid) {
    return (
      <Screen edges={['bottom']}>
        <Card>
          <EmptyState icon="calendar-outline" title="Day not found" message="Open the day again from History." />
        </Card>
      </Screen>
    );
  }
  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      {q.isPending ? (
        <SkeletonList rows={5} />
      ) : q.error && !q.data ? (
        (q.error as { notAvailable?: boolean }).notAvailable ? (
          <ComingSoon what="Day details" />
        ) : (
          <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        )
      ) : (
        <Body d={q.data} self={self} employeeId={employeeId} />
      )}
    </Screen>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <T kind="h2">{title}</T>
      <Card style={{ paddingVertical: 4 }}>{children}</Card>
    </>
  );
}

function Body({ d, self, employeeId }: { d: DayDetail; self: boolean; employeeId?: string }) {
  const [fixing, setFixing] = useState(false);
  const [saved, setSaved] = useState(false);
  // HR and Admins change someone else's day; the server refuses a team head and one's own day.
  const canChange = canSeeStaff(useCapabilities()) && !!employeeId && !d.day.outsideEmployment && d.date <= istDate();
  const chip = dayChip(d.day);
  const figures = figureRows(d);
  const breaks = breakRows(d.punches);
  const clocks = d.punches.filter((p) => p.type === 'in' || p.type === 'out');
  const note = noteText(d, self);
  const today = istDate();
  const canFix = self && !d.day.outsideEmployment && d.date <= today && d.date >= addDays(today, -FIX_MAX_AGE_DAYS);

  return (
    <FadeIn>
      <View style={{ gap: spacing.md }}>
        <Card style={{ gap: spacing.sm }}>
          <Row>
            <T kind="h2">{formatDay(d.date)}</T>
            <Chip label={chip.label} tone={chip.tone} />
          </Row>
          <T kind="small">
            Shift {formatClock(d.shift.start)} to {formatClock(d.shift.end)}
            {d.shift.graceMinutes ? ` · ${d.shift.graceMinutes} minutes allowed before it counts as late` : ''}
          </T>
          {note ? <T kind="small">{note}</T> : null}
        </Card>

        {saved ? <Note tone="info">Saved. The marks and the day count are worked out again.</Note> : null}
        {canChange && fixing ? (
          <DayEditor employeeId={employeeId!} date={d.date} punches={d.punches} onClose={(ok) => { setFixing(false); setSaved(ok); }} />
        ) : canChange ? <Button label="Change the times" icon="create-outline" onPress={() => { setSaved(false); setFixing(true); }} /> : null}

        {figures.length ? (
          <Card style={{ paddingVertical: 4 }}>
            {figures.map((f, i) => (
              <Li key={f.label} last={i === figures.length - 1}>
                <T kind="small" style={{ flex: 1 }}>{f.label}</T>
                <T kind="bodyBold">{f.value}</T>
              </Li>
            ))}
          </Card>
        ) : null}

        {clocks.length ? (
          <Section title="Clock in and out">
            {clocks.map((p, i) => {
              const line = punchLine(p, self);
              return (
                <Li key={p.id} last={i === clocks.length - 1}>
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold">{PUNCH_DONE[p.type]}</T>
                    {line ? <T kind="small">{line}</T> : null}
                  </View>
                  <T kind="bodyBold">{formatTime(p.at)}</T>
                </Li>
              );
            })}
          </Section>
        ) : (
          <Card>
            <EmptyState icon="time-outline" title="No clock-in" message="Nothing was recorded on this day." />
          </Card>
        )}

        {breaks.length ? (
          <Section title="Breaks">
            {breaks.map((b, i) => (
              <Li key={b.id} last={i === breaks.length - 1}>
                <T kind="body" style={{ flex: 1 }}>
                  {formatTime(b.from)} to {b.to ? formatTime(b.to) : 'not ended'}
                </T>
                {b.minutes != null ? <T kind="bodyBold">{formatMinutes(b.minutes)}</T> : null}
              </Li>
            ))}
          </Section>
        ) : null}

        {d.leave.length || d.away.length ? (
          <Section title="Leave and work away">
            {d.leave.map((r, i) => {
              const c = leaveChip(r.status, r.needsManagement);
              return (
                <LinkRow key={r.id} last={i === d.leave.length - 1 && !d.away.length} label={`${r.name}, ${c.label}. Open request`} onPress={() => router.push(`/request/leave/${r.id}`)}>
                  <T kind="bodyBold" style={{ flex: 1 }}>{r.name}</T>
                  <Chip label={c.label} tone={c.tone} />
                </LinkRow>
              );
            })}
            {d.away.map((r, i) => {
              const c = leaveChip(r.status);
              const name = r.kind === 'work_from_home' ? 'Work from home' : 'On-duty';
              return (
                <LinkRow key={r.id} last={i === d.away.length - 1} label={`${name}, ${c.label}. Open request`} onPress={() => router.push(`/request/on_duty/${r.id}`)}>
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold">{name}</T>
                    {r.place ? <T kind="small">{r.place}</T> : null}
                  </View>
                  <Chip label={c.label} tone={c.tone} />
                </LinkRow>
              );
            })}
          </Section>
        ) : null}

        {d.leaveEarly?.length ? (
          <Section title="Leave early">
            {d.leaveEarly.map((r, i, all) => {
              const c = leaveChip(r.status);
              const at = formatClock(r.leaveAt);
              return (
                <LinkRow key={r.id} last={i === all.length - 1} label={`Leave early at ${at}, ${c.label}. Open request`} onPress={() => router.push(`/request/early_leave/${r.id}`)}>
                  <T kind="bodyBold" style={{ flex: 1 }}>Asked to leave at {at}</T>
                  <Chip label={c.label} tone={c.tone} />
                </LinkRow>
              );
            })}
          </Section>
        ) : null}

        {d.corrections.length ? (
          <Section title="Requests to fix this day">
            {d.corrections.map((c, i) => {
              const st = FIX[c.status] ?? { label: c.status, tone: 'grey' as Tone };
              return (
                <Li key={c.id} last={i === d.corrections.length - 1}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T kind="bodyBold">
                      {c.punchType === 'in' ? 'Clock in' : 'Clock out'} at {formatTime(c.at)}
                    </T>
                    {c.reason ? <T kind="small">“{c.reason}”</T> : null}
                    {c.decisionNote ? <T kind="small">HR: “{c.decisionNote}”</T> : null}
                  </View>
                  <Chip label={st.label} tone={st.tone} />
                </Li>
              );
            })}
          </Section>
        ) : null}

        {d.alarms.length ? (
          <Section title="Alarm answers">
            {d.alarms.map((a, i) => (
              <Li key={a.id} last={i === d.alarms.length - 1}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T kind="bodyBold">
                    {alarmTitle(a.kind)}, {formatTime(a.eventAt)}
                  </T>
                  <T kind="small">
                    {alarmAnswer(a.choice)}
                    {a.reason ? `: “${a.reason}”` : ''}
                  </T>
                </View>
              </Li>
            ))}
          </Section>
        ) : null}

        {canFix ? (
          <Button label="Ask HR to fix this day" icon="create-outline" onPress={() => router.push({ pathname: '/fix-day', params: { date: d.date } })} />
        ) : null}
      </View>
    </FadeIn>
  );
}
