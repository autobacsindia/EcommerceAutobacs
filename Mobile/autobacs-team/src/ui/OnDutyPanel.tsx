/**
 * Work from home: approved first, then the clock works from home with the same
 * timing rules (nobody is present without clocking in).
 *
 * On-duty: "I am working away from the office" (customer site, supplier,
 * installation) for a day or part of one. Goes to the team head and HR like
 * leave; once approved the day counts as present, uses no leave and has no
 * late mark. The phone only checks obvious mistakes (lib/onDutyForm); the
 * request shows as "waiting" only after the server accepted it.
 */
import { useRef, useState } from 'react';
import { Alert, View } from 'react-native';
import { router } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage, type AwayKind, type OnDutyRequest, type OnDutySession } from '../api';
import { formatDay, istDate } from '../lib/dates';
import { newClientId } from '../lib/device';
import { leaveChip } from '../lib/labels';
import { AWAY_LABEL, awayKind, latestRequest, onDutyWhen, validateOnDuty, type OnDutyErrors } from '../lib/onDutyForm';
import { colors, font, spacing } from '../theme';
import { Button, Card, Chip, Field, LinkRow, Row, Segmented, T } from '.';
import { DateField } from './DateField';
import { Text } from './selectable';

/** My work-from-home and on-duty requests (also read by Today, refreshed by the Leave tab). */
export const ON_DUTY_KEY = ['leave', 'on-duty'] as const;

export function OnDutyPanel({ startWith = null, onClosed }: { startWith?: AwayKind | null; onClosed?: () => void }) {
  const mine = useQuery({ queryKey: ON_DUTY_KEY, queryFn: () => api.myOnDuty() });
  const [open, setOpen] = useState<AwayKind | null>(startWith);
  return (
    <>
      {open ? (
        <OnDutyForm startKind={open} items={mine.data?.items ?? []} onClose={() => { setOpen(null); onClosed?.(); }} />
      ) : (
        <Card style={{ gap: 6 }}>
          <T kind="label">Working away from the office?</T>
          <T kind="small">At home: ask for work from home. Once approved you clock in and out from home as usual.</T>
          <Button label="Work from home" icon="home-outline" variant="ghost" onPress={() => setOpen('work_from_home')} />
          <T kind="small">At a customer, a supplier or an installation: ask for on-duty. Once approved the day counts as present.</T>
          <Button label="On-duty" icon="briefcase-outline" variant="ghost" onPress={() => setOpen('on_duty')} />
        </Card>
      )}
      {mine.data?.items.length ? <OnDutyList items={mine.data.items} /> : null}
      {mine.error && !(mine.error as { notAvailable?: boolean }).notAvailable ? (
        <T kind="small" style={{ color: colors.bad }}>
          Could not load your work from home and on-duty requests. {errorMessage(mine.error)}
        </T>
      ) : null}
    </>
  );
}

