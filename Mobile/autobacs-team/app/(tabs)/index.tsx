/**
 * Today: the big clock button, shift, live inside/outside sign + site map,
 * month counts.
 * Buttons come from the server's `allowedTypes` — the phone never guesses
 * whether you are clocked in.
 */
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { Linking, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { api, errorMessage, type AttendanceStatus, type BreakKind, type PunchType } from '../../src/api';
import { breaksLeft, needsClock, toLite, withQueuedPunches } from '../../src/alarms/plan';
import { punchButtons } from '../../src/punch/actions';
import { dayClock, serverNow } from '../../src/punch/dayClock';
import { OnTimeAlarmsBanner } from '../../src/alarms/OnTimeAlarms';
import { useEmployee } from '../../src/auth/session';
import { usePunchQueue } from '../../src/punch/PunchProvider';
import { useFeature } from '../../src/featureFlags';
import { formatClock, formatCounter, formatDay, formatMinutes, formatTime, formatTimeSeconds, formatWorked, greeting, istDate, istMonth } from '../../src/lib/dates';
import { leaveChip, PUNCH_LABEL } from '../../src/lib/labels';
import { earlyLeaveNote } from '../../src/lib/earlyLeave';
import { awayKind, waitingFor } from '../../src/lib/onDutyForm';
import { faceSetup } from '../../src/lib/faceSetup';
import { workspaceTaskUrl } from '../../src/push/routes';
import { fenceSign, fenceText, type FenceSign } from '../../src/lib/geofence';
import { useLiveLocation } from '../../src/punch/useLiveLocation';
import { EARLY_KEY, earlyOptionsKey } from '../../src/ui/EarlyLeavePanel';
import { ON_DUTY_KEY } from '../../src/ui/OnDutyPanel';
import { SiteMap } from '../../src/ui/SiteMap';
import { colors, font, spacing, type } from '../../src/theme';
import { Bone, Button, Card, Chip, ComingSoon, ErrorState, FadeIn, haptic, Li, PressScale, Row, Screen, SkeletonToday, T } from '../../src/ui';
import { PHOTO_GONE } from '../../src/punch/queue';
import { readStatus } from '../../src/punch/status';
import { Pressable, Text } from '../../src/ui/selectable';

/**
 * A "new task" / "mentioned you" push tapped here (src/push/routes.ts). Tasks
 * live in RV Workspace now, so say so and offer to open it there.
 */
function MovedTaskNote() {
  const { moved, task } = useLocalSearchParams<{ moved?: string; task?: string }>();
  const [failed, setFailed] = useState(false);
  if (moved !== 'tasks') return null;
  const close = () => {
    setFailed(false);
    router.setParams({ moved: undefined, task: undefined });
  };
  const open = async () => {
    try {
      await Linking.openURL(workspaceTaskUrl(task));
      close();
    } catch {
      setFailed(true);
    }
  };
  return (
    <Card style={{ gap: 8, borderWidth: 1, borderColor: colors.green }}>
      <T kind="bodyBold">Open this task in RV Workspace</T>
      <T kind="small">Tasks and job cards are now in the RV Workspace app. This app is for attendance, leave and pay.</T>
      {failed ? <T kind="small" style={{ color: colors.bad }}>RV Workspace is not on this phone yet. Ask HR to install it.</T> : null}
      <Row style={{ gap: spacing.md }}>
        <View style={{ flex: 1 }}>
          <Button label="Open RV Workspace" variant="primary" onPress={() => void open()} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label="Dismiss" variant="ghost" onPress={close} />
        </View>
      </Row>
    </Card>
  );
}

function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Ticks once a second, just after the second changes. Used only by the live clock, so nothing else redraws. */
function useSecond() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const next = () => {
      t = setTimeout(() => {
        setNow(Date.now());
        next();
      }, 1000 - (Date.now() % 1000));
    };
    next();
    return () => clearTimeout(t);
  }, []);
  return now;
}

