/**
 * The phone's native call pieces: camera and microphone, the WebRTC peer
 * connection, the video view, and the call audio (earpiece / speaker,
 * ringtone, ringback) — react-native-webrtc and react-native-incall-manager.
 *
 * Both are native code that Expo Go and the web preview do not carry, and
 * react-native-webrtc throws the moment it is imported without it. So they are
 * required lazily, only after `callsSupported()` says the binary has them; in
 * Expo Go the app still opens and the call buttons explain that calls need the
 * full app instead of crashing (see lib/nativeModule.ts for the same idea).
 */
import { NativeModules, Platform } from 'react-native';
import type { ComponentType } from 'react';
import type { CallMedia } from './callState';

type WebRtc = typeof import('react-native-webrtc');
type InCall = typeof import('react-native-incall-manager').default;

let webrtc: WebRtc | null | undefined;
let incall: InCall | null | undefined;

/** Does this app build carry the native call code? (Not Expo Go, not the web preview.) */
export function callsSupported(): boolean {
  return Platform.OS !== 'web' && NativeModules.WebRTCModule != null;
}

export const CALLS_UNSUPPORTED_MESSAGE =
  'Calls need the full RV Chat app. This test version cannot make or take calls — you can still call from the website.';

function rtc(): WebRtc {
  if (webrtc === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      webrtc = callsSupported() ? (require('react-native-webrtc') as WebRtc) : null;
    } catch {
      webrtc = null;
    }
  }
  if (!webrtc) throw new Error(CALLS_UNSUPPORTED_MESSAGE);
  return webrtc;
}

function audio(): InCall | null {
  if (incall === undefined) {
    try {
      incall =
        Platform.OS !== 'web' && NativeModules.InCallManager != null
          ? // eslint-disable-next-line @typescript-eslint/no-require-imports
            (require('react-native-incall-manager') as { default: InCall }).default
          : null;
    } catch {
      incall = null;
    }
  }
  return incall;
}

/** Never let a sound or speaker call break the call itself. */
function safely(fn: (m: InCall) => void) {
  const m = audio();
  if (!m) return;
  try {
    fn(m);
  } catch (err) {
    console.warn('[call] audio', err);
  }
}

/** Camera and microphone. Falls back to voice only when the camera cannot start. */
export async function getMedia(media: CallMedia): Promise<MediaStream> {
  const { mediaDevices } = rtc();
  // The native WebRTC audio pipeline applies echo cancellation, noise suppression and gain control by default.
  const audioC = true;
  const asStream = (s: unknown) => s as MediaStream;
  try {
    return asStream(
      await mediaDevices.getUserMedia({
        audio: audioC,
        video: media === 'video' ? { facingMode: 'user', width: 1280, height: 720, frameRate: 30 } : false,
      }),
    );
  } catch (err) {
    const name = (err as { name?: string; message?: string })?.name ?? '';
    const msg = String((err as { message?: string })?.message ?? '');
    if (/NotAllowed|Permission|denied/i.test(`${name} ${msg}`)) {
      throw new Error(
        media === 'video'
          ? 'Allow the camera and microphone for RV Chat in your phone settings, then try again.'
          : 'Allow the microphone for RV Chat in your phone settings, then try again.',
      );
    }
    if (media === 'video') {
      try {
        return asStream(await mediaDevices.getUserMedia({ audio: audioC, video: false }));
      } catch {
        // fall through to the plain message
      }
    }
    throw new Error('Could not start your microphone or camera.');
  }
}

export function createPeer(config: RTCConfiguration): RTCPeerConnection {
  const { RTCPeerConnection } = rtc();
  return new RTCPeerConnection(config as never) as unknown as RTCPeerConnection;
}

export function newStream(): MediaStream {
  const { MediaStream } = rtc();
  return new MediaStream() as unknown as MediaStream;
}

/** Front ↔ back camera, without renegotiating. */
export function flipCamera(stream: MediaStream | null): void {
  const track = stream?.getVideoTracks()[0] as unknown as { _switchCamera?: () => void } | undefined;
  try {
    track?._switchCamera?.();
  } catch (err) {
    console.warn('[call] flip camera', err);
  }
}

/** react-native-webrtc's video view (null where calls are not supported). */
export function videoView(): ComponentType<{ streamURL: string; style?: unknown; objectFit?: 'contain' | 'cover'; mirror?: boolean; zOrder?: number }> | null {
  try {
    return rtc().RTCView as never;
  } catch {
    return null;
  }
}

/**
 * Their picture, only if they send one. On a video call a phone whose camera
 * could not start sends sound alone; a video view with nothing to show left a
 * black strip over the top of the app after the call was minimised (Android).
 */
export const remoteVideoUrl = (stream: MediaStream | null): string | null =>
  stream && stream.getVideoTracks().length > 0 ? streamUrl(stream) : null;

/** The URL RTCView plays a stream from. */
export function streamUrl(stream: MediaStream | null): string | null {
  const s = stream as unknown as { toURL?: () => string } | null;
  try {
    return s?.toURL?.() ?? null;
  } catch {
    return null;
  }
}

// ── call audio ────────────────────────────────────────────────────────────

/** Someone is calling: the phone's own ringtone, with vibration. */
export function startIncomingRing(): void {
  safely((m) => m.startRingtone('_DEFAULT_', [0, 800, 1200], 'playback', 45));
}

export function stopIncomingRing(): void {
  safely((m) => m.stopRingtone());
}

/**
 * Open the phone's call audio for this call: earpiece for voice, loudspeaker
 * for video (like WhatsApp), the screen goes dark against the ear on voice
 * calls, and — while I am the one ringing — the "ringing" tone.
 */
export function startCallAudio(media: CallMedia, ringback: boolean): void {
  safely((m) => {
    m.start({ media, auto: true, ...(ringback ? { ringback: '_DTMF_' } : {}) });
    m.setKeepScreenOn(true);
    m.setForceSpeakerphoneOn(media === 'video');
  });
}

export function stopRingback(): void {
  safely((m) => m.stopRingback());
}

export function setSpeaker(on: boolean): void {
  safely((m) => m.setForceSpeakerphoneOn(on));
}

export function stopCallAudio(): void {
  safely((m) => {
    m.stopRingtone();
    m.stopRingback();
    m.setKeepScreenOn(false);
    m.stop();
  });
}
