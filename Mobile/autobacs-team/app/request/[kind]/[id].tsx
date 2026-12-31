/**
 * One leave, on-duty, work-from-home or leave-early request: what was asked, where it is
 * now, and each answer with its reason. Read only; cancelling stays on the
 * Leave tab and deciding on Approvals. The server shows it only to the person,
 * their team head and HR (anyone else gets 404).
 */
import { View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage, type LeaveRequest } from '../../../src/api';
import { useCapabilities } from '../../../src/auth/capabilities';
import { useEmployee } from '../../../src/auth/session';
import { formatDay, formatTime, istDate } from '../../../src/lib/dates';
import { certificateState } from '../../../src/lib/certificate';
import { decisionTitle } from '../../../src/lib/dayDetail';
import { halfDaysToDays } from '../../../src/lib/format';
import { leaveChip } from '../../../src/lib/labels';
import { earlyWhen } from '../../../src/lib/earlyLeave';
import { AWAY_LABEL, awayKind, onDutyWhen } from '../../../src/lib/onDutyForm';
import { spacing } from '../../../src/theme';
import { CertificateLink } from '../../../src/ui/CertificateLink';
import { Card, Chip, ErrorState, Li, Row, Screen, SkeletonList, T } from '../../../src/ui';

type View_ = {
  title: string; when: string; length: string; place: string; reason: string; chip: ReturnType<typeof leaveChip>; who: string; number: string; createdAt: string; certificate: LeaveRequest | null; unpaid: boolean;
  decisions: { step: string; decision: string; byName: string; at: string; note: string }[];
};

async function load(kind: string, id: string): Promise<View_> {
  if (kind === 'on_duty') {
    const r = await api.onDutyRequest(id);
    return {
      title: AWAY_LABEL[awayKind(r)], when: onDutyWhen(r, formatDay), length: '', place: r.place, reason: r.reason, chip: leaveChip(r.status), who: r.employeeName ?? '', number: r.number ?? '', createdAt: r.createdAt, certificate: null, unpaid: false, decisions: r.decisions ?? [],
    };
  }
  if (kind === 'early_leave') {
    const r = await api.earlyLeaveRequest(id);
    return {
      title: 'Leave early', when: earlyWhen(r, formatDay), length: '', place: '', reason: r.reason, chip: leaveChip(r.status), who: r.employeeName ?? '', number: r.number ?? '', createdAt: r.createdAt, certificate: null, unpaid: false, decisions: r.decisions ?? [],
    };
  }
  const r = await api.leaveRequest(id);
  return {
    title: r.leaveTypeName ?? 'Leave',
    when: r.from === r.to ? formatDay(r.from) : `${formatDay(r.from)} – ${formatDay(r.to)}`,
    length: `${halfDaysToDays(r.halfDays)} ${r.halfDays === 2 ? 'day' : 'days'}${r.firstHalfOnly ? ', first half' : r.secondHalfOnly ? ', second half' : ''}`,
    place: '', reason: r.reason, chip: leaveChip(r.status, r.needsManagement), who: r.employeeName ?? '', number: r.number ?? '', createdAt: r.createdAt,
    certificate: certificateState(r) === 'none' ? null : r,
    unpaid: r.paid === false,
    decisions: r.decisions ?? [],
  };
}

const stamp = (iso: string) => `${formatDay(istDate(Date.parse(iso)))}, ${formatTime(iso)}`;

export default function RequestDetail() {
  const caps = useCapabilities();
  const employee = useEmployee();
  const p = useLocalSearchParams<{ kind: string; id: string }>();
  const kind = p.kind === 'on_duty' || p.kind === 'early_leave' ? p.kind : 'leave';
  const id = String(p.id ?? '');
  // Under ['leave']: applying, cancelling or a push refreshes it with the lists.
  const q = useQuery({ queryKey: ['leave', 'request', kind, id], queryFn: () => load(kind, id), enabled: !!id });
  const v = q.data;
  const rows = v
    ? ([
        ['Who', v.who],
        ['When', v.when],
        ['Length', v.length],
        ['Place', v.place],
        ['Reason', v.reason],
        ['Asked on', stamp(v.createdAt)],
        ['Request number', v.number],
      ].filter(([, value]) => value) as [string, string][])
    : [];

  return (
    <Screen edges={['bottom']} onRefresh={() => q.refetch()}>
      <Stack.Screen options={{ title: v?.title ?? 'Request' }} />
      {q.isPending ? (
        <SkeletonList rows={4} />
      ) : q.error && !v ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : v ? (
        <>
          <Card>
            <Row>
              <T kind="h2" style={{ flex: 1 }}>{v.title}</T>
              {v.unpaid ? <Chip label="Unpaid" tone="warn" /> : null}
              <Chip label={v.chip.label} tone={v.chip.tone} />
            </Row>
          </Card>
          <Card style={{ paddingVertical: 4 }}>
            {rows.map(([label, value], i) => (
              <Li key={label} last={i === rows.length - 1}>
                <View style={{ flex: 1, gap: 2 }}>
                  <T kind="caption">{label}</T>
                  <T>{value}</T>
                </View>
              </Li>
            ))}
          </Card>
          {v.certificate ? (
            <Card style={{ gap: spacing.sm }}>
              <T kind="caption">Medical certificate</T>
              <CertificateLink request={v.certificate} canOpen={caps.isHr || v.certificate.employee === employee.id} />
            </Card>
          ) : null}
          <T kind="h2">Answers</T>
          <Card style={{ paddingVertical: 4 }}>
            {v.decisions.length ? (
              v.decisions.map((d, i) => (
                <Li key={`${d.step}-${d.at}`} last={i === v.decisions.length - 1}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T kind="bodyBold">{decisionTitle(d)}</T>
                    <T kind="small">{stamp(d.at)}</T>
                    {d.note ? <T>“{d.note}”</T> : null}
                  </View>
                </Li>
              ))
            ) : (
              <T kind="small" style={{ paddingVertical: spacing.md }}>No answer yet.</T>
            )}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}
