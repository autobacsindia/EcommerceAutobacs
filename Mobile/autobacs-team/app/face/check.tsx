/**
 * The face check, used for enrolment and for every punch.
 *
 *  1. Get a liveness challenge from OUR server (online), or — for a punch with
 *     no connection — take one saved earlier for offline use.
 *  2. Read the location (punch only), beside the photo, not before it: a slow GPS
 *     must not hold up the camera. The phone shows what it read; the server decides.
 *  3. The photos, as the SERVER's challenge says (`mode`):
 *       look   — clock-in: one photo as soon as the camera is steady. No steps.
 *       poses  — set-up: three photos (straight, right, left). The person
 *                presses "Take photo" for each, so nothing rushes past.
 *       motion — one photo straight, then the server's random action, then a
 *                second photo (HR's stricter setting, and older servers).
 *  4. Online: upload to our backend (never an outside face API). Offline: keep
 *     the punch in the queue, frames in the app's private folder until sent.
 *  Frames are deleted from the phone as soon as the server has answered.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError, errorMessage, errorRef, IS_MOCK, type AttendanceStatus, type BreakKind, type Challenge, type ChallengeMode, type Frame, type PunchType } from '../../src/api';
import { useEmployee } from '../../src/auth/session';
import { readLocation, shrinkFrame, type LocationResult, type Reading } from '../../src/punch/capture';
import { ANDROID_PICTURE_SIZE, CAMERA_FAILED, CAMERA_SETTLE_MS, createCameraGate } from '../../src/punch/faceCapture';
import { challengePool, queue, usePunchQueue } from '../../src/punch/PunchProvider';
import { applyPunch } from '../../src/punch/status';
import { deleteFrames, keepFramesForQueue } from '../../src/punch/storage';
import { formatTime } from '../../src/lib/dates';
import { getDeviceId, newClientId, platform } from '../../src/lib/device';
import { distanceM } from '../../src/lib/format';
import { ACTION_PROMPT, POSE_STEPS, PUNCH_DONE, refusalHelp } from '../../src/lib/labels';
import { colors, font, spacing, themed } from '../../src/theme';
import { Button, haptic, T } from '../../src/ui';
import { FeatureScreen } from '../../src/featureFlags';
import { Pressable, Text } from '../../src/ui/selectable';

type Step =
  | { kind: 'preparing' }
  | { kind: 'look' }
  | { kind: 'action' }
  | { kind: 'pose'; index: number }
  | { kind: 'sending' }
  | { kind: 'done'; title: string; detail: string }
  | { kind: 'refused'; message: string; help: string | null; canReview: boolean; code?: string }
  | { kind: 'error'; message: string; retry: boolean; settings?: boolean; ref?: string };

const LOOK_MS = 1600;
/** Demo preview only: a sample spot ~40 m from the demo showroom. */
const DEMO_READING: Reading = { lat: 9.9819, lng: 76.2999, accuracyM: 12, mocked: false };
const ACTION_MS = 2600;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function FaceCheckContent() {
  const { height: winH } = useWindowDimensions();
  const params = useLocalSearchParams<{ purpose: 'enrol' | 'punch'; type?: PunchType; breakKind?: string }>();
  const breakKind: BreakKind | undefined = params.type === 'break_start' && (params.breakKind === 'lunch' || params.breakKind === 'tea') ? params.breakKind : undefined;
  const purpose = params.purpose === 'enrol' ? 'enrol' : 'punch';
  const punchType = (params.type ?? 'in') as PunchType;
  const employee = useEmployee();
  const qc = useQueryClient();
  const { reload } = usePunchQueue();
  const [perm, requestPerm] = useCameraPermissions();
  const camera = useRef<CameraView>(null);
  const [gate] = useState(createCameraGate);
  // One check at a time: a double tap on "Try again" must not start two.
  const running = useRef(false);
  const [step, setStep] = useState<Step>({ kind: 'preparing' });
  const [action, setAction] = useState<Challenge['action'] | null>(null);
  const [gps, setGps] = useState<string | null>(null);
  const [mode, setMode] = useState<ChallengeMode | null>(null);
  // Set while a set-up step waits for the person to press "Take photo".
  const shutter = useRef<(() => void) | null>(null);
  const [snapping, setSnapping] = useState(false);
  const cancelled = useRef(false);
  // Reused on every retry of THIS punch, so a retry after a lost reply is one punch.
  const clientPunchId = useRef(newClientId());
  // Kept only while a "face did not match" answer is on screen (for "Ask HR to check").
  const reviewFrame = useRef<Frame | null>(null);

  // The camera is taken down while an answer is on screen; "Try again" must wait for it to open anew.
  const holdCamera = useCallback((view: CameraView | null) => {
    camera.current = view;
    if (!view) gate.reset();
  }, [gate]);

  const status = qc.getQueryData<AttendanceStatus>(['status']);
  const simulated = IS_MOCK && Platform.OS === 'web'; // demo preview: no real camera

  const close = useCallback(() => {
    cancelled.current = true;
    shutter.current?.(); // let a waiting set-up step finish and clean up
    if (reviewFrame.current) void deleteFrames([reviewFrame.current]);
    reviewFrame.current = null;
    router.back();
  }, []);

  useEffect(() => () => {
    cancelled.current = true;
    if (reviewFrame.current) void deleteFrames([reviewFrame.current]);
  }, []);

  const snap = useCallback(async (): Promise<Frame> => {
    if (simulated) return { uri: 'demo://frame', mimeType: 'image/jpeg' };
    const pic = await camera.current?.takePictureAsync({ quality: 0.8, skipProcessing: false });
    if (!pic?.uri) throw new Error('The camera did not take a picture. Please try again.');
    return shrinkFrame(pic.uri);
  }, [simulated]);

  const describeGps = useCallback(
    (r: Reading) => {
      const sites = status?.sites ?? [];
      if (!sites.length) return 'Location read';
      const nearest = sites
        .map((s) => ({ s, d: distanceM(r, s) }))
        .sort((a, b) => a.d - b.d)[0];
      return nearest.d <= nearest.s.radiusM ? `Inside ${nearest.s.name} (about ${nearest.d} m)` : `About ${nearest.d} m from ${nearest.s.name}`;
    },
    [status?.sites],
  );

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    cancelled.current = false;
    setStep({ kind: 'preparing' });
    setGps(null);
    let frames: Frame[] = [];
    // Which part was running when it failed; shown as a small reference on the error screen.
    let stage: 'start' | 'camera' | 'upload' = 'start';
    try {
      // 1 + 2: challenge and location start together. The photo waits only for
      // the challenge; the location is collected before anything is sent.
      let place: LocationResult | null = null;
      const rules = qc.getQueryData<AttendanceStatus>(['status']);
      const placing: Promise<LocationResult | null> = (
        purpose !== 'punch'
          ? Promise.resolve(null)
          : simulated
            ? Promise.resolve({ ok: true as const, reading: DEMO_READING })
            : readLocation({ sites: rules?.sites ?? [], anywhereAllowed: rules?.anywhereAllowed, maxAccuracyM: rules?.gpsMaxAccuracyM })
      ).then((l) => {
        place = l;
        if (l?.ok && !cancelled.current) setGps(describeGps(l.reading));
        return l;
      });
      const showNoLocation = (reason: 'denied' | 'off' | 'failed') =>
        setStep({
          kind: 'error',
          retry: true,
          settings: reason === 'denied',
          message:
            reason === 'denied'
              ? 'Location permission is needed to clock in. Allow it in Settings.'
              : reason === 'off'
                ? 'Turn on Location on your phone, then try again.'
                : 'Could not read your location. Step outside or near a window and try again.',
        });
      const challengeResult = await api.challenge(purpose).then(
        (c) => ({ c, offline: false }),
        async (err) => {
          if (purpose === 'punch' && err instanceof ApiError && err.offline) {
            const saved = await challengePool.take(employee.id);
            if (saved) return { c: saved, offline: true };
            throw new ApiError(
              'No internet, and this phone has no saved offline check yet. Connect to the internet once, then you can clock in offline.',
              0,
              'OFFLINE',
            );
          }
          throw err;
        },
      );
      if (cancelled.current) return;
      const { c: challenge, offline } = challengeResult;
      setAction(challenge.action);

      // 3: the photos. The server chose the mode; one from before 2026-12 sends none.
      const checkMode: ChallengeMode = challenge.mode ?? 'motion';
      setMode(checkMode);
      stage = 'camera';
      if (checkMode === 'look') setStep({ kind: 'look' });
      if (!simulated) await gate.settled(CAMERA_SETTLE_MS);
      if (cancelled.current) return;
      // Location is off or refused and we already know it: say so before taking a photo.
      const early = place as LocationResult | null;
      if (early && !early.ok) return showNoLocation(early.reason);
      if (checkMode === 'poses') {
        for (let i = 0; i < POSE_STEPS.length; i += 1) {
          setStep({ kind: 'pose', index: i });
          await new Promise<void>((resolve) => {
            shutter.current = resolve;
          });
          shutter.current = null;
          if (cancelled.current) return void deleteFrames(frames);
          setSnapping(true);
          try {
            frames.push(await snap());
          } finally {
            setSnapping(false);
          }
          haptic.success();
        }
      } else if (checkMode === 'look') {
        frames.push(await snap());
        haptic.light(); // the photo is taken: the phone can come down
      } else {
        setStep({ kind: 'look' });
        await sleep(LOOK_MS);
        if (cancelled.current) return;
        frames.push(await snap());
        setStep({ kind: 'action' });
        await sleep(ACTION_MS);
        if (cancelled.current) return void deleteFrames(frames);
        frames.push(await snap());
      }
      if (cancelled.current) return void deleteFrames(frames);
      setStep({ kind: 'sending' });
      stage = 'upload';

      const [deviceId, loc] = await Promise.all([getDeviceId(), placing]);
      if (cancelled.current) return void deleteFrames(frames);
      if (loc && !loc.ok) {
        await deleteFrames(frames);
        frames = [];
        return showNoLocation(loc.reason);
      }
      const reading = loc?.ok ? loc.reading : null;
      const gpsText = reading ? describeGps(reading) : null;

      // 4a: enrolment.
      if (purpose === 'enrol') {
        // The person sets the pace of the three photos, so the first challenge
        // (2 minutes) may have run out: send them with a fresh one.
        const sendWith = checkMode === 'poses' ? await api.challenge('enrol') : challenge;
        await api.enrol(sendWith.challengeId, frames, deviceId);
        await deleteFrames(frames);
        frames = [];
        void qc.invalidateQueries({ queryKey: ['status'] });
        setStep({ kind: 'done', title: 'Your face is added', detail: 'All three photos were accepted. From now on you clock in with one quick look at the camera.' });
        return;
      }

      const input = {
        clientPunchId: clientPunchId.current,
        type: punchType,
        lat: reading?.lat ?? null,
        lng: reading?.lng ?? null,
        accuracyM: reading?.accuracyM ?? null,
        mocked: reading?.mocked ?? false,
        deviceId,
        platform: platform(),
        offline,
        challengeId: challenge.challengeId,
        frames,
        ...(breakKind ? { breakKind } : {}),
      };

      // 4b: no connection → keep it in the queue.
      if (offline) {
        await queue.enqueue(employee.id, { ...input, frames: await keepFramesForQueue(frames) }, challenge);
        frames = [];
        await reload();
        setStep({
          kind: 'done',
          title: `${PUNCH_DONE[punchType]} at ${formatTime(new Date().toISOString())}`,
          detail: 'Saved on this phone. It will be sent as soon as you are online.',
        });
        return;
      }

      // 4c: online punch.
      try {
        const r = await api.punch(input);
        const sent = frames;
        frames = [];
        await deleteFrames(sent);
        applyPunch(qc, r); // Today switches (buttons, break counter) at once
        void qc.invalidateQueries({ queryKey: ['status'] });
        void qc.invalidateQueries({ queryKey: ['month'] });
        const where = r.punch.geo.verdict === 'inside' && gpsText ? gpsText.replace(/ \(.*\)$/, '') : null;
        setStep({
          kind: 'done',
          title: `${PUNCH_DONE[punchType]} at ${formatTime(r.punch.at)}`,
          detail:
            r.punch.status === 'pending_review'
              ? 'Saved. HR will check this one.'
              : ['Face matched', where].filter(Boolean).join(' · '),
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 422) {
          const canReview = err.extra.canRequestReview === true;
          // Keep ONE frame only if HR review is possible, and only while this answer is on screen.
          if (canReview) reviewFrame.current = frames[0];
          await deleteFrames(canReview ? frames.slice(1) : frames);
          frames = [];
          setStep({ kind: 'refused', message: err.message, help: refusalHelp(err.code), canReview, code: err.code });
          return;
        }
        // The punch may have reached the server even though the answer did
        // not reach us. Try again re-sends the SAME clientPunchId, which the
        // server answers with the punch it already has — never a second one.
        if (err instanceof ApiError && err.transient) {
          throw new ApiError(`${err.message} If it went through, trying again will not clock you twice.`, err.status, err.code);
        }
        throw err;
      }
    } catch (err) {
      await deleteFrames(frames);
      if (cancelled.current) return;
      setStep({ kind: 'error', message: errorMessage(err), retry: true, ref: errorRef(stage, err) });
    } finally {
      running.current = false;
    }
  }, [purpose, punchType, breakKind, employee.id, snap, describeGps, qc, reload, simulated, gate]);

  // Feel the answer as well as see it: a tick when the server recorded it, a buzz when not.
  useEffect(() => {
    if (step.kind === 'done') haptic.success();
    else if (step.kind === 'refused' || step.kind === 'error') haptic.error();
  }, [step.kind]);

  // Start as soon as the camera may be used: the check and the GPS run while it opens.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    if (!(simulated || perm?.granted)) return;
    // Next tick, so the first frame of the camera screen paints before we start.
    const t = setTimeout(() => {
      if (started.current) return;
      started.current = true;
      void run();
    }, 0);
    return () => clearTimeout(t);
  }, [perm?.granted, run, simulated]);

  const askReview = async () => {
    const frame = reviewFrame.current;
    if (!frame) return;
    setStep({ kind: 'sending' });
    try {
      await api.requestReview(clientPunchId.current, frame);
      void qc.invalidateQueries({ queryKey: ['status'] });
      setStep({ kind: 'done', title: 'Sent to HR', detail: 'HR will look at the photo and approve your punch if it is you.' });
    } catch (err) {
      setStep({ kind: 'error', message: errorMessage(err), retry: false, ref: errorRef('review', err) });
    } finally {
      await deleteFrames([frame]);
      reviewFrame.current = null;
    }
  };

  // ── permission ──
  if (!simulated && perm && !perm.granted) {
    return (
      <SafeAreaView style={[styles.cam, { justifyContent: 'center' }]}>
        <Ionicons name="camera-outline" size={40} color={colors.camText} />
        <Text style={styles.h}>Camera needed</Text>
        <Text style={styles.p}>The face check needs the front camera. Photos go only to Autobacs, never to anyone else.</Text>
        <Button
          label={perm.canAskAgain ? 'Allow camera' : 'Open Settings to allow'}
          variant="primary"
          // Once refused for good the phone will not ask again — only Settings can change it.
          onPress={() => void (perm.canAskAgain ? requestPerm() : Linking.openSettings())}
          style={{ alignSelf: 'stretch' }}
        />
        <Pressable onPress={close} style={styles.cancel}>
          <Text style={styles.cancelText}>Cancel</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  // ── results ──
  if (step.kind === 'done' || step.kind === 'refused' || step.kind === 'error') {
    const ok = step.kind === 'done';
    return (
      <SafeAreaView style={styles.result}>
        <View style={[styles.tick, !ok && { backgroundColor: step.kind === 'refused' ? colors.bad : colors.warn }]}>
          <Ionicons name={ok ? 'checkmark' : step.kind === 'refused' ? 'close' : 'alert'} size={46} color={colors.white} />
        </View>
        <T kind="h1" style={{ textAlign: 'center' }}>
          {ok ? step.title : step.kind === 'refused' ? 'Not recorded' : 'Something went wrong'}
        </T>
        <T style={{ textAlign: 'center' }}>{ok ? step.detail : step.message}</T>
        {step.kind === 'error' && step.ref ? (
          <T kind="small" style={{ textAlign: 'center' }}>
            Ref: {step.ref}
          </T>
        ) : null}
        {step.kind === 'refused' && step.help ? <T kind="small" style={{ textAlign: 'center' }}>{step.help}</T> : null}
        <View style={{ alignSelf: 'stretch', gap: spacing.sm, marginTop: spacing.md }}>
          {step.kind === 'refused' && step.canReview ? (
            <Button label="Ask HR to check my photo" variant="primary" onPress={() => void askReview()} />
          ) : null}
          {step.kind === 'refused' && step.code === 'not_enrolled' ? (
            // Face check was upgraded (or the setup is gone): the only way on is a new setup.
            // It used to offer only Try again, which fails the same way every time.
            <Button label="Set up face again" variant="primary" icon="scan-outline" onPress={() => router.replace('/face/consent')} />
          ) : null}
          {step.kind === 'error' && step.settings ? (
            <Button label="Open Settings" variant="primary" icon="settings-outline" onPress={() => void Linking.openSettings()} />
          ) : null}
          {!ok && (step.kind === 'refused' || step.retry) ? (
            <Button
              label="Try again"
              variant={(step.kind === 'refused' && (step.canReview || step.code === 'not_enrolled')) || (step.kind === 'error' && step.settings) ? 'outline' : 'primary'}
              onPress={() => {
                if (reviewFrame.current) void deleteFrames([reviewFrame.current]);
                reviewFrame.current = null;
                void run();
              }}
            />
          ) : null}
          <Button label={ok ? 'Done' : 'Close'} variant={ok ? 'primary' : 'ghost'} onPress={close} />
        </View>
      </SafeAreaView>
    );
  }

  // ── camera ──
  // The oval shrinks on short screens (small Android phones, iPhone SE with
  // large text) so Cancel never falls below the fold; same 230:296 shape.
  // Set-up shows more words and a button under the oval, so it gets a smaller one.
  const ovalH = Math.round(Math.min(296, winH * (mode === 'poses' ? 0.34 : 0.42)));
  const poseIndex = step.kind === 'pose' ? step.index : -1;
  const pose = poseIndex >= 0 ? POSE_STEPS[poseIndex] : null;
  const posesMode = mode === 'poses';
  // Bars: one per photo in set-up; look → action → check in a movement check; none for one look.
  const bars = posesMode ? POSE_STEPS.length : mode === 'motion' ? 3 : 0;
  const stepIndex = posesMode
    ? poseIndex >= 0 ? poseIndex + (snapping ? 1 : 0) : step.kind === 'sending' ? POSE_STEPS.length : 0
    : step.kind === 'look' ? 1 : step.kind === 'action' ? 2 : step.kind === 'sending' ? 3 : 0;
  const message =
    step.kind === 'preparing'
      ? 'Getting ready…'
      : pose
        ? pose.title
        : step.kind === 'look'
          ? 'Look straight at the camera'
          : step.kind === 'action' && action
            ? ACTION_PROMPT[action]
            : posesMode
              ? 'Saving your face…'
              : 'Checking it is you…';

  return (
    <SafeAreaView style={styles.cam}>
      <Text style={styles.h}>
        {pose ? `Add your face · Step ${poseIndex + 1} of ${POSE_STEPS.length}` : purpose === 'enrol' ? 'Add your face' : 'Look at the camera'}
      </Text>
      {bars ? (
        <View style={styles.steps}>
          {Array.from({ length: bars }, (_, i) => i + 1).map((i) => (
            <View key={i} style={[styles.stepBar, i <= stepIndex && { backgroundColor: colors.greenOnDark }]} />
          ))}
        </View>
      ) : null}
      <View style={[styles.oval, { height: ovalH, width: Math.round(ovalH * (230 / 296)) }]}>
        {simulated ? (
          <Ionicons name="person-outline" size={96} color={colors.camText} style={{ opacity: 0.5 }} />
        ) : (
          <CameraView
            ref={holdCamera}
            style={StyleSheet.absoluteFill}
            facing="front"
            mirror={false}
            pictureSize={Platform.OS === 'android' ? ANDROID_PICTURE_SIZE : undefined}
            onCameraReady={gate.open}
            onMountError={() => gate.fail(CAMERA_FAILED)}
          />
        )}
        {step.kind === 'sending' ? (
          <View style={styles.busy}>
            <ActivityIndicator color={colors.white} size="large" />
          </View>
        ) : null}
      </View>
      <View style={styles.prompt}>
        {pose ? <Ionicons name={pose.icon} size={26} color={colors.greenOnDark} /> : null}
        <Text style={[styles.p, { fontFamily: font.bold, color: colors.white, fontSize: 17 }]} accessibilityLiveRegion="polite">
          {message}
        </Text>
      </View>
      {pose ? <Text style={styles.p}>{pose.detail}</Text> : null}
      {pose ? (
        <Button
          label={snapping ? 'Taking photo…' : `Take photo ${poseIndex + 1} of ${POSE_STEPS.length}`}
          variant="primary"
          icon="camera-outline"
          disabled={snapping}
          onPress={() => shutter.current?.()}
          style={{ alignSelf: 'stretch' }}
        />
      ) : null}
      {pose ? null : purpose === 'punch' ? (
        <View style={styles.gps}>
          <Ionicons name="location" size={13} color={colors.greenOnDark} />
          <Text style={styles.gpsText}>{gps ? `Location checked · ${gps}` : 'Checking location…'}</Text>
        </View>
      ) : (
        <Text style={styles.p}>Only a face code is kept, locked on our server. The photos are deleted.</Text>
      )}
      <Pressable onPress={close} style={styles.cancel} accessibilityRole="button">
        <Text style={styles.cancelText}>Cancel</Text>
      </Pressable>
    </SafeAreaView>
  );
}

const styles = themed(() => StyleSheet.create({
  cam: { flex: 1, backgroundColor: colors.cam, alignItems: 'center', paddingHorizontal: 22, paddingTop: 40, gap: 16 },
  h: { fontFamily: font.heading, fontSize: 18, color: colors.white, textAlign: 'center' },
  p: { fontFamily: font.regular, fontSize: 13.5, color: colors.camText, textAlign: 'center' },
  steps: { flexDirection: 'row', gap: 6 },
  prompt: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  stepBar: { width: 30, height: 5, borderRadius: 3, backgroundColor: '#3b4643' },
  oval: {
    width: 230,
    height: 296,
    borderRadius: 150,
    borderWidth: 4,
    borderColor: colors.greenOnDark,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#222b29',
  },
  busy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(15,17,17,0.45)', alignItems: 'center', justifyContent: 'center' },
  gps: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#1f2a27', borderRadius: 99, paddingHorizontal: 12, paddingVertical: 6 },
  gpsText: { fontFamily: font.medium, fontSize: 12, color: '#c9f0da' },
  cancel: { marginTop: 'auto', marginBottom: 16, borderWidth: 1, borderColor: '#4a5753', borderRadius: 12, paddingHorizontal: 22, paddingVertical: 10 },
  cancelText: { fontFamily: font.bold, color: colors.white },
  result: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md },
  tick: { width: 84, height: 84, borderRadius: 42, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' },
}));

/**
 * Clocking in follows the "Clock-in (face check)" switch (Developer head). Setting up a
 * face (purpose=enrol) does not: it records no attendance.
 */
export default function FaceCheck() {
  const { purpose } = useLocalSearchParams<{ purpose?: string }>();
  if (purpose === 'enrol') return <FaceCheckContent />;
  return <FeatureScreen feature="clock-in" name="Clock-in"><FaceCheckContent /></FeatureScreen>;
}