export default function Today() {
  const employee = useEmployee();
  const now = useNow();
  const status = useQuery({ queryKey: ['status'], queryFn: readStatus, refetchInterval: 5 * 60_000 });
  const month = useQuery({ queryKey: ['month', istMonth()], queryFn: () => api.month(istMonth()) });
  const { items, syncing, syncNow, dismiss } = usePunchQueue();
  // Punches still waiting on the phone count here too: after an offline clock-in the next button is not "Clock in" again.
  const shown = useMemo(() => status.data && withQueuedPunches(status.data, toLite(items)), [status.data, items]);
  const qc = useQueryClient();
  const first = employee.name.split(/\s+/)[0];

  // Spins until the queued punches are sent and both cards are fresh.
  const refresh = () => Promise.allSettled([syncNow(), status.refetch(), month.refetch(), qc.refetchQueries({ queryKey: ON_DUTY_KEY, type: 'active' }), qc.refetchQueries({ queryKey: EARLY_KEY, type: 'active' })]);

  return (
    <Screen onRefresh={refresh}>
      <MovedTaskNote />
      <OnTimeAlarmsBanner />
      <Card style={{ gap: 10 }}>
        <T kind="h1">
          {greeting(now)}, {first}
        </T>
        {status.isPending ? (
          <SkeletonToday />
        ) : !shown ? (
          (status.error as { notAvailable?: boolean }).notAvailable ? (
            <ComingSoon what="Clocking in" />
          ) : (
            <ErrorState message={errorMessage(status.error)} onRetry={() => void status.refetch()} />
          )
        ) : (
          <FadeIn>
            <PunchPanel s={shown} />
          </FadeIn>
        )}
      </Card>

      {shown && needsClock(shown) ? <EarlyCard s={shown} /> : null}
      {shown && needsClock(shown) ? <AwayCard s={shown} /> : null}

      {items.length ? (
        <Card style={{ gap: 6 }}>
          <Row>
            <T kind="label">Saved on this phone</T>
            {syncing ? <Chip label="Sending…" tone="info" /> : null}
          </Row>
          {items.map((q, i) => (
            <Li key={q.input.clientPunchId} last={i === items.length - 1}>
              <View style={{ flex: 1 }}>
                <T kind="bodyBold">
                  {PUNCH_LABEL[q.input.type]} · {formatTime(q.input.at)}
                </T>
                {q.message && q.state !== 'pending' ? <T kind="small">{q.message}</T> : null}
                {q.state === 'expired' || q.code === PHOTO_GONE ? (
                  <Button
                    label="Ask HR to fix this day"
                    variant="outline"
                    onPress={() => router.push(`/fix-day?date=${istDate(new Date(q.input.at ?? q.createdAt))}`)}
                  />
                ) : null}
              </View>
              {q.state === 'pending' ? (
                <Chip label="Waiting to send" tone="warn" />
              ) : (
                <Pressable onPress={() => void dismiss(q.input.clientPunchId)} accessibilityRole="button">
                  <Chip label={q.state === 'expired' ? 'Too old · OK' : 'Not recorded · OK'} tone="bad" />
                </Pressable>
              )}
            </Li>
          ))}
        </Card>
      ) : null}

      <Card>
        <T kind="label" style={{ marginBottom: 8 }}>
          This month
        </T>
        {month.data ? (
          <View style={{ flexDirection: 'row' }}>
            <Stat n={month.data.summary.presentDays} label="Present" />
            <Stat n={month.data.summary.lateMarks} label="Late" />
            <Stat n={month.data.summary.leaveDays} label="Leave" />
          </View>
        ) : month.error ? (
          <T kind="small">{(month.error as { notAvailable?: boolean }).notAvailable ? 'Coming soon.' : errorMessage(month.error)}</T>
        ) : (
          <View style={{ flexDirection: 'row', justifyContent: 'space-around' }} accessibilityLabel="Loading">
            {[0, 1, 2].map((i) => (
              <Bone key={i} w={48} h={34} />
            ))}
          </View>
        )}
      </Card>
    </Screen>
  );
}

