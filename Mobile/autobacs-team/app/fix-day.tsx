/**
 * "Ask HR to fix a day" — POST /hr/me/corrections. One clientRequestId per
 * form, reused on a retry, so a double tap or a lost reply makes one request.
 * Below the form: my requests, with Cancel while HR has not decided
 * (POST /hr/me/corrections/:id/cancel — 409 once decided, then the list reloads).
 */
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, errorMessage, type AttendanceStatus, type Correction, type PunchType } from '../src/api';
import { addDays, formatDay, formatTime, istDate, istInstant, isRealDate } from '../src/lib/dates';
import { FIX_MAX_AGE_DAYS } from '../src/lib/dayDetail';
import { useHoursOn } from '../src/hooks/useOfficeHours';
import { newClientId } from '../src/lib/device';
import { colors, spacing } from '../src/theme';
import { Button, Card, Chip, Field, haptic, LinkRow, Row, Screen, Segmented, T, type Tone } from '../src/ui';
import { DateField } from '../src/ui/DateField';

const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const MY_FIXES_KEY = ['my-corrections'] as const;

const STATUS: Record<string, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting for HR', tone: 'info' },
  approved: { label: 'Fixed', tone: 'ok' },
  rejected: { label: 'Not fixed', tone: 'bad' },
  cancelled: { label: 'Cancelled', tone: 'grey' },
};

function MyRequests() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: MY_FIXES_KEY, queryFn: () => api.corrections() });
  const cancel = useMutation({
    mutationFn: (c: Correction) => api.cancelCorrection(c.id),
    meta: { haptic: true },
    // Never optimistic: the row changes only after the server said so and the list is fetched again.
    onSettled: () => void qc.invalidateQueries({ queryKey: MY_FIXES_KEY }),
  });
  const items = q.data?.items ?? [];
  if (!items.length) return null;
  const cancelError =
    cancel.error instanceof ApiError && cancel.error.status === 409
      ? 'HR already decided this one. The list is refreshed.'
      : cancel.error
        ? errorMessage(cancel.error)
        : null;
  return (
    <>
      <T kind="h2">Your requests</T>
      <Card style={{ paddingVertical: 4 }}>
        {items.map((c, i) => {
          const st = STATUS[c.status] ?? { label: c.status, tone: 'grey' as Tone };
          const busy = cancel.isPending && cancel.variables?.id === c.id;
          return (
            <LinkRow key={c.id} last={i === items.length - 1} label={`${formatDay(c.date)}, ${st.label}. Open the day`} onPress={() => router.push(`/day/${c.date}`)}>
              <View style={{ flex: 1, gap: 4, paddingRight: spacing.sm }}>
                <T kind="bodyBold">
                  {formatDay(c.date)} · {c.punchType === 'in' ? 'Clock in' : 'Clock out'} {formatTime(c.at)}
                </T>
                {c.reason ? <T kind="small" numberOfLines={2}>“{c.reason}”</T> : null}
                <Row style={{ justifyContent: 'flex-start' }}>
                  <Chip label={st.label} tone={st.tone} />
                </Row>
              </View>
              {c.status === 'pending' ? (
                <Button label="Cancel" variant="outline" loading={busy} disabled={cancel.isPending} onPress={() => cancel.mutate(c)} />
              ) : null}
            </LinkRow>
          );
        })}
      </Card>
      {cancelError ? <T style={{ color: colors.bad }}>{cancelError}</T> : null}
    </>
  );
}

export default function FixDay() {
  const qc = useQueryClient();
  const today = istDate();
  // Opened from a day's details: that day, when it is still inside the window HR accepts.
  const asked = useLocalSearchParams<{ date?: string }>().date ?? '';
  const [date, setDate] = useState(isRealDate(asked) && asked <= today && asked >= addDays(today, -FIX_MAX_AGE_DAYS) ? asked : addDays(today, -1));
  const [punchType, setPunchType] = useState<PunchType>('out');
  // Starts at the shift time of the day being fixed, until they pick a time. A day before the
  // company's hours changed had the hours of then, not today's.
  const shift = qc.getQueryData<AttendanceStatus>(['status'])?.shift;
  const now = useHoursOn(today);
  const then = useHoursOn(date);
  const hours = then && then.from !== now?.from ? then : shift;
  const [picked, setTime] = useState<string | null>(null);
  const time = picked ?? (punchType === 'in' ? hours?.start ?? '09:00' : hours?.end ?? '17:00');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const requestId = useRef(newClientId());

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!isRealDate(date)) e.date = 'Choose the day.';
    else if (date > today) e.date = 'That day has not happened yet.';
    const m = TIME_RE.exec(time.trim());
    if (!m) e.time = 'Choose the time.';
    // The server refuses a time still to come, but words it as a wrong day.
    else if (!e.date && Date.parse(istInstant(date, `${m[1].padStart(2, '0')}:${m[2]}`)) > Date.now()) e.time = 'That time has not happened yet.';
    if (reason.trim().length < 3) e.reason = 'Please say what happened.';
    setErrors(e);
    if (Object.keys(e).length || !m) return;
    setBusy(true);
    setServerError(null);
    try {
      const hhmm = `${m[1].padStart(2, '0')}:${m[2]}`;
      await api.createCorrection({ clientRequestId: requestId.current, date, punchType, at: istInstant(date, hhmm), reason: reason.trim() });
      void qc.invalidateQueries({ queryKey: ['month'] });
      void qc.invalidateQueries({ queryKey: MY_FIXES_KEY });
      haptic.success();
      setDone(true);
    } catch (err) {
      haptic.error();
      setServerError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <Screen>
        <Card style={{ gap: spacing.md }}>
          <T kind="h2">Sent to HR</T>
          <T>HR will look at it. The day updates in your history once they approve it.</T>
          <Button label="Done" variant="primary" onPress={() => router.back()} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']}>
      <Card style={{ gap: spacing.md }}>
        <DateField label="Which day" value={date} max={today} min={addDays(today, -FIX_MAX_AGE_DAYS)} onChange={setDate} error={errors.date} />
        <T kind="small">What should it say?</T>
        <Segmented
          value={punchType}
          onChange={setPunchType}
          options={[
            { value: 'in', label: 'Clock in' },
            { value: 'out', label: 'Clock out' },
          ]}
        />
        <DateField label="Real time" mode="time" value={time} onChange={setTime} error={errors.time} />
        <Field label="Reason" value={reason} onChangeText={setReason} error={errors.reason} multiline maxLength={500} placeholder="e.g. Phone battery died, left at 7:05 pm" />
        {serverError ? <T style={{ color: colors.bad }}>{serverError}</T> : null}
        <Button label="Send to HR" variant="primary" loading={busy} onPress={() => void submit()} />
      </Card>
      <MyRequests />
    </Screen>
  );
}