function OnDutyForm({ startKind, items, onClose }: { startKind: AwayKind; items: OnDutyRequest[]; onClose: () => void }) {
  const qc = useQueryClient();
  const today = istDate();
  const [kind, setKind] = useState<AwayKind>(startKind);
  const home = kind === 'work_from_home';
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [session, setSession] = useState<OnDutySession>('full');
  const [place, setPlace] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<OnDutyErrors>({});
  const [sent, setSent] = useState<OnDutyRequest | null>(null);
  // One id per filled-in form: a double tap or a retry of the SAME form is one request.
  const requestId = useRef<{ form: string; id: string } | null>(null);

  const apply = useMutation({
    mutationFn: (input: Parameters<typeof api.applyOnDuty>[0]) => api.applyOnDuty(input),
    meta: { haptic: true },
    onSuccess: (r) => {
      setSent(r.request);
      requestId.current = null;
      setReason('');
      setPlace('');
      void qc.invalidateQueries({ queryKey: ON_DUTY_KEY });
    },
  });

  const submit = () => {
    const check = validateOnDuty({ kind, from, to, session, place, reason }, today);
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
    // The answer may be in by now: show the list's copy, not the one from when it was sent.
    const now = latestRequest(sent, items);
    const chip = leaveChip(now.status);
    return (
      <Card style={{ gap: 6 }}>
        <Row>
          <T kind="bodyBold" style={{ flex: 1 }}>
            {AWAY_LABEL[awayKind(sent)]} · {onDutyWhen(sent, formatDay)}
          </T>
          <Chip label={chip.label} tone={chip.tone} />
        </Row>
        <T kind="small">
          Sent. Covers {sent.dayCount} working {sent.dayCount === 1 ? 'day' : 'days'}. {awayKind(sent) === 'work_from_home'
            ? 'Once approved, clock in and out from home on the Today tab.'
            : 'Once approved it counts as present.'}{' '}
          You will see the answer here.
        </T>
        <Row style={{ gap: spacing.sm }}>
          <Button label="Ask for another" variant="ghost" onPress={() => setSent(null)} style={{ flex: 1 }} />
          <Button label="Done" variant="ghost" onPress={onClose} style={{ flex: 1 }} />
        </Row>
      </Card>
    );
  }

  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Working away from the office</T>
      <Segmented
        value={kind}
        onChange={(k) => { setKind(k); setErrors({}); }}
        options={[
          { value: 'work_from_home', label: 'Work from home' },
          { value: 'on_duty', label: 'On-duty' },
        ]}
      />
      <Row style={{ gap: spacing.md, alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}>
          <DateField label="From" value={from} min={home ? today : undefined} onChange={(v) => { setFrom(v); if (to < v) setTo(v); }} error={errors.from} />
        </View>
        <View style={{ flex: 1 }}>
          <DateField label="To" value={to} min={from} onChange={setTo} error={errors.to} />
        </View>
      </Row>
      <Segmented
        value={session}
        onChange={setSession}
        options={[
          { value: 'full', label: 'Full day' },
          { value: 'first_half', label: 'First half', disabled: from !== to },
          { value: 'second_half', label: 'Second half', disabled: from !== to },
        ]}
      />
      {errors.session ? <T style={{ color: colors.bad }}>{errors.session}</T> : null}
      {home ? null : <Field label="Where (optional)" value={place} onChangeText={setPlace} error={errors.place} maxLength={200} placeholder="e.g. Customer site, Kakkanad" />}
      <Field label="What work" value={reason} onChangeText={setReason} error={errors.reason} maxLength={500} placeholder={home ? 'e.g. Quotations and customer calls' : 'e.g. Android screen installation'} multiline />
      {home ? <T kind="small">You still clock in and out, with the same office timing. A day with no clock-in is absent.</T> : null}
      <T kind="small">Weekly offs and holidays are not counted. Working on a day off is a comp-off — ask HR.</T>
      {apply.error ? <T style={{ color: colors.bad }}>{errorMessage(apply.error)}</T> : null}
      <Row style={{ gap: spacing.sm }}>
        <Button label="Close" variant="ghost" onPress={onClose} disabled={apply.isPending} style={{ flex: 1 }} />
        <Button label="Send" variant="primary" loading={apply.isPending} onPress={submit} style={{ flex: 1 }} />
      </Row>
    </Card>
  );
}

function OnDutyList({ items }: { items: OnDutyRequest[] }) {
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelOnDuty(id),
    meta: { haptic: true },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ON_DUTY_KEY }),
    onError: (err) => Alert.alert('Could not cancel', errorMessage(err)),
  });
  return (
    <Card style={{ paddingVertical: 6 }}>
      <T kind="label" style={{ marginTop: 6 }}>
        Work from home and on-duty
      </T>
      {items.map((r, i) => {
        const chip = leaveChip(r.status);
        const cancellable = r.status === 'pending_head' || r.status === 'pending_hr';
        const rejectedWhy = r.status === 'rejected' ? r.decisions?.[r.decisions.length - 1]?.note : '';
        return (
          <LinkRow key={r.id} last={i === items.length - 1} label={`${AWAY_LABEL[awayKind(r)]}, ${chip.label}. Open details`} onPress={() => router.push(`/request/on_duty/${r.id}`)}>
            <View style={{ flex: 1 }}>
              <T kind="bodyBold">{AWAY_LABEL[awayKind(r)]} · {onDutyWhen(r, formatDay)}</T>
              {r.place ? <T kind="caption">{r.place}</T> : null}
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
            </View>
            <Chip label={chip.label} tone={chip.tone} />
          </LinkRow>
        );
      })}
    </Card>
  );
}