/** Going home before closing: my request for today, or the button to ask. Nothing on a day off, after clock-out, or on a server without it. */
function EarlyCard({ s }: { s: AttendanceStatus }) {
  const leaveOn = useFeature('leave');
  const { state } = s.today;
  const q = useQuery({ queryKey: earlyOptionsKey(s.date), queryFn: () => api.earlyLeaveOptions(s.date), enabled: leaveOn && state !== 'out', retry: false });
  const o = q.data;
  if (!leaveOn || state === 'out' || !o) return null;
  const note = earlyLeaveNote(o.request, state);
  if (note) {
    return (
      <Card style={{ gap: 4 }}>
        <Row>
          <T kind="bodyBold" style={{ flex: 1 }}>{note.title}</T>
          <Chip label={note.tone === 'ok' ? 'Approved' : 'Waiting'} tone={note.tone} />
        </Row>
        <T kind="small">{note.text}</T>
        <Button label="See my request" variant="ghost" onPress={() => router.push(`/request/early_leave/${o.request?.id}`)} />
      </Card>
    );
  }
  // Used up for the month: the button stays, and the form says why.
  if (!o.ok && !(o.perMonth > 0 && o.used >= o.perMonth)) return null;
  return (
    <Card style={{ gap: 8 }}>
      <T kind="bodyBold">Need to go early today?</T>
      <Button label="Leave early" icon="exit-outline" onPress={() => router.push({ pathname: '/leave', params: { early: '1', home: undefined, onDuty: undefined } })} />
    </Card>
  );
}

/**
 * Working from home, or at a customer or a supplier today? One tap to the right form
 * (Leave tab). An approved day says so instead: home from `workFromHome`, on-duty
 * from the server's quiet-day plan.
 */
function AwayCard({ s }: { s: AttendanceStatus }) {
  const leaveOn = useFeature('leave');
  // Older servers have no such list: the card then only offers the two buttons, as before.
  const mine = useQuery({ queryKey: ON_DUTY_KEY, queryFn: () => api.myOnDuty(), enabled: leaveOn, retry: false });
  const quiet = s.alarms?.quietDays?.[s.date];
  if (quiet === 'on_duty' || quiet === 'half_on_duty') {
    return (
      <Card style={{ gap: 4 }}>
        <Row>
          <T kind="bodyBold" style={{ flex: 1 }}>
            On duty today{quiet === 'half_on_duty' ? ' (half day)' : ''}
          </T>
          <Chip label="Counts as present" tone="ok" />
        </Row>
        {quiet === 'half_on_duty' ? <T kind="small">Clock in for the half you are at the office.</T> : null}
      </Card>
    );
  }
  if (s.workFromHome) {
    return (
      <Card style={{ gap: 4 }}>
        <Row>
          <T kind="bodyBold" style={{ flex: 1 }}>
            Work from home today{s.workFromHome === 'full' ? '' : s.workFromHome === 'first_half' ? ' (first half)' : ' (second half)'}
          </T>
          <Chip label="Approved" tone="ok" icon="home-outline" />
        </Row>
        <T kind="small">Clock in and out from home. The office timing is the same.</T>
      </Card>
    );
  }
  // Both are asked on the Leave screen, so they follow the "Leave" switch.
  if (!leaveOn) return null;
  const waiting = waitingFor(mine.data?.items ?? [], s.date);
  if (waiting) {
    const chip = leaveChip(waiting.status);
    const home = awayKind(waiting) === 'work_from_home';
    return (
      <Card style={{ gap: 8 }}>
        <Row>
          <T kind="bodyBold" style={{ flex: 1 }}>{home ? 'Work from home asked for' : 'On-duty asked for'}</T>
          <Chip label={chip.label} tone={chip.tone} />
        </Row>
        <T kind="small">{home ? 'Not approved yet. You can clock in from home once it is.' : 'Not approved yet. The day counts as present once it is.'}</T>
        <Button label="See my request" onPress={() => router.push({ pathname: '/leave', params: { home: undefined, onDuty: undefined, early: undefined } })} />
      </Card>
    );
  }
  return (
    <Card style={{ gap: 8 }}>
      <T kind="bodyBold">Not at the office today?</T>
      <T kind="small">Ask first. Once it is approved you can clock in from home, or the on-duty day counts as present.</T>
      <Button label="Work from home" icon="home-outline" onPress={() => router.push({ pathname: '/leave', params: { home: '1', onDuty: undefined, early: undefined } })} />
      <Button label="On-duty (customer or supplier)" icon="briefcase-outline" onPress={() => router.push({ pathname: '/leave', params: { onDuty: '1', home: undefined, early: undefined } })} />
    </Card>
  );
}

