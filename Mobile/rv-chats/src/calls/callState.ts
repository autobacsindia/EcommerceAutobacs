/**
 * What the call UI is showing, as a pure reducer so every transition is
 * testable without a browser. The server is the authority on the call itself
 * (services/chatCallService.js): this only follows its events.
 *
 * Ported from the website (Front-end/web/src/lib/calls/callState.ts) — keep the
 * two in step, so a phone and a browser agree on what a call is doing.
 */

export type CallMedia = 'audio' | 'video';
export type CallEndReason = 'completed' | 'declined' | 'missed' | 'cancelled' | 'failed';

export interface ServerCall {
  id: string;
  channelId: string;
  callerId: string;
  calleeId: string;
  callerDevice: string | null;
  calleeDevice: string | null;
  media: CallMedia;
  status: 'ringing' | 'active' | 'ended';
  ringUntil: string;
  answeredAt: string | null;
  endedAt: string | null;
  endReason: CallEndReason | null;
}

export interface CallPeer { id: string; name: string; avatarUrl?: string }

export type CallPhase =
  | 'idle'
  | 'outgoing'     // I rang; waiting for an answer
  | 'incoming'     // ringing here
  | 'connecting'   // answered; browsers connecting
  | 'connected'
  | 'reconnecting'
  | 'rejoin'       // a call of mine is live but not in this tab (after a reload)
  | 'ended';

export interface CallUiState {
  phase: CallPhase;
  call: ServerCall | null;
  peer: CallPeer | null;
  /** Shown on the 'ended' screen, or why a start failed. */
  notice: string | null;
  minimised: boolean;
}

export const IDLE: CallUiState = { phase: 'idle', call: null, peer: null, notice: null, minimised: false };

export type CallAction =
  | { type: 'outgoing'; call: ServerCall; peer: CallPeer }
  | { type: 'incoming'; call: ServerCall; peer: CallPeer }
  | { type: 'answered'; call: ServerCall; meId: string; deviceId: string }
  | { type: 'engine'; state: 'connecting' | 'connected' | 'reconnecting' }
  | { type: 'rejoin'; call: ServerCall; peer: CallPeer }
  | { type: 'joined'; call: ServerCall }
  | { type: 'ended'; call: ServerCall; meId: string; notice?: string }
  | { type: 'error'; notice: string }
  | { type: 'minimise'; on: boolean }
  /** What the server says is live for me right now (null = nothing), asked after a gap in the live feed. */
  | { type: 'live'; callId: string | null }
  | { type: 'reset' };

/** Words for the end of a call, from where I sit. */
export function endNotice(call: Pick<ServerCall, 'endReason' | 'callerId'>, meId: string, peerName: string): string {
  const iCalled = call.callerId === meId;
  switch (call.endReason) {
    case 'declined': return iCalled ? `${peerName} declined the call` : 'Call declined';
    case 'missed': return iCalled ? `${peerName} didn't answer` : `Missed call from ${peerName}`;
    case 'cancelled': return iCalled ? 'Call cancelled' : `Missed call from ${peerName}`;
    case 'failed': return 'Call ended — the connection was lost';
    default: return 'Call ended';
  }
}

export function callReducer(state: CallUiState, action: CallAction): CallUiState {
  switch (action.type) {
    case 'outgoing':
      return { ...IDLE, phase: 'outgoing', call: action.call, peer: action.peer };
    case 'incoming':
      // Already busy in this tab: the server would say busy anyway; never replace a live call.
      if (state.phase !== 'idle' && state.phase !== 'ended') return state;
      return { ...IDLE, phase: 'incoming', call: action.call, peer: action.peer };
    case 'answered': {
      if (!state.call || state.call.id !== action.call.id) return state;
      const iAmCallee = action.call.calleeId === action.meId;
      // I'm the callee and another of my tabs/devices answered: stop ringing here.
      if (iAmCallee && action.call.calleeDevice !== action.deviceId) return IDLE;
      return { ...state, phase: 'connecting', call: action.call };
    }
    case 'joined':
      return state.call && state.call.id === action.call.id ? { ...state, phase: 'connecting', call: action.call } : state;
    case 'engine':
      if (!['connecting', 'connected', 'reconnecting'].includes(state.phase)) return state;
      return { ...state, phase: action.state };
    case 'rejoin':
      if (state.phase !== 'idle' && state.phase !== 'ended') return state;
      return { ...IDLE, phase: 'rejoin', call: action.call, peer: action.peer };
    case 'ended':
      if (!state.call || state.call.id !== action.call.id) return state;
      return { ...state, phase: 'ended', call: action.call, minimised: false, notice: action.notice ?? endNotice(action.call, action.meId, state.peer?.name || 'They') };
    case 'error':
      return { ...IDLE, phase: 'ended', notice: action.notice };
    case 'minimise':
      return { ...state, minimised: action.on };
    case 'live':
      // A ring or a "you're in a call" card whose call ended while the feed was closed: take it down.
      // A call this phone is actually in is never touched here (its own events end it).
      if (state.phase !== 'incoming' && state.phase !== 'rejoin') return state;
      return state.call && state.call.id === action.callId ? state : IDLE;
    case 'reset':
      return IDLE;
    default:
      return state;
  }
}

/**
 * After asking the server "is this call still on?": should the ring / "you're in
 * a call" card come down? Never while my own answer is on its way: the server may
 * already say "active" because of that answer, and taking the card down then would
 * drop the very call I am joining ("Connecting…" for ever on the other side).
 */
export function cardIsStale(shown: { phase: CallPhase; callId?: string }, live: { id: string; status: string } | null, answering: boolean): boolean {
  if (answering || (shown.phase !== 'incoming' && shown.phase !== 'rejoin')) return false;
  // A ring that was answered on another device is no longer a ring here.
  const stillRinging = shown.phase !== 'incoming' || live?.status === 'ringing';
  return live?.id !== shown.callId || !stillRinging;
}

/** "4:07" / "1:02:09" */
export function formatDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

let deviceId: string | null = null;
/**
 * This phone's id in calls (the server pins a call to one device per person so
 * the other phones/tabs stop ringing). One per app launch: after a restart the
 * call shows "Rejoin", like a reloaded web tab.
 */
export function phoneDeviceId(): string {
  if (!deviceId) {
    const r = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    deviceId = `phone-${r.replace(/[^A-Za-z0-9_-]/g, '')}`.slice(0, 64);
  }
  return deviceId;
}

/** Shown when a call was answered but the two devices could never connect. */
export const NEVER_CONNECTED_NOTICE = "Couldn't connect the call. One of your networks may be blocking calls — try again, or switch one of you to another Wi-Fi or mobile data.";
