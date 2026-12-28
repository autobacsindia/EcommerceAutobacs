/**
 * The attendance alarm, answered. Opened by the ringing alarm (tap, or
 * automatically when the app is open) with ?kind=clock_in|clock_out|left_area|break_over
 * and, for "left the work site", ?cid= — the stored event this answer completes.
 *
 * The quickest way out is always the real action (Clock in / Clock out / End
 * break). Otherwise the person picks why and writes it; the answer is saved on
 * the phone at once (the alarm stops and reschedules) and sent to the server,
 * which shows it to HR and the team head.
 */
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import type { AlarmChoice, AlarmKind, AttendanceStatus, PunchType, RingKind } from '../src/api';
import { useAlarms } from '../src/alarms/AlarmProvider';
import { buildAnswer, CHOICES, HEADLINE, OVERTIME_OPTIONS, suggestArrival } from '../src/alarms/answers';
import { markAlarmShowing } from '../src/alarms/showing';
import { silenceShown } from '../src/alarms/native';
import { istDate } from '../src/lib/dates';
import { faceSetup } from '../src/lib/faceSetup';
import { newClientId } from '../src/lib/device';
import { colors, font, radius, spacing } from '../src/theme';
import { Button, Card, Field, FadeIn, haptic, PressScale, Screen, T } from '../src/ui';
import { DateField } from '../src/ui/DateField';
import { Pressable, Text } from '../src/ui/selectable';

const RING_KINDS: RingKind[] = ['clock_in', 'clock_out', 'left_area', 'break_over'];
const CID = /^[A-Za-z0-9_-]{8,64}$/;