/**
 * The live clock, to the second: the time now before clock-in, time worked
 * while working, and on a break how long it has run and how much is left.
 */
function LiveClock({ s }: { s: AttendanceStatus }) {
  const now = serverNow(s, useSecond());
  const { state, day, punches } = s.today;
  if (state === 'none') return <BigTime text={formatTimeSeconds(now)} label={formatDay(s.date)} />;

  const { workedMs, openBreak } = dayClock(s, now);
  if (state === 'out') {
    // The server's own figure, unless a clock-out is still waiting on the phone.
    const last = punches[punches.length - 1];
    const settled = !!day?.lastOut && !!last && Date.parse(day.lastOut) === Date.parse(last.at);
    return <BigTime text={formatMinutes(settled ? day.workedMinutes : Math.floor(workedMs / 60_000))} label="worked today" />;
  }
  if (!openBreak) return <BigTime text={formatWorked(workedMs)} label="worked today" />;

  const minutes = s.alarms?.breaks.minutes ?? 30;
  const leftMs = minutes * 60_000 - openBreak.elapsedMs;
  const over = leftMs < 0;
  return (
    <View style={{ gap: 6 }}>
      <BigTime text={formatCounter(openBreak.elapsedMs)} label={`on a break since ${formatTime(openBreak.startedAt)}`} color={over ? colors.bad : undefined} />
      <T kind="bodyBold" style={{ color: over ? colors.bad : colors.green }}>
        {over ? `${formatCounter(-leftMs)} over your ${minutes} minutes. Please end your break.` : `${formatCounter(leftMs + 999)} left of ${minutes} minutes`}
      </T>
      <T kind="small">Worked today: {formatWorked(workedMs)}</T>
    </View>
  );
}

function BigTime({ text, label, color }: { text: string; label: string; color?: string }) {
  return (
    <View style={{ gap: 6 }}>
      <Text
        style={[type.clock, { fontVariant: ['tabular-nums'] }, color ? { color } : null]}
        accessibilityRole="timer"
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {text}
      </Text>
      <T kind="small">{label}</T>
    </View>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={{ fontFamily: font.bold, fontSize: 18, color: colors.ink, fontVariant: ['tabular-nums'] }}>{n}</Text>
      <T kind="caption">{label}</T>
    </View>
  );
}

