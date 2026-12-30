/**
 * One-to-one voice and video calls on the phone — the same calls as the
 * website's staff panel, so a phone can call a browser and the other way round.
 *
 * Ported from Front-end/web/src/components/calls/CallProvider.tsx and kept in
 * step with it: the server (Back-end services/chatCallService.js) owns the
 * call; this follows its events on the live chat stream (live/callEvents.ts),
 * runs the WebRTC connection (calls/engine.ts) and holds the camera, microphone
 * and call audio (calls/media.ts). Differences from the web:
 *  - no screen sharing; instead a loudspeaker switch and a camera flip;
 *  - the live stream is kept open in the background while a call rings or
 *    runs (a call's setup only travels on it);
 *  - the app coming back to the front looks for a call that rang meanwhile
 *    (the "someone is calling" push brings it back);
 *  - where the native call code is missing (Expo Go, web preview) nothing
 *    rings here and the call buttons explain why.
 *
 * On Android from 1.9.0 the native pieces (./nativeCalls.ts) ring a closed or
 * locked phone and keep a call alive in the background; on older installs they
 * are absent and nothing here changes. A call answered on a locked phone draws
 * ONLY the call: the app's screens are not even mounted until it is unlocked.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, http } from '../api';
import type { Channel } from '../api/types';
import { setInCall } from '../settings/sounds';
import { onCallEvent, onStreamConnect, setCallKeepAlive, streamReady } from '../live/callEvents';
import { keys } from '../state/keys';
import { IDLE, NEVER_CONNECTED_NOTICE, callReducer, phoneDeviceId } from './callState';
import type { CallMedia, CallPeer, CallUiState, ServerCall } from './callState';
import { CallEngine, type SignalKind } from './engine';
import * as media from './media';
import { CallScreen } from './CallScreen';
import {
  beatNativeCall, endNativeCall, hasNativeCalls, leaveLock, onNativeCall, showNativeCall, stopNativeRing, takeNativeAnswer, useOverLock,
} from './nativeCalls';
import { colors, font } from '../theme';
import { Text } from '../ui/selectable';
import { pendingCallAction } from '../push/callAction';
import { clearCallNotifications } from '../push/push';

interface StartResponse { call: ServerCall; iceServers: RTCIceServer[]; joined?: boolean }
interface LiveResponse { call: ServerCall | null; peer?: { id: string; name: string } | null; iceServers: RTCIceServer[] }

export interface CallApi {
  state: CallUiState;
  /** This build can make calls (not Expo Go / web preview). */
  supported: boolean;
  busy: boolean;
  /** Answer was pressed and the call is being set up (1.9.0 on; always false on older installs). */
  answering: boolean;
  /** Showing above the lock screen: nothing but the call may be reachable. */
  overLock: boolean;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
  speaker: boolean;
  start: (channelId: string, media: CallMedia) => Promise<void>;
  answer: () => Promise<void>;
  decline: () => Promise<void>;
  hangUp: () => Promise<void>;
  rejoin: () => Promise<void>;
  dismiss: () => void;
  toggleMute: () => void;
  toggleCamera: () => void;
  toggleSpeaker: () => void;
  flipCamera: () => void;
  minimise: (on: boolean) => void;
}

const CallContext = createContext<CallApi | null>(null);

/** The call controls, or null while signed out (then nothing offers a call). */
export function useCalls(): CallApi | null {
  return useContext(CallContext);
}

const post = <T,>(path: string, body: unknown = {}) => http.post<T>(`/chat${path}`, body);

/** How long an answer from outside the app waits for the live stream before trying anyway. */
const STREAM_WAIT_MS = 12_000;
const IN_CALL = new Set(['outgoing', 'connecting', 'connected', 'reconnecting']);
/** Ringing or in a call: the live stream must stay open, even in the background. */
const KEEP_ALIVE = new Set(['incoming', 'outgoing', 'connecting', 'connected', 'reconnecting']);

const stopStream = (s: MediaStream | null) => s?.getTracks().forEach((t) => t.stop());
const messageOf = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

/**
 * Always mounted (so signing in does not rebuild the navigator); does nothing
 * while `meId` is null. Signing out, or switching to another account, ends
 * whatever call this phone was in.
 */
