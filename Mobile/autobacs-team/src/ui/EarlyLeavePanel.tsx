/**
 * "Leave early": ask to go home up to a set time before closing (the server's limits,
 * which HR can change). One answer from the team head or HR. Approved = no early mark
 * if you clock out at that time or later. Shown as sent only after the server accepted it.
 */
import { useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, type EarlyLeaveRequest } from '../api';
import { formatDay, istDate, istTime } from '../lib/dates';
import { newClientId } from '../lib/device';
import { earlyTimes, earlyWhen, usedText, validateEarlyLeave, type EarlyLeaveErrors } from '../lib/earlyLeave';
import { leaveChip } from '../lib/labels';
import { colors, font, radius, spacing } from '../theme';
import { Button, Card, Chip, Field, LinkRow, Row, SkeletonList, T } from '.';
import { DateField } from './DateField';
import { Pressable, Text } from './selectable';

/** Under ['leave']: a push about an answer refreshes these with the other leave lists. */
export const EARLY_KEY = ['leave', 'early'] as const;
export const earlyOptionsKey = (date: string) => [...EARLY_KEY, 'options', date] as const;

/** The button on the Leave tab, the form, and my requests. Hidden while the server has no such feature. */
export function EarlyLeavePanel({ startOpen = false, onClosed }: { startOpen?: boolean; onClosed?: () => void }) {
  const [open, setOpen] = useState(startOpen);
  const mine = useQuery({ queryKey: [...EARLY_KEY, 'mine'], queryFn: () => api.myEarlyLeave(), retry: false });
  if ((mine.error as { notAvailable?: boolean } | null)?.notAvailable) return null;
  return (
    <>
      {open ? (
        <EarlyLeaveForm onClose={() => { setOpen(false); onClosed?.(); }} />
      ) : (
        <Card style={{ gap: 6 }}>
          <T kind="label">Need to go early?</T>
          <T kind="small">Ask first. Once it is approved you can leave at that time with no early mark.</T>
          <Button label="Leave early" icon="exit-outline" variant="ghost" onPress={() => setOpen(true)} />
        </Card>
      )}
      {mine.data?.items.length ? <EarlyLeaveList items={mine.data.items} /> : null}
      {mine.error ? <T kind="small" style={{ color: colors.bad }}>Could not load your leave early requests. {errorMessage(mine.error)}</T> : null}
    </>
  );
}

function EarlyLeaveForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const today = istDate();
  const [date, setDate] = useState(today);
  const [leaveAt, setLeaveAt] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<EarlyLeaveErrors>({});
  const [sent, setSent] = useState<EarlyLeaveRequest | null>(null);
  // One id per filled-in form: a double tap or a retry of the SAME form is one request.
  const requestId = useRef<{ form: string; id: string } | null>(null);
  const options = useQuery({ queryKey: earlyOptionsKey(date), queryFn: () => api.earlyLeaveOptions(date), enabled: !sent });

  const apply = useMutation({
    mutationFn: (input: Parameters<typeof api.applyEarlyLeave>[0]) => api.applyEarlyLeave(input),
    meta: { haptic: true },
    onSuccess: (r) => {
      setSent(r.request);
      requestId.current = null;
      void qc.invalidateQueries({ queryKey: EARLY_KEY });
    },
  });

  if (sent) {
    return (
      <Card style={{ gap: 6 }}>
        <T kind="bodyBold">Sent: {earlyWhen(sent, formatDay)}</T>
        <T kind="small">{sent.status === 'pending_head' ? 'Your team head' : 'HR'} will answer. You will get a notification.</T>
        <Button label="Done" variant="ghost" onPress={onClose} />
      </Card>
    );
  }

  const o = options.data;
  const times = o?.ok ? earlyTimes(o, date === today ? istTime() : null) : [];
  const picked = times.some((t) => t.value === leaveAt) ? leaveAt : null;
  const submit = () => {
    const check = validateEarlyLeave({ date, leaveAt: picked, reason }, today);
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    const form = JSON.stringify(check.input);
    if (requestId.current?.form !== form) requestId.current = { form, id: newClientId() };
    apply.mutate({ clientRequestId: requestId.current.id, ...check.input });
  };

  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Leave early</T>
      <DateField label="Day" value={date} min={today} onChange={(v) => { setDate(v); setLeaveAt(null); setErrors({}); apply.reset(); }} error={errors.date} />
      {options.isPending ? (
        <SkeletonList rows={2} />
      ) : !o ? (
        <View style={{ gap: 8 }}>
          <T style={{ color: colors.bad }}>{errorMessage(options.error)}</T>
          <Button label="Try again" variant="outline" onPress={() => void options.refetch()} />
        </View>
      ) : !o.ok ? (
        <T style={{ color: colors.bad }}>{o.why}</T>
      ) : !times.length ? (
        <T>It is too late to ask for {date === today ? 'today' : 'that day'}. Closing time is near.</T>
      ) : (
        <>
          <View style={{ gap: 6 }}>
            <T kind="small">What time do you want to leave?</T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }} accessibilityRole="radiogroup">
              {times.map((t) => {
                const on = t.value === picked;
                return (
                  <Pressable
                    key={t.value}
                    onPress={() => { setLeaveAt(t.value); setErrors((e) => ({ ...e, leaveAt: undefined })); }}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={`${t.label}, ${t.early} early`}
                    style={{
                      minHeight: 48, minWidth: 96, paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center', borderRadius: radius.md, borderWidth: 1,
                      borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : 'transparent',
                    }}
                  >
                    <Text style={{ fontFamily: font.bold, fontSize: 15, color: colors.ink }}>{t.label}</Text>
                    <T kind="caption">{t.early} early</T>
                  </Pressable>
                );
              })}
            </View>
            {errors.leaveAt ? <T style={{ color: colors.bad }}>{errors.leaveAt}</T> : null}
          </View>
          <Field label="Why" value={reason} onChangeText={(v) => { setReason(v); setErrors((e) => ({ ...e, reason: undefined })); }} error={errors.reason} maxLength={500} placeholder="e.g. Doctor's appointment" multiline />
          <T kind="small">{usedText(o)}. To go earlier than this, apply for half-day leave.</T>
        </>
      )}
      {apply.error ? <T style={{ color: colors.bad }}>{errorMessage(apply.error)}</T> : null}
      <Row style={{ gap: spacing.sm }}>
        <Button label="Close" variant="ghost" onPress={onClose} disabled={apply.isPending} style={{ flex: 1 }} />
        {times.length ? <Button label="Send" variant="primary" loading={apply.isPending} onPress={submit} style={{ flex: 1 }} /> : null}
      </Row>
    </Card>
  );
}

function EarlyLeaveList({ items }: { items: EarlyLeaveRequest[] }) {
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelEarlyLeave(id),
    meta: { haptic: true },
    onSettled: () => void qc.invalidateQueries({ queryKey: EARLY_KEY }),
    onError: (err) => Alert.alert('Could not cancel', errorMessage(err)),
  });
  return (
    <Card style={{ paddingVertical: 6 }}>
      <T kind="label" style={{ marginTop: 6 }}>Leave early requests</T>
      {items.map((r, i) => {
        const chip = leaveChip(r.status);
        const waiting = r.status === 'pending_head' || r.status === 'pending_hr';
        const cancellable = waiting || (r.status === 'approved' && r.date >= istDate());
        const why = r.status === 'rejected' ? r.decisions?.[r.decisions.length - 1]?.note : '';
        return (
          <LinkRow key={r.id} last={i === items.length - 1} label={`Leave early ${earlyWhen(r, formatDay)}, ${chip.label}. Open details`} onPress={() => router.push(`/request/early_leave/${r.id}`)}>
            <View style={{ flex: 1 }}>
              <T kind="bodyBold">{earlyWhen(r, formatDay)}</T>
              {why ? <T kind="caption">“{why}”</T> : null}
              {cancellable ? (
                <Text
                  onPress={() =>
                    Alert.alert('Cancel this request?', waiting ? undefined : 'The usual closing time then applies again.', [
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
            </View>
            <Chip label={chip.label} tone={chip.tone} />
          </LinkRow>
        );
      })}
    </Card>
  );
}
