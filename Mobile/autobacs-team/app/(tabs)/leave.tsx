/**
 * Leave: balances (server figures, half-days), apply (full or half day), past
 * requests. The phone only checks obvious mistakes (lib/leaveForm); the server
 * counts working days and checks balance and notice. The request is shown as
 * "waiting" only after the server accepted it — never optimistically.
 *
 * Team clash: before sending, the server says whether someone else in my team
 * is off on one of these days; if so the form warns that management (admin)
 * must approve. The server decides again at submit and at every approval.
 *
 * Work from home and on-duty (src/ui/OnDutyPanel) are asked for here too, same
 * approvers as leave. On-duty counts as present; at home the clock still counts.
 *
 * Medical certificate: long sick leave needs one before HR can approve. It can
 * be picked with the form (uploaded right after the request is accepted) or
 * added later to a waiting request. The server decides whether it is needed.
 *
 * Comp-off: a card lists each worked weekly off / holiday with its use-by date
 * (server figures). It is applied for like any other type; the server checks
 * that a credit covers the dates.
 */
import { useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, type CompOffSummary, type LeaveBalance, type LeaveRequest } from '../../src/api';
import { addDays, formatDay, istDate } from '../../src/lib/dates';
import { newClientId } from '../../src/lib/device';
import { halfDaysToDays } from '../../src/lib/format';
import { estimateHalfDays, validateLeave, type DayPart, type LeaveErrors } from '../../src/lib/leaveForm';
import { leaveChip } from '../../src/lib/labels';
import { clashLines, MANAGEMENT_NOTE } from '../../src/lib/teamClash';
import {
  COMP_OFF_RULE, compOffHeadline, creditLine, isCompOffType, nextExpiry,
} from '../../src/lib/compOff';
import {
  certificateAfterDays, certificateRule, certificateState, checkPickedFile, needsCertificate, type PickedFile,
} from '../../src/lib/certificate';
import { askCertificateSource, pickCertificate } from '../../src/ui/pickCertificate';
import { colors, font, spacing } from '../../src/theme';
import { Button, Card, Chip, ComingSoon, EmptyState, ErrorState, Field, LinkRow, Row, Screen, Segmented, SkeletonList, T } from '../../src/ui';
import { DateField } from '../../src/ui/DateField';
import { EARLY_KEY, EarlyLeavePanel } from '../../src/ui/EarlyLeavePanel';
import { ON_DUTY_KEY, OnDutyPanel } from '../../src/ui/OnDutyPanel';
import { router, useLocalSearchParams } from 'expo-router';
import { FeatureScreen } from '../../src/featureFlags';
import { Pressable, Text } from '../../src/ui/selectable';

const year = () => Number(istDate().slice(0, 4));

