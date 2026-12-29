/**
 * HR: one person. Four tabs, each its own existing server route
 * (all behind requireEmployeeAccess on the server, so a non-HR login gets 404):
 *   Attendance  GET /hr/employees/:id/attendance?month   (+ /face status)
 *   Leave       GET /hr/employees/:id/leave/balances, /leave
 *   Salary      GET /hr/employees/:id/salary, /payslips, /payslips/:pid/pdf
 *   Profile     GET /hr/employees/:id, /documents
 * HR also adds a clock-in, leave, home days and a balance correction here, links the app
 * login and approves a phone (src/staff). New salaries, ID and bank numbers and exits stay
 * on the website.
 * Every figure is the server's; the app adds nothing up. PAN and bank arrive as
 * last-4 only and are shown masked.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api, errorMessage, staffAdminApi, type StaffPayslipRow } from '../../src/api';
import { useCapabilityState } from '../../src/auth/capabilities';
import { formatDay, formatMonth, formatTime, istMonth, shiftMonth } from '../../src/lib/dates';
import { formatPaise, halfDaysToDays } from '../../src/lib/format';
import { dayChip, leaveChip } from '../../src/lib/labels';
import { totalMarks } from '../../src/lib/marks';
import { openPdf } from '../../src/lib/openPdf';
import {
  canSeeStaff,
  dayDetail,
  employeeStatusLabel,
  payslipStatus,
  PERSON_TABS,
  SALARY_FIGURES_ON_PHONE,
  teamLabel,
  type PersonTab,
} from '../../src/lib/staff';
import { colors, spacing } from '../../src/theme';
import { Button, Card, Chip, EmptyState, ErrorState, FadeIn, Li, LinkRow, Row, Screen, Segmented, SkeletonList, T } from '../../src/ui';
import { Note } from '../../src/calendar/ui';
import { FaceCard, LoginCard, OnboardingCard, PhonesCard } from '../../src/staff/AccessCards';
import { canCancel } from '../../src/staff/forms';
import { ProfileCards } from '../../src/staff/ProfileCards';
import { AddPunch, ApplyForThem, AwaySection, CancelBox, CorrectBalance, useLeaveTypes } from '../../src/staff/WorkForms';
import { ShowMore } from '../../src/ui/ShowMore';
import { DocumentList } from '../../src/ui/DocumentList';
import { Pressable } from '../../src/ui/selectable';

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export default function StaffMember() {
  const params = useLocalSearchParams<{ id: string; name?: string }>();
  const id = one(params.id);
  const { caps, ready } = useCapabilityState();
  const allowed = canSeeStaff(caps);
  const [tab, setTab] = useState<PersonTab>('attendance');
  const qc = useQueryClient();
  const person = useQuery({ queryKey: ['staff', id, 'profile'], queryFn: () => api.staffMember(id), enabled: allowed && !!id });
  // A person who has left is read-only, as on the website (the server refuses it too).
  const canAdd = !!person.data && person.data.status !== 'exited';
  const title = person.data?.name || one(params.name) || 'Staff';

  if (!ready) return <Screen edges={['bottom']}><SkeletonList rows={6} /></Screen>;
  if (!allowed) {
    return (
      <Screen edges={['bottom']}>
        <Card>
          <EmptyState icon="lock-closed-outline" title="For HR only" message="Only an HR login can see someone else's records." />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']} onRefresh={() => qc.refetchQueries({ queryKey: ['staff', id] })}>
      <Stack.Screen options={{ title }} />
      {person.data ? (
        <View>
          <T kind="small">
            {[person.data.employeeCode, person.data.designation, teamLabel(person.data.team), employeeStatusLabel(person.data.status)]
              .filter(Boolean)
              .join(' · ')}
          </T>
        </View>
      ) : person.error && !person.data ? (
        <ErrorState message={errorMessage(person.error)} onRetry={() => void person.refetch()} />
      ) : null}
      <Segmented options={PERSON_TABS} value={tab} onChange={setTab} />
      {tab === 'attendance' ? <AttendanceTab id={id} canAdd={canAdd} manual={!!person.data?.manualAttendance} /> : null}
      {tab === 'leave' ? <LeaveTab id={id} canAdd={canAdd} /> : null}
      {tab === 'salary' ? <SalaryTab id={id} /> : null}
      {tab === 'profile' ? <ProfileTab id={id} /> : null}
    </Screen>
  );
}

// ── Attendance ───────────────────────────────────────────────────────────────

function AttendanceTab({ id, canAdd, manual }: { id: string; canAdd: boolean; manual: boolean }) {
  const [adding, setAdding] = useState(false);
  const thisMonth = istMonth();
  const [month, setMonth] = useState(thisMonth);
  const q = useQuery({ queryKey: ['staff', id, 'month', month], queryFn: () => api.staffMonth(id, month) });
  const face = useQuery({ queryKey: ['staff', id, 'face'], queryFn: () => api.staffFace(id), retry: 0 });
  const days = [...(q.data?.days ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  const s = q.data?.summary;

  return (
    <>
      {manual && canAdd ? <Note>This person’s attendance is recorded by HR. Add their clock-in and clock-out here each day.</Note> : null}
      {adding ? <AddPunch id={id} onClose={() => setAdding(false)} /> : canAdd ? <Button label="Add a clock-in or clock-out" icon="add" onPress={() => setAdding(true)} /> : null}
      <Row>
        <Pressable onPress={() => setMonth(shiftMonth(month, -1))} accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={12}>
          <Ionicons name="chevron-back" size={22} color={colors.ink} />
        </Pressable>
        <T kind="h2">{formatMonth(month)}</T>
        <Pressable
          onPress={() => setMonth(shiftMonth(month, 1))}
          disabled={month >= thisMonth}
          accessibilityRole="button"
          accessibilityLabel="Next month"
          hitSlop={12}
          style={{ opacity: month >= thisMonth ? 0.25 : 1 }}
        >
          <Ionicons name="chevron-forward" size={22} color={colors.ink} />
        </Pressable>
      </Row>
      {q.isPending ? (
        <SkeletonList rows={5} />
      ) : q.error && !q.data ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
      ) : (
        <FadeIn key={month}>
          {s ? (
            <Card style={{ gap: 4, marginBottom: spacing.md }}>
              <T kind="small">
                Present {s.presentDays} · Half days {s.halfDays} · Absent {s.absentDays} · Leave {s.leaveDays}
              </T>
              <T kind="small">
                Marks {totalMarks(s)} (late {s.lateCount ?? s.lateMarks}, early {s.earlyCount ?? 0})
              </T>
              {s.unresolvedDays ? <T kind="small" style={{ color: colors.warn }}>{s.unresolvedDays} day(s) need a look</T> : null}
              {face.data ? (
                <T kind="caption">Face check: {face.data.status === 'enrolled' || face.data.status === 'reenrol_allowed' ? 'set up' : 'not set up'}</T>
              ) : null}
            </Card>
          ) : null}
          {days.length ? (
            <Card style={{ paddingVertical: 4 }}>
              {days.map((d, i) => {
                const chip = dayChip(d);
                const detail = dayDetail(d, formatTime);
                return (
                  <LinkRow key={d.date} last={i === days.length - 1} label={`${formatDay(d.date)}, ${chip.label}. Open details`} onPress={() => router.push(`/staff-day/${id}/${d.date}`)}>
                    <View style={{ flex: 1 }}>
                      <T kind="bodyBold">{formatDay(d.date)}</T>
                      {detail ? <T kind="small">{detail}</T> : null}
                    </View>
                    <Chip label={chip.label} tone={chip.tone} />
                  </LinkRow>
                );
              })}
            </Card>
          ) : (
            <Card>
              <EmptyState icon="calendar-outline" title="No days yet" message="Nothing recorded for this month." />
            </Card>
          )}
        </FadeIn>
      )}
    </>
  );
}

// ── Leave ────────────────────────────────────────────────────────────────────

function LeaveTab({ id, canAdd }: { id: string; canAdd: boolean }) {
  const [form, setForm] = useState<'apply' | 'adjust' | null>(null);
  const [saved, setSaved] = useState('');
  const types = useLeaveTypes(canAdd);
  const open = (which: 'apply' | 'adjust') => { setSaved(''); setForm(which); };
  const year = Number(istMonth().slice(0, 4));
  const balances = useQuery({ queryKey: ['staff', id, 'leave', 'balances', year], queryFn: () => api.staffLeaveBalances(id, year) });
  const list = useInfiniteQuery({
    queryKey: ['staff', id, 'leave', 'list'],
    queryFn: ({ pageParam }) => api.staffLeave(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = list.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <T kind="h2">Leave left in {year}</T>
      {balances.isPending ? (
        <SkeletonList rows={2} />
      ) : balances.error && !balances.data ? (
        <ErrorState message={errorMessage(balances.error)} onRetry={() => void balances.refetch()} />
      ) : balances.data.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {balances.data.map((b, i) => (
            <Li key={b.leaveType.id} last={i === balances.data.length - 1}>
              <View style={{ flex: 1 }}>
                <T kind="bodyBold">{b.leaveType.name}</T>
                <T kind="small">
                  Given {halfDaysToDays(b.granted)} · Used {halfDaysToDays(b.used)}
                  {b.pending ? ` · Waiting ${halfDaysToDays(b.pending)}` : ''}
                </T>
              </View>
              <T kind="bodyBold">{halfDaysToDays(b.available)} left</T>
            </Li>
          ))}
        </Card>
      ) : (
        <Card>
          <EmptyState icon="calendar-outline" title="No leave set up" message="No leave types are given to this person yet." />
        </Card>
      )}

      {saved ? <Note tone="info">{saved}</Note> : null}
      {form === 'apply' ? (
        <ApplyForThem id={id} types={types.data ?? []} onClose={(sent) => { setForm(null); setSaved(sent ? 'Sent. It is waiting on the Approve tab.' : ''); }} />
      ) : form === 'adjust' ? (
        <CorrectBalance id={id} types={types.data ?? []} onClose={(done) => { setForm(null); setSaved(done ? 'Balance corrected.' : ''); }} />
      ) : canAdd && types.data?.length ? (
        <>
          <Button label="Apply leave for them" icon="leaf-outline" onPress={() => open('apply')} />
          <Button label="Correct a balance" icon="create-outline" onPress={() => open('adjust')} />
        </>
      ) : canAdd && types.isError ? <ErrorState message={errorMessage(types.error)} onRetry={() => void types.refetch()} /> : null}

      <T kind="h2">Requests</T>
      {list.isPending ? (
        <SkeletonList rows={3} />
      ) : list.error && !list.data ? (
        <ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} />
      ) : rows.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {rows.map((r, i) => {
            const chip = leaveChip(r.status, r.needsManagement);
            return (
              <View key={r.id}>
                <LinkRow last={i === rows.length - 1 || (canAdd && canCancel(r.status))} label={`Leave ${formatDay(r.from)}, ${chip.label}. Open details`} onPress={() => router.push(`/request/leave/${r.id}`)}>
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold">{r.leaveTypeName ?? r.leaveTypeCode ?? r.leaveType}</T>
                    <T kind="small">
                      {r.from === r.to ? formatDay(r.from) : `${formatDay(r.from)} – ${formatDay(r.to)}`} · {halfDaysToDays(r.halfDays)}{' '}
                      {r.halfDays === 2 ? 'day' : 'days'}
                    </T>
                    {r.reason ? <T kind="caption" numberOfLines={2}>{r.reason}</T> : null}
                  </View>
                  <Chip label={chip.label} tone={chip.tone} />
                </LinkRow>
                {canAdd && canCancel(r.status) ? <CancelBox id={id} label="Cancel this leave" ask="Say why it is cancelled (the employee sees this)." cancel={(why) => staffAdminApi.cancelLeave(r.id, why)} /> : null}
              </View>
            );
          })}
        </Card>
      ) : (
        <Card>
          <EmptyState icon="document-outline" title="No requests" message="This person has not asked for leave." />
        </Card>
      )}
      <ShowMore q={list} />
      <AwaySection id={id} readOnly={!canAdd} />
    </>
  );
}

// ── Salary ───────────────────────────────────────────────────────────────────

function SalaryTab({ id }: { id: string }) {
  const salary = useQuery({ queryKey: ['staff', id, 'salary'], queryFn: () => api.staffSalary(id) });
  const slips = useInfiniteQuery({
    queryKey: ['staff', id, 'payslips'],
    queryFn: ({ pageParam }) => api.staffPayslips(id, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const rows = slips.data?.pages.flatMap((p) => p.items) ?? [];
  const current = salary.data?.items[0];
  const [busy, setBusy] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const open = async (p: StaffPayslipRow) => {
    setBusy(p.id);
    setPdfError(null);
    try {
      const uri = await api.staffPayslipPdf(id, p.id);
      await openPdf(uri, `Payslip ${formatMonth(p.month)}`);
    } catch (err) {
      setPdfError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <T kind="h2">Salary</T>
      {salary.isPending ? (
        <SkeletonList rows={2} />
      ) : salary.error && !salary.data ? (
        <ErrorState message={errorMessage(salary.error)} onRetry={() => void salary.refetch()} />
      ) : current ? (
        <Card style={{ paddingVertical: 4 }}>
          <Li last={!SALARY_FIGURES_ON_PHONE}>
            <View style={{ flex: 1 }}>
              <T kind="bodyBold">Set from {formatMonth(current.effectiveFrom)}</T>
              <T kind="small">
                {[current.pfApplicable ? 'PF' : 'No PF', current.esiApplicable ? 'ESI' : 'No ESI'].join(' · ')}
              </T>
            </View>
            {SALARY_FIGURES_ON_PHONE ? <T kind="bodyBold">{formatPaise(current.grossMonthlyPaise)}</T> : null}
          </Li>
          {SALARY_FIGURES_ON_PHONE
            ? current.components.map((c, i, all) => (
                <Li key={c.code} last={i === all.length - 1}>
                  <T kind="small">{c.label}</T>
                  <T kind="small">
                    {c.kind === 'deduction' ? '− ' : ''}
                    {formatPaise(c.monthlyPaise)}
                  </T>
                </Li>
              ))
            : null}
        </Card>
      ) : (
        <Card>
          <EmptyState icon="cash-outline" title="No salary set" message="HR has not set a salary for this person yet (web panel)." />
        </Card>
      )}
      {!SALARY_FIGURES_ON_PHONE ? <T kind="caption">Amounts are on the web HR panel and in the payslip PDF.</T> : null}

      <T kind="h2">Payslips</T>
      {slips.isPending ? (
        <SkeletonList rows={3} />
      ) : slips.error && !slips.data ? (
        <ErrorState message={errorMessage(slips.error)} onRetry={() => void slips.refetch()} />
      ) : rows.length ? (
        <Card style={{ paddingVertical: 4 }}>
          {rows.map((p, i) => {
            const st = payslipStatus(p);
            return (
              <Pressable key={p.id} onPress={() => void open(p)} disabled={!!busy} accessibilityRole="button" accessibilityLabel={`Open payslip ${formatMonth(p.month)}`}>
                <Li last={i === rows.length - 1}>
                  <View style={{ flex: 1 }}>
                    <T kind="bodyBold">{formatMonth(p.month)}</T>
                    <T kind="small">
                      {p.kind === 'final_settlement' ? 'Final settlement' : 'Monthly'}
                      {SALARY_FIGURES_ON_PHONE ? ` · Gross ${formatPaise(p.grossPaise)} · Net ${formatPaise(p.netPaise)}` : ''}
                    </T>
                  </View>
                  <Chip label={st.label} tone={st.tone} />
                  <Ionicons name={busy === p.id ? 'hourglass-outline' : 'document-attach-outline'} size={18} color={colors.muted} />
                </Li>
              </Pressable>
            );
          })}
        </Card>
      ) : (
        <Card>
          <EmptyState icon="document-text-outline" title="No payslips" message="None made for this person yet." />
        </Card>
      )}
      {pdfError ? <T style={{ color: colors.bad }}>{pdfError}</T> : null}
      {slips.hasNextPage ? <Button label="Show more" onPress={() => void slips.fetchNextPage()} loading={slips.isFetchingNextPage} /> : null}
    </>
  );
}

// ── Profile + documents ──────────────────────────────────────────────────────

function ProfileTab({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['staff', id, 'profile'], queryFn: () => api.staffMember(id) });
  if (q.isPending) return <SkeletonList rows={5} />;
  if (q.error && !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const e = q.data;
  const readOnly = e.status === 'exited';
  return (
    <>
      <LoginCard employee={e} readOnly={readOnly} />
      <PhonesCard employee={e} readOnly={readOnly} />
      <FaceCard employee={e} readOnly={readOnly} />
      <OnboardingCard employee={e} readOnly={readOnly} />
      <ProfileCards employee={e} />
      <T kind="h2">Documents</T>
      <DocumentList employeeId={id} emptyMessage="No documents added for this person yet." />
    </>
  );
}
