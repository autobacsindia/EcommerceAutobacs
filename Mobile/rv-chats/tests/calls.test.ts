/**
 * Phone-side call pieces that are pure: the device id, the Calls tab's words,
 * history paging, the "someone is calling" push route, and the live-stream
 * call event bus with its background keep-alive switch.
 * (The call engine and call states have their own files, ported with the web's tests.)
 */
import type { CallHistoryItem } from '../src/api/types';
import { phoneDeviceId } from '../src/calls/callState';
import { callLine, mergeCallPages } from '../src/lib/callHistory';
import {
  callKeepAlive, emitCallEvent, emitStreamConnect, emitStreamDrop, isCallEvent, onCallEvent, onKeepAliveChange, onStreamConnect, setCallKeepAlive, streamReady,
} from '../src/live/callEvents';
import { isCallPush, pushTarget } from '../src/push/routes';

const ID = 'a'.repeat(24);

const item = (over: Partial<CallHistoryItem> = {}): CallHistoryItem => ({
  id: 'c1', channelId: ID, media: 'audio', direction: 'outgoing', outcome: 'completed', at: '2026-12-01T10:00:00Z',
  answeredAt: '2026-12-01T10:00:05Z', endedAt: '2026-12-01T10:04:12Z', durationSec: 247, peer: { id: 'p', name: 'Mira' },
  ...over,
});

describe('phoneDeviceId', () => {
  it('is stable for the launch and passes the server pattern', () => {
    const id = phoneDeviceId();
    expect(id).toBe(phoneDeviceId());
    expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(id.startsWith('phone-')).toBe(true);
  });
});

describe('callLine', () => {
  it('a finished outgoing call shows its length', () => {
    expect(callLine(item())).toEqual({ label: 'Outgoing voice call', missed: false, arrow: 'arrow-up', duration: '4:07' });
  });
  it('an unanswered call to me is missed (red), whether it rang out or they hung up first', () => {
    for (const outcome of ['missed', 'cancelled'] as const) {
      expect(callLine(item({ direction: 'incoming', outcome, durationSec: 0, media: 'video' }))).toEqual({
        label: 'Missed video call', missed: true, arrow: 'arrow-down', duration: '',
      });
    }
  });
  it('my own unanswered call is "no answer", never red', () => {
    const l = callLine(item({ outcome: 'missed', durationSec: 0 }));
    expect(l).toMatchObject({ label: 'Voice call · no answer', missed: false });
  });
  it('declined reads from my side', () => {
    expect(callLine(item({ direction: 'incoming', outcome: 'declined', durationSec: 0 })).label).toBe('Declined voice call');
    expect(callLine(item({ outcome: 'declined', durationSec: 0 })).label).toBe('Voice call · declined');
  });
  it('failed and live calls', () => {
    expect(callLine(item({ outcome: 'failed', durationSec: 0 })).label).toBe("Voice call · couldn't connect");
    expect(callLine(item({ outcome: 'ongoing', durationSec: 0 })).label).toBe('Ongoing voice call');
    expect(callLine(item({ outcome: 'ringing', direction: 'incoming', durationSec: 0 })).label).toBe('Ringing voice call');
  });
  it('an hour-long call', () => {
    expect(callLine(item({ durationSec: 3729 })).duration).toBe('1:02:09');
  });
});

describe('mergeCallPages', () => {
  it('keeps order and drops a call repeated across pages (a new call shifted the page)', () => {
    const out = mergeCallPages([{ calls: [item({ id: 'a' }), item({ id: 'b' })] }, { calls: [item({ id: 'b' }), item({ id: 'c' })] }]);
    expect(out.map((c) => c.id)).toEqual(['a', 'b', 'c']);
  });
  it('empty and malformed pages', () => {
    expect(mergeCallPages([])).toEqual([]);
    expect(mergeCallPages([{ calls: [{} as CallHistoryItem, item({ id: 'x' })] }]).map((c) => c.id)).toEqual(['x']);
  });
});

describe('call pushes', () => {
  it('a call push opens the Calls tab', () => {
    const data = { type: 'call', callId: ID, channelId: ID, media: 'video' };
    expect(isCallPush(data)).toBe(true);
    expect(pushTarget(data)).toEqual({ pathname: '/calls', params: { call: ID } });
  });
  it('a malformed call id goes nowhere', () => {
    expect(pushTarget({ type: 'call', callId: '../../evil' })).toBeNull();
    expect(pushTarget({ type: 'call' })).toBeNull();
  });
  it('chat pushes are unchanged', () => {
    expect(isCallPush({ type: 'chat', channelId: ID })).toBe(false);
    expect(pushTarget({ type: 'chat', channelId: ID })).toEqual({ pathname: '/chat/[id]', params: { id: ID } });
  });
});

describe('call event bus', () => {
  it('only call.* events are call events', () => {
    expect(isCallEvent({ type: 'call.ring' })).toBe(true);
    expect(isCallEvent({ type: 'message' })).toBe(false);
    expect(isCallEvent(null)).toBe(false);
    expect(isCallEvent({ type: 5 })).toBe(false);
  });
  it('delivers to every listener; a throwing one does not stop the rest; unsubscribe works', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const got: unknown[] = [];
    const off1 = onCallEvent(() => { throw new Error('boom'); });
    const off2 = onCallEvent((e) => got.push(e));
    emitCallEvent({ type: 'call.ring' });
    off2();
    emitCallEvent({ type: 'call.ended' });
    off1();
    expect(got).toEqual([{ type: 'call.ring' }]);
    warn.mockRestore();
  });
  it('stream connects reach listeners', () => {
    const fn = jest.fn();
    const off = onStreamConnect(fn);
    emitStreamConnect();
    off();
    emitStreamConnect();
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('an answer can wait for the stream, but not for ever', async () => {
    jest.useFakeTimers();
    emitStreamDrop();
    const waited = streamReady(12_000);
    emitStreamConnect();
    expect(await waited).toBe(true);
    expect(await streamReady(12_000)).toBe(true); // already live: no wait
    emitStreamDrop();
    const gaveUp = streamReady(12_000);
    jest.advanceTimersByTime(12_000);
    expect(await gaveUp).toBe(false);
    jest.useRealTimers();
  });
  it('keep-alive notifies only on a real change', () => {
    const seen: boolean[] = [];
    const off = onKeepAliveChange((on) => seen.push(on));
    setCallKeepAlive(true);
    setCallKeepAlive(true);
    expect(callKeepAlive()).toBe(true);
    setCallKeepAlive(false);
    off();
    setCallKeepAlive(true);
    setCallKeepAlive(false);
    expect(seen).toEqual([true, false]);
  });
});