function LeaveContent() {
  const qc = useQueryClient();
  const balances = useQuery({ queryKey: ['leave', 'balances', year()], queryFn: () => api.leaveBalances(year()) });
  // Newest first, 25 a page; "Show older" fetches the rest.
  const mine = useInfiniteQuery({
    queryKey: ['leave', 'mine'],
    queryFn: ({ pageParam }) => api.myLeave(pageParam ?? undefined),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? null,
  });
  const requests = mine.data?.pages.flatMap((p) => p.items) ?? [];
  // An older server has no comp-off route: the card just stays hidden.
  const compOff = useQuery({ queryKey: COMP_OFF_KEY, queryFn: () => api.myCompOff(), retry: false });
  const notAvailable = (balances.error as { notAvailable?: boolean } | null)?.notAvailable;
  // Today's "Working away from the office?" card opens this tab with the right form ready.
  const { onDuty, home, early } = useLocalSearchParams<{ onDuty?: string; home?: string; early?: string }>();
  const startWith = home === '1' ? 'work_from_home' : onDuty === '1' ? 'on_duty' : null;

  return (
    <Screen onRefresh={() => Promise.all([balances.refetch(), mine.refetch(), compOff.refetch(), qc.refetchQueries({ queryKey: ON_DUTY_KEY, type: 'active' }), qc.refetchQueries({ queryKey: EARLY_KEY, type: 'active' })])}>
      <T kind="h1">Leave & work from home</T>
      {early === '1' ? <EarlyLeavePanel startOpen onClosed={() => router.setParams({ early: undefined })} /> : null}
      {/* From Today's "Working away?" card: the on-duty form first, not under the leave form. */}
      {startWith ? <OnDutyPanel key={startWith} startWith={startWith} onClosed={() => router.setParams({ home: undefined, onDuty: undefined })} /> : null}
      {balances.isPending ? (
        <SkeletonList rows={3} />
      ) : notAvailable ? (
        <ComingSoon what="Leave" />
      ) : balances.error && !balances.data ? (
        <ErrorState message={errorMessage(balances.error)} onRetry={() => void balances.refetch()} />
      ) : (
        <>
          <Balances items={balances.data.filter((b) => b.leaveType.paid)} />
          <CompOffCard summary={compOff.data} />
          {balances.data.some((b) => b.leaveType.active) ? (
            <ApplyForm balances={balances.data} requests={requests} />
          ) : (
            // No leave type set up: the form had nothing to pick and only said "Pick a leave type."
            <Card>
              <EmptyState icon="leaf-outline" title="Leave is not set up yet" message="HR has not added any leave types. Ask HR, then pull down to refresh." />
            </Card>
          )}
        </>
      )}
      {early === '1' ? null : <EarlyLeavePanel />}
      {startWith ? null : <OnDutyPanel />}
      {mine.data ? (
        <>
          <Past items={requests} />
          {mine.hasNextPage ? <Button label="Show older" variant="ghost" loading={mine.isFetchingNextPage} onPress={() => void mine.fetchNextPage()} /> : null}
        </>
      ) : mine.error && !notAvailable ? (
        // Used to vanish silently: the person thought they had no past requests.
        <ErrorState message={`Could not load your requests. ${errorMessage(mine.error)}`} onRetry={() => void mine.refetch()} />
      ) : null}
    </Screen>
  );
}

const COMP_OFF_KEY = ['leave', 'comp-off'] as const;

/** Each worked weekly off / holiday, what is left and the use-by date. Hidden when there is none. */
function CompOffCard({ summary }: { summary: CompOffSummary | undefined }) {
  const headline = compOffHeadline(summary);
  if (!summary || !headline) return null;
  const today = istDate();
  return (
    <Card style={{ gap: 6 }}>
      <T kind="label">Comp-off</T>
      <T kind="bodyBold">{headline}</T>
      {summary.credits.slice(0, 6).map((c) => {
        const line = creditLine(c, today);
        return (
          <Row key={line.key}>
            <View style={{ flex: 1 }}>
              <T>{line.title}</T>
              <T kind="small">{line.sub}</T>
            </View>
            <Chip label={line.chip} tone={line.tone} />
          </Row>
        );
      })}
      <T kind="caption">{COMP_OFF_RULE(summary.expiryDays)}</T>
    </Card>
  );
}

function Balances({ items }: { items: LeaveBalance[] }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      {items.slice(0, 3).map((b) => (
        <Card key={b.leaveType.id} style={{ flex: 1, alignItems: 'center', padding: 10 }}>
          <Text style={{ fontFamily: font.heading, fontSize: 20, color: colors.ink, fontVariant: ['tabular-nums'] }}>
            {halfDaysToDays(b.available)}
          </Text>
          <T kind="caption">{b.leaveType.name.replace(/ leave$/i, '')}</T>
        </Card>
      ))}
    </View>
  );
}

/** Ask camera vs file, pick, check the file; `onFile` gets only a usable file. */
function chooseCertificate(onFile: (f: PickedFile) => void) {
  askCertificateSource((source) => {
    void (async () => {
      try {
        const f = await pickCertificate(source);
        if (!f) return;
        const problem = checkPickedFile(f);
        if (problem) {
          Alert.alert('Can’t use this file', problem);
          return;
        }
        onFile(f);
      } catch (err) {
        Alert.alert('Could not add the file', errorMessage(err));
      }
    })();
  });
}

/** Upload a certificate to one waiting request; the list refreshes from the server. */
function useAttachCertificate(onDone?: (r: LeaveRequest) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, file }: { id: string; file: PickedFile }) => api.attachLeaveCertificate(id, file),
    meta: { haptic: true },
    onSuccess: (r) => {
      onDone?.(r);
      void qc.invalidateQueries({ queryKey: ['leave'] });
    },
  });
}

