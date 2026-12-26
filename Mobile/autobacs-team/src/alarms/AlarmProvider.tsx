/**
 * Keeps the phone's alarms in step with the server, for the signed-in person:
 *
 *   - reads the attendance status (the same ['status'] query Today uses) and
 *     schedules every alarm from it (src/alarms/plan.ts) — again whenever it
 *     changes: clock in, break, clock out, an answer, a new day;
 *   - starts/stops the work-site watch to match (only while clocked in);
 *   - sends saved answers (outbox) on start, on return to the app, when the
 *     connection comes back, and right after each answer;
 *   - opens the alarm screen when an alarm rings while the app is open.
 *
 * Screens use `useAlarms()` to answer (`answer`) and to show what is waiting.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { router } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, IS_MOCK, type AlarmAnswerInput, type AttendanceStatus } from '../api';
import { isOnline, subscribe } from '../net/connectivity';
import { notifications } from '../push/push';
import { alarmTarget } from '../push/routes';
import { alarmShowing } from './showing';
import { scheduleRings, silenceShown } from './native';
import { localAnswers, openLeftArea, type Waiting } from './outbox';
import { ringsToSchedule, signature, toLite, withQueuedPunches } from './plan';
import { usePunchQueue } from '../punch/PunchProvider';
import { outbox } from './store';
import { syncWorkSiteWatch, type WatchResult } from './workSite';
import { useFeature } from '../featureFlags';
import { readStatus } from '../punch/status';

type Value = {
  waiting: Waiting[];
  /** Save on the phone first, then send. Resolves once SAVED (sending continues in the background). */
  answer: (input: AlarmAnswerInput) => Promise<void>;
  /** The newest unanswered "you left the work site" event, if any. */
  openLeft: Waiting | null;
  watch: WatchResult | null;
  scheduled: number;
  dismiss: (clientId: string) => Promise<void>;
  resync: () => void;
};

const Ctx = createContext<Value | null>(null);

export function AlarmProvider({ employeeId, children }: { employeeId: string; children: ReactNode }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['status'], queryFn: readStatus, refetchInterval: 5 * 60_000 });
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [watch, setWatch] = useState<WatchResult | null>(null);
  const [scheduled, setScheduled] = useState(0);
  const [tick, setTick] = useState(0);
  const lastSig = useRef('');
  const { items: queued } = usePunchQueue();
  // Feature switch "Alarm" (Developer head). Off → no alarm is scheduled (those already set are
  // cancelled) and the work-site watch stops. Answers already saved still send. Unknown → on.
  // No clock-in, no alarm: it would only ring to open a screen that is switched off.
  const alarmSwitch = useFeature('alarm');
  const clockInOn = useFeature('clock-in');
  const alarmOn = alarmSwitch && clockInOn;

  const reload = useCallback(async () => setWaiting(await outbox.list()), []);

  const flush = useCallback(async () => {
    if (IS_MOCK && Platform.OS === 'web') {
      await reload();
      return;
    }
    const r = await outbox.flush(employeeId, (input) => api.submitAlarmAnswer(input)).catch(() => null);
    await reload();
    if (r?.sent.length) void qc.invalidateQueries({ queryKey: ['status'] });
  }, [employeeId, qc, reload]);

  // Start, back to the app, back online, and every minute while something waits.
  useEffect(() => {
    void (async () => {
      await flush();
    })();
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      void flush();
      void status.refetch();
      setTick((t) => t + 1); // a new day may have started while the app slept
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- status.refetch is stable
  }, [flush]);
  useEffect(() => {
    let was = isOnline();
    return subscribe(() => {
      const now = isOnline();
      if (now && !was) void flush();
      was = now;
    });
  }, [flush]);
  const pending = waiting.some((w) => w.employeeId === employeeId && !w.refused);
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => void flush(), 60_000);
    return () => clearInterval(t);
  }, [pending, flush]);

  // Schedule from the status (+ answers not yet confirmed).
  const serverStatus: AttendanceStatus | undefined = status.data;
  // Punches still waiting to send count already (an offline break still rings when it is over).
  const s = useMemo(
    () => (serverStatus ? withQueuedPunches(serverStatus, toLite(queued)) : undefined),
    [serverStatus, queued],
  );
  useEffect(() => {
    if (!s) return;
    const rings = ringsToSchedule(alarmOn, s, Date.now(), localAnswers(waiting, employeeId));
    const sig = signature(rings);
    if (sig !== lastSig.current) {
      lastSig.current = sig;
      void scheduleRings(rings).then(setScheduled);
    }
    void syncWorkSiteWatch(
      {
        employeeId,
        date: s.date,
        state: s.today.state,
        leftAreaOn: alarmOn && !!s.alarms?.enabled.leftArea && !s.manualAttendance,
        sites: s.sites,
      },
      s.anywhereAllowed,
    ).then(setWatch);
  }, [s, waiting, employeeId, tick, alarmOn]);

  // An alarm while the app is open: show its screen straight away.
  useEffect(() => {
    const N = notifications();
    if (!N) return;
    const sub = N.addNotificationReceivedListener((n) => {
      const to = alarmTarget(n.request.content.data);
      if (to && !alarmShowing(to)) router.push(to);
      void reload(); // a left-site event was just saved by the task
    });
    return () => sub.remove();
  }, [reload]);

  const answer = useCallback(
    async (input: AlarmAnswerInput) => {
      await outbox.save(employeeId, input);
      await silenceShown();
      await reload();
      void flush();
    },
    [employeeId, flush, reload],
  );

  const value = useMemo<Value>(
    () => ({
      waiting: waiting.filter((w) => w.employeeId === employeeId),
      answer,
      openLeft: openLeftArea(waiting, employeeId),
      watch,
      scheduled,
      dismiss: async (id) => {
        await outbox.dismiss(id);
        await reload();
      },
      resync: () => {
        lastSig.current = '';
        setTick((t) => t + 1);
      },
    }),
    [waiting, employeeId, answer, watch, scheduled, reload],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAlarms(): Value {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAlarms outside AlarmProvider');
  return v;
}