function PunchPanel({ s }: { s: AttendanceStatus }) {
  // A quick double tap must open ONE camera, not two stacked on each other.
  const lastTap = useRef(0);
  // The Developer head's "Clock-in (face check)" switch. Unknown → on.
  const clockInOn = useFeature('clock-in');
  const [pickBreak, setPickBreak] = useState(false);
  const { today, shift, face } = s;
  const working = today.state === 'in' || today.state === 'break';
  const firstIn = today.day?.firstIn ?? today.punches.find((p) => p.type === 'in')?.at ?? null;
  const breakKind = today.punches[today.punches.length - 1]?.breakKind;
  const shiftLine = `Shift ${formatClock(shift.start)} – ${formatClock(shift.end)}`;

  if (!clockInOn) {
    return (
      <T>Clock-in is switched off for now. HR will mark today&apos;s attendance. {shiftLine}.</T>
    );
  }

  if (s.manualAttendance) {
    return (
      <T>HR marks your attendance by hand, so you do not need to clock in. {shiftLine}.</T>
    );
  }

  // Nothing recorded today: say so plainly. Someone who clocked in anyway keeps the buttons.
  if (s.clockNeeded === false && today.state === 'none') {
    return <T>You do not need to clock in. Working days count as full days.</T>;
  }

  const setup = faceSetup(face);
  const needsSetup = setup !== 'ready';
  const go = (type: PunchType, breakKind?: BreakKind) => {
    const t = Date.now();
    if (t - lastTap.current < 1200) return;
    lastTap.current = t;
    haptic.light();
    setPickBreak(false);
    if (needsSetup) router.push('/face/consent');
    else router.push({ pathname: '/face/check', params: { purpose: 'punch', type, ...(breakKind ? { breakKind } : {}) } });
  };
  const breaks = breaksLeft(s.alarms);

  const buttons = punchButtons(today.allowedTypes, breaks);

  return (
    <View style={{ gap: 10 }}>
      <Row>
        {working ? (
          <Chip label={today.state === 'break' ? BREAK_CHIP[breakKind ?? 'other'] : `Clocked in at ${formatTime(firstIn)}`} tone="ok" />
        ) : today.state === 'out' ? (
          <Chip label="Clocked out" tone="grey" />
        ) : (
          <Chip label="Not clocked in" tone="grey" />
        )}
        <T kind="small">{working ? `ends ${formatClock(shift.end)}` : shiftLine}</T>
      </Row>
      <LiveClock s={s} />

      {needsSetup ? (
        <View style={{ gap: 8 }}>
          <T>
            {setup === 'redo'
              ? 'Face check was updated. Set up your face again (about a minute), then clock in as usual.'
              : 'Set up your face once, then clock in with a quick look at the camera.'}
          </T>
          <BigButton label={setup === 'redo' ? 'Set up face again' : 'Set up face check'} icon="scan-outline" onPress={() => go('in')} />
        </View>
      ) : (
        <>
          {buttons.main === 'break_start' && pickBreak ? (
            <View style={{ gap: 8 }}>
              <T kind="small">What is this break for?</T>
              <Row style={{ gap: spacing.md }}>
                <View style={{ flex: 1 }}>
                  <Button label="Lunch" icon="restaurant-outline" onPress={() => go('break_start', 'lunch')} />
                </View>
                <View style={{ flex: 1 }}>
                  <Button label="Tea" icon="cafe-outline" onPress={() => go('break_start', 'tea')} />
                </View>
              </Row>
              <Button label="Cancel" variant="ghost" onPress={() => setPickBreak(false)} />
            </View>
          ) : buttons.main ? (
            <BigButton
              label={MAIN_LABEL[buttons.main]}
              icon={MAIN_ICON[buttons.main]}
              dark={buttons.main === 'out'}
              onPress={() => {
                if (buttons.main === 'break_start') {
                  haptic.light();
                  setPickBreak(true);
                } else if (buttons.main) go(buttons.main);
              }}
            />
          ) : null}
          {buttons.others.includes('out') ? <Button label="Clock out" icon="log-out-outline" onPress={() => go('out')} /> : null}
        </>
      )}
      {breaks && working ? (
        <T kind="small" style={{ textAlign: 'center' }}>
          {breaks.used} of {breaks.perDay} breaks used · {s.alarms?.breaks.minutes ?? 30} min each
        </T>
      ) : null}

      <WorkSitePanel s={s} />
    </View>
  );
}

const SIGN_ICON: Record<FenceSign['kind'], ComponentProps<typeof Ionicons>['name']> = {
  anywhere: 'globe-outline',
  no_site: 'location-outline',
  mocked: 'warning-outline',
  imprecise: 'locate-outline',
  inside: 'checkmark-circle',
  outside: 'close-circle',
};

/**
 * Live "am I at work?" sign + map. A guide only — the server re-checks every
 * punch with a fresh reading (src/lib/geofence.ts mirrors its rule).
 */