function ApplyForm({ balances, requests }: { balances: LeaveBalance[]; requests: LeaveRequest[] }) {
  const qc = useQueryClient();
  const types = balances.map((b) => b.leaveType).filter((t) => t.active);
  const tomorrow = addDays(istDate(), 1);
  const [typeId, setTypeId] = useState<string | null>(types[0]?.id ?? null);
  // Until a date is picked the form follows tomorrow: this tab stays open for days.
  const [dates, setDates] = useState<{ from: string; to: string } | null>(null);
  const { from, to } = dates ?? { from: tomorrow, to: tomorrow };
  const [part, setPart] = useState<DayPart>('full');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<LeaveErrors>({});
  const [sentAs, setSent] = useState<LeaveRequest | null>(null);
  // The refreshed list knows the answer; the copy from sending would say "waiting" for ever.
  const sent = sentAs && (requests.find((r) => r.id === sentAs.id) ?? sentAs);
  const [cert, setCert] = useState<PickedFile | null>(null);
  const attach = useAttachCertificate((r) => setSent(r));
  // One id per filled-in form: a double tap or a retry of the SAME form is one
  // request. Changed dates/type/reason get a new id — reusing it made the server
  // replay the first request and silently drop the edit.
  const requestId = useRef<{ form: string; id: string } | null>(null);

  const leaveType = types.find((t) => t.id === typeId) ?? null;
  // The server checks the balance of the year the leave is in: January leave
  // asked in December must show next year's figure, not this year's.
  const formYear = Number(from.slice(0, 4)) || year();
  const yearBalances = useQuery({
    queryKey: ['leave', 'balances', formYear],
    queryFn: () => api.leaveBalances(formYear),
    enabled: formYear !== year(),
  });
  const shownBalances = formYear === year() ? balances : yearBalances.data;
  const balance = shownBalances?.find((b) => b.leaveType.id === typeId);
  const estimate = estimateHalfDays({ from, to, part });
  // The dates as the server will read them (reason does not matter for the clash).
  const draft = validateLeave({ leaveType, from, to, part, reason: 'preview' });
  const previewInput = draft.ok
    ? { leaveType: draft.input.leaveType, from: draft.input.from, to: draft.input.to, firstHalfOnly: draft.input.firstHalfOnly, secondHalfOnly: draft.input.secondHalfOnly }
    : null;
  const clash = useQuery({
    queryKey: ['leave', 'team-clash', previewInput],
    queryFn: () => api.leaveTeamClash(previewInput!),
    enabled: !!previewInput,
    staleTime: 30_000,
  });
  const clashText = clashLines(clash.data);
  const certDays = certificateAfterDays(leaveType);
  const certNeeded = needsCertificate(leaveType, estimate);

  const apply = useMutation({
    mutationFn: (input: Parameters<typeof api.applyLeave>[0]) => api.applyLeave(input),
    meta: { haptic: true },
    onSuccess: (r) => {
      setSent(r.request);
      requestId.current = null;
      setReason('');
      // The leave is in; now send the certificate picked with the form (if any).
      // A failed upload never undoes the request: it can be added again later.
      if (cert) attach.mutate({ id: r.request.id, file: cert });
      setCert(null);
      void qc.invalidateQueries({ queryKey: ['leave'] });
    },
  });

  const submit = () => {
    const check = validateLeave({ leaveType, from, to, part, reason });
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    const form = JSON.stringify(check.input);
    if (requestId.current?.form !== form) requestId.current = { form, id: newClientId() };
    apply.mutate({ clientRequestId: requestId.current.id, ...check.input });
  };

  if (sent) {
    const chip = leaveChip(sent.status, sent.needsManagement);
    return (
      <Card style={{ gap: 6 }}>
        <Row>
          <T kind="bodyBold">
            {sent.leaveTypeName ?? 'Leave'} · {formatDay(sent.from)}
            {sent.to !== sent.from ? ` – ${formatDay(sent.to)}` : ''}
          </T>
          <Chip label={chip.label} tone={chip.tone} />
        </Row>
        <T kind="small">
          Sent. Counts as {halfDaysToDays(sent.halfDays)} {sent.halfDays === 2 ? 'day' : 'days'}. You will see the answer here.
        </T>
        {whyRejected(sent) ? <T kind="small">“{whyRejected(sent)}”</T> : null}
        {sent.needsManagement ? (
          <T kind="small" style={{ color: colors.warn }}>
            Someone from your team is off on these days, so management will decide.
          </T>
        ) : null}
        {attach.isPending ? (
          <T kind="small">Sending your medical certificate…</T>
        ) : certificateState(sent) === 'added' ? (
          <T kind="small" style={{ color: colors.green }}>Medical certificate added.</T>
        ) : certificateState(sent) === 'needed' ? (
          <View style={{ gap: 6 }}>
            <T kind="small" style={{ color: colors.warn }}>
              {attach.error ? `The certificate did not upload: ${errorMessage(attach.error)} ` : ''}
              HR can approve this only after you add a medical certificate.
            </T>
            <Button
              label="Add medical certificate"
              variant="ghost"
              onPress={() => chooseCertificate((file) => attach.mutate({ id: sent.id, file }))}
            />
          </View>
        ) : null}
        <Button label="Apply for more leave" variant="ghost" onPress={() => { setSent(null); setDates(null); setPart('full'); attach.reset(); }} />
      </Card>
    );
  }

  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Apply for leave</T>
      <TypePicker
        types={types}
        value={typeId}
        onChange={(v) => {
          setTypeId(v);
          if (!types.find((t) => t.id === v)?.allowHalfDay) setPart('full');
        }}
      />
      {errors.leaveType ? <T style={{ color: colors.bad }}>{errors.leaveType}</T> : null}
      <Row style={{ gap: spacing.md, alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <DateField label="From" value={from} onChange={(v) => setDates({ from: v, to: to < v ? v : to })} error={errors.from} />
        </View>
        <View style={{ flex: 1 }}>
          <DateField label="To" value={to} min={from} onChange={(v) => setDates({ from, to: v })} error={errors.to} />
        </View>
      </Row>
      <Segmented
        value={part}
        onChange={setPart}
        options={[
          { value: 'full', label: 'Full day' },
          { value: 'first_half', label: 'First half', disabled: from !== to || !leaveType?.allowHalfDay },
          { value: 'second_half', label: 'Second half', disabled: from !== to || !leaveType?.allowHalfDay },
        ]}
      />
      {errors.part ? <T style={{ color: colors.bad }}>{errors.part}</T> : null}
      {isCompOffType(leaveType) ? <CompOffHint /> : null}
      <Field label="Reason" value={reason} onChangeText={setReason} error={errors.reason} maxLength={500} placeholder="e.g. Family function" />
      {estimate !== null && balance ? (
        <T kind="small">
          Up to {halfDaysToDays(estimate)} {estimate === 2 ? 'day' : 'days'}. You have {halfDaysToDays(balance.available)} left. Holidays and weekly offs are not counted.
        </T>
      ) : null}
      {clashText.length ? (
        <View
          accessibilityRole="alert"
          style={{ gap: 4, padding: spacing.md, borderRadius: 10, backgroundColor: colors.warnSoft, borderWidth: 1, borderColor: colors.warn }}
        >
          <T kind="bodyBold">Needs management approval</T>
          {clashText.map((line) => (
            <T key={line} kind="small">
              {line}
            </T>
          ))}
          <T kind="small">{MANAGEMENT_NOTE}</T>
        </View>
      ) : null}
      {certNeeded || cert ? (
        <View style={{ gap: 6, padding: spacing.md, borderRadius: 10, borderWidth: 1, borderColor: colors.line }}>
          <T kind="bodyBold">Medical certificate</T>
          {certNeeded ? <T kind="small">{certificateRule(certDays)}</T> : null}
          {cert ? (
            <Row>
              <T kind="small" style={{ flex: 1 }} numberOfLines={1}>
                {cert.name}
              </T>
              <Text onPress={() => setCert(null)} accessibilityRole="button" style={{ fontFamily: font.bold, fontSize: 13, color: colors.bad }}>
                Remove
              </Text>
            </Row>
          ) : (
            <Button label="Add certificate (photo or PDF)" variant="ghost" onPress={() => chooseCertificate(setCert)} />
          )}
        </View>
      ) : null}
      {apply.error ? <T style={{ color: colors.bad }}>{errorMessage(apply.error)}</T> : null}
      <Button
        label={clash.data?.needsManagement ? 'Send for management approval' : 'Send to HR'}
        variant="primary"
        loading={apply.isPending}
        onPress={submit}
      />
    </Card>
  );
}

/** Under the form when Comp-off is picked: the rule and the soonest use-by date. */
function CompOffHint() {
  const q = useQuery({ queryKey: COMP_OFF_KEY, queryFn: () => api.myCompOff(), retry: false });
  if (!q.data?.enabled) return null;
  const soonest = nextExpiry(q.data);
  return (
    <T kind="small">
      {COMP_OFF_RULE(q.data.expiryDays)}
      {soonest ? ` Your next one must be used by ${formatDay(soonest)}.` : ' You have none to use right now.'}
    </T>
  );
}

/**
 * Every active leave type, wrapping onto more rows. A 4-slot Segmented used to
 * hide the 5th type (by name) as soon as HR added one, e.g. "Sick" behind "Comp off".
 */
function TypePicker({ types, value, onChange }: { types: LeaveBalance['leaveType'][]; value: string | null; onChange: (id: string) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel="Leave type">
      {types.map((t) => {
        const on = t.id === value;
        return (
          <Pressable
            key={t.id}
            onPress={() => onChange(t.id)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={{
              paddingVertical: 8,
              paddingHorizontal: 14,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: on ? colors.green : colors.line,
              backgroundColor: on ? colors.greenSoft : colors.card,
            }}
          >
            <Text style={{ fontFamily: on ? font.bold : font.medium, fontSize: 14, color: on ? colors.green : colors.ink }}>
              {t.name.replace(/ leave$/i, '')}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The reason given with a rejection (the approver was told this person sees it). */
const whyRejected = (r: LeaveRequest) => (r.status === 'rejected' ? r.decisions?.[r.decisions.length - 1]?.note || '' : '');

function Past({ items }: { items: LeaveRequest[] }) {
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelLeave(id),
    meta: { haptic: true },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['leave'] }),
    onError: (err) => Alert.alert('Could not cancel', errorMessage(err)),
  });
  const attach = useAttachCertificate();
  if (!items.length) return null;
  return (
    <Card style={{ paddingVertical: 6 }}>
      <T kind="label" style={{ marginTop: 6 }}>
        Past requests
      </T>
      {items.map((r, i) => {
        const chip = leaveChip(r.status, r.needsManagement);
        const rejectedWhy = whyRejected(r);
        const cancellable = r.status === 'pending_head' || r.status === 'pending_hr';
        return (
          <LinkRow key={r.id} last={i === items.length - 1} label={`${r.leaveTypeName ?? 'Leave'} ${formatDay(r.from)}, ${chip.label}. Open details`} onPress={() => router.push(`/request/leave/${r.id}`)}>
            <View style={{ flex: 1 }}>
              <T kind="bodyBold">
                {(r.leaveTypeName ?? 'Leave').replace(/ leave$/i, '')} · {formatDay(r.from)}
                {r.to !== r.from ? ` – ${formatDay(r.to)}` : ''}
              </T>
              {rejectedWhy ? <T kind="caption">“{rejectedWhy}”</T> : null}
              {cancellable ? (
                <Text
                  onPress={() =>
                    Alert.alert('Cancel this request?', undefined, [
                      { text: 'Keep it', style: 'cancel' },
                      { text: 'Cancel request', style: 'destructive', onPress: () => cancel.mutate(r.id) },
                    ])
                  }
                  style={{ fontFamily: font.bold, fontSize: 13, color: colors.bad, marginTop: 2 }}
                  accessibilityRole="button"
                >
                  Cancel request
                </Text>
              ) : null}
              {certificateState(r) === 'needed' ? (
                <Text
                  onPress={() =>
                    chooseCertificate((file) =>
                      attach.mutate({ id: r.id, file }, { onError: (err) => Alert.alert('Certificate not sent', errorMessage(err)) }),
                    )
                  }
                  style={{ fontFamily: font.bold, fontSize: 13, color: colors.warn, marginTop: 2 }}
                  accessibilityRole="button"
                >
                  {attach.isPending && attach.variables?.id === r.id ? 'Sending certificate…' : 'Add medical certificate (needed)'}
                </Text>
              ) : certificateState(r) === 'added' ? (
                <T kind="caption">Medical certificate added</T>
              ) : null}
            </View>
            <Chip label={chip.label} tone={chip.tone} />
          </LinkRow>
        );
      })}
    </Card>
  );
}

/** Feature switch "Leave" (Developer head, staff panel → Feature switches). */
export default function Leave() {
  return <FeatureScreen feature="leave" name="Leave"><LeaveContent /></FeatureScreen>;
}