export default function Alarm() {
  const params = useLocalSearchParams<{ kind?: string; cid?: string }>();
  const kind: RingKind = RING_KINDS.includes(params.kind as RingKind) ? (params.kind as RingKind) : 'clock_in';
  const qc = useQueryClient();
  const status = qc.getQueryData<AttendanceStatus>(['status']);
  const { answer, openLeft } = useAlarms();
  useFocusEffect(useCallback(() => markAlarmShowing(kind), [kind]));
  // Stop the sound as soon as someone is looking at it.
  useEffect(() => {
    void silenceShown();
  }, []);

  // left_area: complete the stored event (same clientId and time), else a new one. Fixed for this screen.
  const [ids] = useState(() => {
    if (kind !== 'left_area') return { clientId: newClientId(), eventAt: new Date().toISOString() };
    const cid = params.cid && CID.test(params.cid) ? params.cid : openLeft?.input.clientId ?? newClientId();
    const stored = openLeft && openLeft.input.clientId === cid ? openLeft.input.eventAt : undefined;
    return { clientId: cid, eventAt: stored ?? new Date().toISOString() };
  });

  const [choice, setChoice] = useState<AlarmChoice | null>(null);
  const [reason, setReason] = useState('');
  const [arriveAt, setArriveAt] = useState(() => suggestArrival(Date.now()));
  const [ot, setOt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  const head = HEADLINE[kind];
  const faceReady = !!status && faceSetup(status.face) === 'ready';
  const punch = (type: PunchType) => {
    haptic.light();
    if (faceReady) router.replace({ pathname: '/face/check', params: { purpose: 'punch', type } });
    else router.dismissTo('/');
  };

  const submit = async () => {
    if (kind === 'break_over') return;
    const built = buildAnswer(
      { clientId: ids.clientId, kind: kind as AlarmKind, choice, reason, arriveAt, overtimeMinutes: ot ?? undefined, eventAt: ids.eventAt },
      Date.now(),
      istDate(),
    );
    if (!built.ok) {
      setError(built.error);
      haptic.error();
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await answer(built.input);
      haptic.success();
      setDone(true);
    } catch {
      setError('Could not save on this phone. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  if (done) {
    return (
      <Screen>
        <FadeIn>
          <Card style={{ gap: spacing.md, alignItems: 'center', paddingVertical: spacing.xl }}>
            <Ionicons name="checkmark-circle" size={56} color={colors.green} />
            <T kind="h2" style={{ textAlign: 'center' }}>Thanks, noted</T>
            <T style={{ textAlign: 'center' }}>
              {choice === 'late'
                ? 'We will remind you at the time you gave. Your team head can see your reason.'
                : choice === 'overtime'
                  ? 'We will remind you to clock out when your overtime ends.'
                  : 'Your team head can see your reason.'}
            </T>
            {choice === 'forgot' || choice === 'left_for_day' ? (
              <Button label="Ask HR to fix the day" variant="primary" icon="create-outline" onPress={() => router.replace('/fix-day')} style={{ alignSelf: 'stretch' }} />
            ) : null}
            {choice === 'not_coming' ? (
              <Button label="Apply for leave" variant="primary" icon="calendar-outline" onPress={() => router.dismissTo('/leave')} style={{ alignSelf: 'stretch' }} />
            ) : null}
            <Button label="Done" variant={choice === 'forgot' || choice === 'left_for_day' || choice === 'not_coming' ? 'ghost' : 'primary'} onPress={() => router.dismissTo('/')} style={{ alignSelf: 'stretch' }} />
          </Card>
        </FadeIn>
      </Screen>
    );
  }

  return (
    <Screen>
      <FadeIn>
        <View style={{ alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.md }}>
          <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: colors.warnSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={head.icon} size={36} color={colors.warn} />
          </View>
          <T kind="h1" style={{ textAlign: 'center' }}>{head.title}</T>
        </View>
      </FadeIn>

      {kind === 'clock_in' ? <Button label="Clock in now" variant="primary" icon="scan-outline" onPress={() => punch('in')} /> : null}
      {kind === 'clock_out' ? <Button label="Clock out now" variant="primary" icon="log-out-outline" onPress={() => punch('out')} /> : null}
      {kind === 'break_over' ? (
        <>
          <Button label="End my break" variant="primary" icon="cafe-outline" onPress={() => punch('break_end')} />
          <Button label="Not now" variant="ghost" onPress={() => router.dismissTo('/')} />
        </>
      ) : null}

      {kind !== 'break_over' ? (
        <Card style={{ gap: spacing.md }}>
          <T kind="label">{kind === 'left_area' ? 'Why are you outside?' : 'Or tell us why'}</T>
          {CHOICES[kind].map((c) => (
            <Choice key={c.value} label={c.label} hint={c.hint} on={choice === c.value} onPress={() => { setChoice(c.value); setError(null); haptic.light(); }} />
          ))}

          {choice === 'late' ? (
            <DateField label="I will arrive by" mode="time" value={arriveAt} onChange={setArriveAt} />
          ) : null}
          {choice === 'overtime' ? (
            <View style={{ gap: 6 }}>
              <T kind="small">How long will you stay?</T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {OVERTIME_OPTIONS.map((o) => (
                  <Pill key={o.minutes} label={o.label} on={ot === o.minutes} onPress={() => setOt(o.minutes)} />
                ))}
              </View>
            </View>
          ) : null}
          {choice ? (
            <Field label="Reason" value={reason} onChangeText={setReason} multiline maxLength={500} placeholder="Write the reason" />
          ) : null}
          {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
          <Button label="Send" variant="primary" icon="send-outline" loading={saving} disabled={!choice} onPress={() => void submit()} />
        </Card>
      ) : null}
    </Screen>
  );
}

function Choice({ label, hint, on, onPress }: { label: string; hint: string; on: boolean; onPress: () => void }) {
  return (
    <PressScale
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      accessibilityLabel={label}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: radius.md,
        borderWidth: 1.5, borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card,
      }}
    >
      <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? colors.green : colors.muted} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontFamily: font.bold, fontSize: 15, color: colors.ink }}>{label}</Text>
        <T kind="small">{hint}</T>
      </View>
    </PressScale>
  );
}

function Pill({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: on }}
      style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 99, borderWidth: 1.5, borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card }}
    >
      <Text style={{ fontFamily: on ? font.bold : font.medium, fontSize: 14, color: on ? colors.green : colors.ink }}>{label}</Text>
    </Pressable>
  );
}