export function CallProvider({ meId: me, children }: { meId: string | null; children: ReactNode }) {
  const meId = me ?? '';
  const qc = useQueryClient();
  const supported = media.callsSupported();
  const [state, dispatch] = useReducer(callReducer, IDLE);
  const [localStream, setLocal] = useState<MediaStream | null>(null);
  const [remoteStream, setRemote] = useState<MediaStream | null>(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [speaker, setSpeakerOn] = useState(false);
  const [answering, setAnswering] = useState(false);
  const overLock = useOverLock();

  const device = phoneDeviceId();
  const stateRef = useRef(state);
  // Handlers read the latest state through this (updated as soon as a render commits).
  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);
  const engineRef = useRef<CallEngine | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const iceRef = useRef<RTCIceServer[]>([]);
  const pendingRef = useRef<{ callId: string; kind: SignalKind; data: unknown }[]>([]);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped by every connect and teardown, so a stale connect never starts an engine.
  const connectGen = useRef(0);
  // A start / answer / rejoin in flight: a second tap during the permission prompt is ignored.
  const acting = useRef(false);
  // Why the call ended, when this phone knows better than the server's end reason.
  const endNoticeRef = useRef<string | null>(null);

  const peerFor = useCallback(
    (channelId: string, peerId: string, name?: string): CallPeer => {
      const ch = qc.getQueryData<Channel[]>(keys.channels)?.find((c) => c.id === channelId);
      return { id: peerId, name: name || ch?.partner?.name || ch?.name || 'Your colleague', avatarUrl: ch?.partner?.avatarUrl ?? undefined };
    },
    [qc],
  );

  const releaseMedia = useCallback(() => {
    connectGen.current += 1;
    engineRef.current?.close();
    engineRef.current = null;
    stopStream(localRef.current);
    localRef.current = null;
    pendingRef.current = [];
    media.stopCallAudio();
    setLocal(null);
    setRemote(null);
    setMuted(false);
    setCameraOff(false);
    setSpeakerOn(false);
  }, []);

  const scheduleReset = useCallback(() => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => dispatch({ type: 'reset' }), 3500);
  }, []);

  const refreshHistory = useCallback(() => void qc.invalidateQueries({ queryKey: keys.calls }), [qc]);

  const finish = useCallback(
    (call: ServerCall) => {
      releaseMedia();
      dispatch({ type: 'ended', call, meId, notice: endNoticeRef.current ?? undefined });
      endNoticeRef.current = null;
      scheduleReset();
      refreshHistory();
    },
    [meId, releaseMedia, scheduleReset, refreshHistory],
  );

  const hangUpRef = useRef<() => Promise<void>>(async () => {});

  const connect = useCallback(
    (call: ServerCall) => {
      if (!localRef.current) return;
      engineRef.current?.close();
      engineRef.current = null;
      setRemote(null);
      media.stopRingback();
      const callId = call.id;
      connectGen.current += 1;
      const engine = new CallEngine({
        iceServers: iceRef.current,
        initiator: call.callerId === meId,
        localStream: localRef.current,
        createPeer: media.createPeer,
        newStream: media.newStream,
        sendSignal: async (kind, data) => {
          await post(`/calls/${callId}/signal`, { deviceId: device, kind, data });
        },
        onRemoteStream: (s) => setRemote(s),
        onState: (s) => {
          if (s === 'failed') {
            if (!engine.everConnected) endNoticeRef.current = NEVER_CONNECTED_NOTICE;
            void hangUpRef.current();
          } else if (s !== 'closed') {
            dispatch({ type: 'engine', state: s });
          }
        },
      });
      engineRef.current = engine;
      // Signals that arrived before this connection existed.
      const waiting = pendingRef.current.filter((p) => p.callId === callId);
      pendingRef.current = [];
      for (const p of waiting) void engine.handleSignal(p.kind, p.data).catch((err) => console.warn('[call] signal', err));
    },
    [meId, device],
  );

  const takeMedia = useCallback(async (m: CallMedia) => {
    const stream = await media.getMedia(m);
    localRef.current = stream;
    setLocal(stream);
    setSpeakerOn(m === 'video');
    return stream;
  }, []);

  // ── actions ────────────────────────────────────────────────────────────

  const start = useCallback(
    async (channelId: string, m: CallMedia) => {
      if (!meId || acting.current || IN_CALL.has(stateRef.current.phase) || stateRef.current.phase === 'incoming') return;
      if (!supported) {
        dispatch({ type: 'error', notice: media.CALLS_UNSUPPORTED_MESSAGE });
        scheduleReset();
        return;
      }
      acting.current = true;
      if (resetTimer.current) clearTimeout(resetTimer.current);
      try {
        await takeMedia(m);
        const res = await post<StartResponse>(`/channels/${channelId}/calls`, { media: m, deviceId: device });
        iceRef.current = res.iceServers || [];
        const peerId = res.call.callerId === meId ? res.call.calleeId : res.call.callerId;
        dispatch({ type: 'outgoing', call: res.call, peer: peerFor(channelId, peerId) });
        if (res.call.status === 'active') {
          // They were calling me at the same moment: we're connected now.
          dispatch({ type: 'joined', call: res.call });
          media.startCallAudio(res.call.media, false);
          connect(res.call);
        } else {
          media.startCallAudio(res.call.media, true);
        }
      } catch (err) {
        releaseMedia();
        dispatch({ type: 'error', notice: messageOf(err, 'Could not start the call') });
        scheduleReset();
      } finally {
        acting.current = false;
      }
    },
    [supported, meId, device, takeMedia, peerFor, connect, releaseMedia, scheduleReset],
  );

  const answer = useCallback(async () => {
    const { call } = stateRef.current;
    if (!call || acting.current || stateRef.current.phase !== 'incoming') return;
    acting.current = true;
    if (hasNativeCalls) void Promise.resolve().then(() => setAnswering(acting.current));
    media.stopIncomingRing();
    try {
      await takeMedia(call.media);
      if (hasNativeCalls) {
        // Answered from a closed app: "answered" goes out only when the caller's offer can reach us.
        await streamReady(STREAM_WAIT_MS);
        if (stateRef.current.phase !== 'incoming' || stateRef.current.call?.id !== call.id) {
          releaseMedia(); // they gave up while we waited
          return;
        }
      }
      const res = await post<StartResponse>(`/calls/${call.id}/answer`, { deviceId: device });
      iceRef.current = res.iceServers || [];
      dispatch({ type: 'answered', call: res.call, meId, deviceId: device });
      media.startCallAudio(res.call.media, false);
      connect(res.call);
    } catch (err) {
      releaseMedia();
      dispatch({ type: 'error', notice: messageOf(err, 'Could not answer the call') });
      scheduleReset();
    } finally {
      acting.current = false;
      setAnswering(false);
    }
  }, [meId, device, takeMedia, connect, releaseMedia, scheduleReset]);

  const decline = useCallback(async () => {
    const { call } = stateRef.current;
    media.stopIncomingRing();
    dispatch({ type: 'reset' });
    if (call) await post(`/calls/${call.id}/decline`).catch(() => {});
    refreshHistory();
  }, [refreshHistory]);

  const hangUp = useCallback(async () => {
    const { call } = stateRef.current;
    releaseMedia();
    if (!call) {
      dispatch({ type: 'reset' });
      return;
    }
    try {
      await post(`/calls/${call.id}/hangup`);
    } catch {
      // The server's sweep ends it if this never arrives.
    }
    // The server's "ended" event normally lands first; this covers a lost stream.
    setTimeout(() => {
      if (stateRef.current.call?.id === call.id && stateRef.current.phase !== 'ended') {
        dispatch({
          type: 'ended',
          call: { ...call, status: 'ended', endReason: call.answeredAt ? 'completed' : 'cancelled' },
          meId,
          notice: endNoticeRef.current ?? undefined,
        });
        endNoticeRef.current = null;
        scheduleReset();
        refreshHistory();
      }
    }, 1500);
  }, [meId, releaseMedia, scheduleReset, refreshHistory]);
  useLayoutEffect(() => {
    hangUpRef.current = hangUp;
  }, [hangUp]);

  const rejoin = useCallback(async () => {
    const { call } = stateRef.current;
    if (!call || acting.current || stateRef.current.phase !== 'rejoin') return;
    acting.current = true;
    try {
      await takeMedia(call.media);
      const res = await post<StartResponse>(`/channels/${call.channelId}/calls`, { media: call.media, deviceId: device });
      iceRef.current = res.iceServers || [];
      if (res.call.status === 'active') {
        dispatch({ type: 'joined', call: res.call });
        media.startCallAudio(res.call.media, false);
        connect(res.call);
      } else {
        dispatch({ type: 'outgoing', call: res.call, peer: stateRef.current.peer ?? peerFor(call.channelId, call.calleeId) });
        media.startCallAudio(res.call.media, true);
      }
    } catch (err) {
      releaseMedia();
      dispatch({ type: 'error', notice: messageOf(err, 'Could not rejoin the call') });
      scheduleReset();
    } finally {
      acting.current = false;
    }
  }, [device, takeMedia, connect, peerFor, releaseMedia, scheduleReset]);

  const dismiss = useCallback(() => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
    dispatch({ type: 'reset' });
  }, []);

  // Mute and camera-off switch the track off (no renegotiation), exactly like the web.
  const toggleMute = useCallback(() => {
    const tracks = localRef.current?.getAudioTracks() ?? [];
    const next = !tracks.some((t) => !t.enabled);
    tracks.forEach((t) => {
      t.enabled = !next;
    });
    setMuted(next);
  }, []);

  const toggleCamera = useCallback(() => {
    const tracks = localRef.current?.getVideoTracks() ?? [];
    if (!tracks.length) return;
    const next = !tracks.some((t) => !t.enabled);
    tracks.forEach((t) => {
      t.enabled = !next;
    });
    setCameraOff(next);
  }, []);

  const toggleSpeaker = useCallback(() => {
    setSpeakerOn((on) => {
      media.setSpeaker(!on);
      return !on;
    });
  }, []);

  const flipCamera = useCallback(() => media.flipCamera(localRef.current), []);
  const minimise = useCallback((on: boolean) => dispatch({ type: 'minimise', on }), []);

  // ── live events ────────────────────────────────────────────────────────

  const onEvent = useCallback(
    (raw: unknown) => {
      const e = raw as {
        type?: string; call?: ServerCall; caller?: { name?: string }; callId?: string; toDevice?: string;
        kind?: SignalKind; data?: unknown; side?: 'caller' | 'callee';
      };
      if (!e?.type?.startsWith('call.') || !supported || !meId) return;
      const cur = stateRef.current;

      if (e.type === 'call.signal') {
        if (e.toDevice !== device || !e.callId || !e.kind) return;
        if (engineRef.current && cur.call?.id === e.callId) {
          void engineRef.current.handleSignal(e.kind, e.data).catch((err) => console.warn('[call] signal', err));
        } else {
          pendingRef.current.push({ callId: e.callId, kind: e.kind, data: e.data });
        }
        return;
      }
      const call = e.call;
      if (!call) return;

      if (e.type === 'call.ring') {
        if (call.calleeId === meId && (cur.phase === 'idle' || cur.phase === 'ended')) {
          if (resetTimer.current) clearTimeout(resetTimer.current);
          dispatch({ type: 'incoming', call, peer: peerFor(call.channelId, call.callerId, e.caller?.name) });
          media.startIncomingRing();
        }
        return;
      }
      if (cur.call?.id !== call.id) return;

      if (e.type === 'call.answered') {
        media.stopIncomingRing();
        if (call.callerId === meId && call.callerDevice === device) {
          dispatch({ type: 'answered', call, meId, deviceId: device });
          connect(call);
        } else if (call.calleeId === meId && call.calleeDevice !== device) {
          dispatch({ type: 'answered', call, meId, deviceId: device }); // answered on another device → stop ringing
        }
      } else if (e.type === 'call.rejoined') {
        const mySide = call.callerId === meId ? 'caller' : 'callee';
        // The other person reloaded / reopened: connect again with their new device.
        if (e.side !== mySide && engineRef.current) connect(call);
        // I took the call over on another device: this phone lets go.
        if (e.side === mySide && call[`${mySide}Device`] !== device) {
          releaseMedia();
          dispatch({ type: 'reset' });
        }
      } else if (e.type === 'call.ended') {
        finish(call);
      }
    },
    [supported, meId, device, peerFor, connect, finish, releaseMedia],
  );

  // A call already ringing or going on when the app opened — or one that rang
  // while the stream was closed (app in the background, Wi-Fi change, deploy).
  const pickUpLiveCall = useCallback(
    (isCancelled: () => boolean = () => false) => {
      if (!supported || !meId) return;
      http
        .get<LiveResponse>('/chat/calls/live')
        .then((res) => {
          if (isCancelled() || !res.call || stateRef.current.phase !== 'idle') return;
          const c = res.call;
          const peerId = c.callerId === meId ? c.calleeId : c.callerId;
          const peer = peerFor(c.channelId, peerId, res.peer?.name);
          iceRef.current = res.iceServers || [];
          if (c.status === 'ringing' && c.calleeId === meId) {
            dispatch({ type: 'incoming', call: c, peer });
            // Already answered outside the app: go straight to it, without a burst of ringtone.
            if (!hasNativeCalls || !pendingCallAction.has(c.id, 'answer')) media.startIncomingRing();
          } else {
            dispatch({ type: 'rejoin', call: c, peer });
          }
        })
        .catch(() => {});
    },
    [supported, meId, peerFor],
  );

  /**
   * Is the call on this ring / "you're in a call" card still going? Asked after
   * a gap in the live feed (its "ended" event may have been missed) and when a
   * ring has run past its time. If it is over the card comes down — otherwise it
   * would sit there, block every call button, and "Rejoin" would ring afresh.
   */
  const recheckLive = useCallback(() => {
    const shown = stateRef.current;
    if (shown.phase !== 'incoming' && shown.phase !== 'rejoin') return;
    http
      .get<LiveResponse>('/chat/calls/live')
      .then((res) => {
        const now = stateRef.current;
        if ((now.phase !== 'incoming' && now.phase !== 'rejoin') || now.call?.id !== shown.call?.id) return;
        const liveId = res.call?.id ?? null;
        // A ring that was answered on another device is no longer a ring here.
        const stillRinging = now.phase !== 'incoming' || res.call?.status === 'ringing';
        if (liveId === now.call?.id && stillRinging) return;
        if (now.phase === 'incoming') media.stopIncomingRing();
        dispatch({ type: 'live', callId: stillRinging ? liveId : null });
        refreshHistory();
        pickUpLiveCall();
      })
      .catch(() => {}); // offline: the next reconnect asks again
  }, [pickUpLiveCall, refreshHistory]);

  // A ring never outlives its time, even if the "ended" event never arrives.
  const ringingId = state.phase === 'incoming' ? state.call?.id : null;
  const ringUntil = state.phase === 'incoming' ? state.call?.ringUntil : null;
  useEffect(() => {
    if (!ringingId || !ringUntil) return undefined;
    const left = new Date(ringUntil).getTime() - Date.now();
    // The server decides (phone clocks drift): ask a little after the ring should be over.
    const t = setTimeout(recheckLive, Math.min(Math.max(left, 0) + 4000, 120_000));
    return () => clearTimeout(t);
  }, [ringingId, ringUntil, recheckLive]);

  // Ringing on screen: the "is calling you" notification comes down (its ringtone
  // would play over ours), and an Answer / Decline pressed on it is carried out —
  // whether it was pressed before the ring reached the screen (a cold start) or
  // after (the app was open, and the press came from the shade or lock screen).
  const [callPresses, setCallPresses] = useState(0);
  useEffect(() => pendingCallAction.subscribe(() => setCallPresses((n) => n + 1)), []);
  useEffect(() => {
    if (!ringingId) return;
    void clearCallNotifications();
    stopNativeRing(ringingId);
    const pressed = pendingCallAction.take(ringingId);
    if (pressed === 'answer') void answer();
    else if (pressed === 'decline') void decline();
  }, [ringingId, answer, decline, callPresses]);

  useEffect(() => onCallEvent(onEvent), [onEvent]);

  // Every stream (re)connect: idle → look for a ring we missed (this is also how
  // tapping a "calling you" notification shows the incoming call); mid-setup →
  // exchange connection details afresh, since signals sent in the gap are gone.
  useEffect(
    () =>
      onStreamConnect(() => {
        const phase = stateRef.current.phase;
        if (phase === 'idle') pickUpLiveCall();
        else if (phase === 'incoming' || phase === 'rejoin') recheckLive();
        else if (phase === 'connecting' || phase === 'reconnecting') engineRef.current?.restartIce();
        refreshHistory();
      }),
    [pickUpLiveCall, recheckLive, refreshHistory],
  );

  useEffect(() => {
    let off = false;
    pickUpLiveCall(() => off);
    return () => {
      off = true;
    };
  }, [pickUpLiveCall]);

  // The native ring: a call for an app already open, or Answer pressed outside it.
  useEffect(() => {
    if (!hasNativeCalls || !meId) return undefined;
    const answered = () => {
      const id = takeNativeAnswer();
      if (!id) return;
      pendingCallAction.set(id, 'answer');
      pickUpLiveCall();
    };
    answered(); // pressed before this app had started
    const offs = [
      onNativeCall('answer', answered),
      onNativeCall('ring', () => pickUpLiveCall()),
      onNativeCall('hangup', () => void hangUpRef.current()),
    ];
    return () => offs.forEach((off) => off());
  }, [meId, pickUpLiveCall]);

  // Keep the live stream open while ringing or in a call.
  const keepAlive = KEEP_ALIVE.has(state.phase);
  useEffect(() => {
    setCallKeepAlive(keepAlive);
  }, [keepAlive]);

  // Heartbeat while in a call; also notices an end this phone never heard about.
  const inCall = IN_CALL.has(state.phase);
  const callId = state.call?.id;
  useEffect(() => {
    if (!inCall || !callId) return undefined;
    const beat = setInterval(() => {
      beatNativeCall();
      post<{ call: ServerCall }>(`/calls/${callId}/heartbeat`, { deviceId: device })
        .then((res) => {
          if (res.call?.status === 'ended') finish(res.call);
        })
        .catch((err: unknown) => {
          if (err instanceof ApiError && err.code === 'OTHER_DEVICE') {
            releaseMedia();
            dispatch({ type: 'reset' });
          }
        });
    }, 10_000);
    return () => clearInterval(beat);
  }, [inCall, callId, device, finish, releaseMedia]);

  // "Call in progress" on the phone, from the moment the microphone is on until it
  // is off: this is what lets the call go on with the screen off.
  const onCall = inCall && !!localStream;
  const peerName = state.peer?.name ?? '';
  const isVideo = state.call?.media === 'video';
  const connected = state.phase === 'connected' || state.phase === 'reconnecting';
  const connectedAt = useRef<number | null>(null);
  useEffect(() => {
    if (!hasNativeCalls || !onCall) return;
    if (connected) connectedAt.current ??= Date.now();
    showNativeCall(peerName, isVideo, connectedAt.current);
  }, [onCall, connected, peerName, isVideo]);
  useEffect(() => {
    if (!hasNativeCalls || !onCall) return undefined;
    return () => {
      connectedAt.current = null;
      endNativeCall();
    };
  }, [onCall]);

  // Out of sight, my camera rests (the voice carries on), and comes back with the app.
  useEffect(() => {
    if (!hasNativeCalls || !onCall || !isVideo) return undefined;
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'inactive') return;
      localRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = st === 'active' && !cameraOff;
      });
    });
    return () => sub.remove();
  }, [onCall, isVideo, cameraOff]);

  // Above the lock screen only for as long as the call: then back behind it.
  useEffect(() => {
    if (!overLock || (state.phase !== 'ended' && state.phase !== 'idle')) return undefined;
    const t = setTimeout(leaveLock, state.phase === 'ended' ? 1500 : 15_000);
    return () => clearTimeout(t);
  }, [overLock, state.phase]);

  // Signing out / switching account (meId changes) or unmounting ends whatever call this phone was in.
  useEffect(
    () => () => {
      connectGen.current += 1;
      if (resetTimer.current) clearTimeout(resetTimer.current);
      const { call, phase } = stateRef.current;
      if (call && IN_CALL.has(phase)) void post(`/calls/${call.id}/hangup`).catch(() => {});
      if (call && phase === 'incoming') media.stopIncomingRing();
      engineRef.current?.close();
      engineRef.current = null;
      stopStream(localRef.current);
      localRef.current = null;
      pendingRef.current = [];
      media.stopCallAudio();
      setCallKeepAlive(false);
      dispatch({ type: 'reset' });
    },
    [meId],
  );

  // The app's own sounds stay quiet while a call rings or is live.
  const callBusy = state.phase !== 'idle' && state.phase !== 'ended';
  useEffect(() => setInCall(callBusy), [callBusy]);

  const value = useMemo<CallApi>(
    () => ({
      state,
      supported,
      busy: state.phase !== 'idle' && state.phase !== 'ended',
      answering,
      overLock,
      localStream,
      remoteStream,
      muted,
      cameraOff,
      speaker,
      start,
      answer,
      decline,
      hangUp,
      rejoin,
      dismiss,
      toggleMute,
      toggleCamera,
      toggleSpeaker,
      flipCamera,
      minimise,
    }),
    [state, supported, answering, overLock, localStream, remoteStream, muted, cameraOff, speaker, start, answer, decline, hangUp, rejoin, dismiss, toggleMute, toggleCamera, toggleSpeaker, flipCamera, minimise],
  );

  return (
    <CallContext.Provider value={meId ? value : null}>
      {overLock ? <LockCover waiting={state.phase === 'idle'} /> : children}
      {meId && state.phase !== 'idle' ? <CallScreen /> : null}
    </CallContext.Provider>
  );
}

/** Behind a call answered on a locked phone, in place of the app's screens. */
function LockCover({ waiting }: { waiting: boolean }) {
  return (
    <View style={styles.cover}>
      {waiting ? <Text style={styles.coverText}>Connecting…</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  cover: { ...StyleSheet.absoluteFill, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
  coverText: { fontFamily: font.medium, fontSize: 16, color: colors.muted },
});