function WorkSitePanel({ s }: { s: AttendanceStatus }) {
  const needsFence = !s.anywhereAllowed && s.sites.length > 0;
  const { live, retry } = useLiveLocation(needsFence);
  const [showMap, setShowMap] = useState(true);

  if (s.anywhereAllowed) {
    if (s.workFromHome) return <Chip label="Work from home: clock in from where you are" tone="info" icon="home-outline" />;
    return <Chip label="You can clock in from anywhere" tone="info" icon="globe-outline" />;
  }
  if (!s.sites.length) {
    return <Chip label="No work site set. Ask HR." tone="warn" icon="location-outline" />;
  }

  const fix = live.state === 'ok' ? live.fix : null;
  const sign = fix ? fenceSign(fix, s.sites, { maxAccuracyM: s.gpsMaxAccuracyM }) : null;
  const words = sign
    ? fenceText(sign)
    : live.state === 'denied'
      ? { title: 'Location permission is off', detail: 'Allow location to see if you are at your work site.', tone: 'warn' as const }
      : live.state === 'off'
        ? { title: 'Location is turned off', detail: 'Turn on location in your phone settings.', tone: 'warn' as const }
        : live.state === 'error'
          ? { title: 'Could not read your location', detail: 'Tap to try again.', tone: 'warn' as const }
          : { title: 'Checking where you are…', detail: `Work site: ${s.sites.map((x) => x.name).join(', ')}`, tone: 'info' as const };
  const tone = toneColorsFor()[words.tone];

  return (
    <View style={{ gap: 8 }}>
      <Pressable
        onPress={() => {
          if (live.state === 'denied' && !live.canAskAgain) void Linking.openSettings();
          else if (live.state !== 'ok') retry();
        }}
        accessibilityRole="button"
        accessibilityLabel={`${words.title}. ${words.detail}`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, backgroundColor: tone.bg }}
      >
        <Ionicons name={sign ? SIGN_ICON[sign.kind] : 'location-outline'} size={22} color={tone.fg} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: font.bold, fontSize: 15, color: tone.fg }}>{words.title}</Text>
          <T kind="small">{words.detail}</T>
        </View>
      </Pressable>
      {showMap ? <SiteMap sites={s.sites} fix={fix} /> : null}
      <Pressable onPress={() => setShowMap((v) => !v)} accessibilityRole="button" hitSlop={8}>
        <T kind="small" style={{ color: colors.green, fontFamily: font.bold }}>{showMap ? 'Hide map' : 'Show map'}</T>
      </Pressable>
    </View>
  );
}

const toneColorsFor = () => ({
  ok: { bg: colors.greenSoft, fg: colors.green },
  warn: { bg: colors.warnSoft, fg: colors.warn },
  bad: { bg: colors.badSoft, fg: colors.bad },
  info: { bg: colors.infoSoft, fg: colors.info },
}) as const;

const BREAK_CHIP: Record<BreakKind, string> = { lunch: 'On a lunch break', tea: 'On a tea break', other: 'On a break' };
const MAIN_LABEL: Record<PunchType, string> = {
  in: 'Clock in with face',
  out: 'Clock out',
  break_start: 'Start a break',
  break_end: 'End my break',
};
const MAIN_ICON: Record<PunchType, ComponentProps<typeof Ionicons>['name']> = {
  in: 'scan-outline',
  out: 'log-out-outline',
  break_start: 'cafe-outline',
  break_end: 'play-outline',
};

function BigButton({ label, icon, onPress, dark }: { label: string; icon: ComponentProps<typeof Ionicons>['name']; onPress: () => void; dark?: boolean }) {
  return (
    <PressScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      to={0.96}
      style={{
        backgroundColor: dark ? colors.ink : colors.green,
        borderRadius: 18,
        paddingVertical: 18,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        marginTop: spacing.xs,
        // A soft lift under the main action (iOS shadow / Android elevation).
        shadowColor: dark ? colors.ink : colors.green,
        shadowOpacity: 0.22,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
        elevation: 3,
      }}
    >
      <Ionicons name={icon} size={22} color={colors.white} />
      <Text style={{ fontFamily: font.extrabold, fontSize: 17, color: colors.white }}>{label}</Text>
    </PressScale>
  );
}
