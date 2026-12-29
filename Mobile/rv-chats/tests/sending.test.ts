import { ApiError } from '../src/api/http';
import { MAX_TEXT, refusalReason, sendButton } from '../src/lib/sending';
import { fitInMessage, MAX_FILES, MAX_TOTAL_BYTES, uploadTimeoutMs } from '../src/lib/files';
import { IDLE, callReducer, type CallUiState, type ServerCall } from '../src/calls/callState';

const MB = 1024 * 1024;

describe('why a send failed', () => {
  test.each([
    [413, 'These files are too big to send together'],
    [404, 'The message you replied to was deleted'],
    [403, 'Only team heads can use @all here'],
    [400, 'This file type is not allowed'],
  ])('a refusal (%i) keeps the server sentence, so it is shown and not resent by itself', (status, message) => {
    expect(refusalReason(new ApiError(message, status))).toBe(message);
  });

  test.each([
    ['no network', new ApiError('offline', 0, 'OFFLINE')],
    ['too many requests', new ApiError('slow down', 429)],
    ['a server fault', new ApiError('oops', 502)],
    ['a timeout', new ApiError('timeout', 408)],
    ['the session ending', new ApiError('sign in', 401, 'SIGNED_OUT')],
    ['an unknown error', new Error('boom')],
  ])('%s is worth another go (no reason kept → resent when back online)', (_what, err) => {
    expect(refusalReason(err)).toBeNull();
  });
});

describe('files in one message', () => {
  const f = (mb: number, name = 'p.jpg') => ({ name, size: mb * MB });

  test('five 9 MB photos: four go, the fifth would pass 40 MB together and is left out', () => {
    const out = fitInMessage([], [f(9), f(9), f(9), f(9), f(9)]);
    expect(out.fit).toHaveLength(4);
    expect(out).toMatchObject({ tooBig: true, tooMany: false });
  });

  test('what is already attached counts; a smaller later file may still fit', () => {
    const out = fitInMessage([f(38)], [f(5, 'big.pdf'), f(1, 'small.pdf')]);
    expect(out.fit.map((x) => x.name)).toEqual(['small.pdf']);
    expect(out.tooBig).toBe(true);
  });

  test('exactly 40 MB is allowed; never more than twenty files, as on the web', () => {
    expect(fitInMessage([], [f(40)]).fit).toHaveLength(1);
    expect(MAX_TOTAL_BYTES).toBe(40 * MB);
    expect(MAX_FILES).toBe(20);
    const many = fitInMessage([f(1), f(1)], Array.from({ length: 22 }, () => f(1)));
    expect(many.fit).toHaveLength(MAX_FILES - 2);
    expect(many).toMatchObject({ tooMany: true, tooBig: false });
  });

  test('a file of unknown size is let through (the server still checks)', () => {
    expect(fitInMessage<{ name: string; size?: number }>([], [{ name: 'x' }]).fit).toHaveLength(1);
  });

  test('upload patience grows with size and is bounded', () => {
    expect(uploadTimeoutMs(0)).toBe(60_000);
    expect(uploadTimeoutMs(10 * MB)).toBeGreaterThan(150_000);
    expect(uploadTimeoutMs(40 * MB)).toBe(7 * 60_000);
    expect(uploadTimeoutMs(-5)).toBe(60_000);
  });
});

describe('a call card after a gap in the live feed', () => {
  const call = { id: 'call1', channelId: 'c1', media: 'audio', status: 'ringing', callerId: 'u2', calleeId: 'u1' } as unknown as ServerCall;
  const peer = { id: 'u2', name: 'Priya' };
  const ringing: CallUiState = callReducer(IDLE, { type: 'incoming', call, peer });
  const rejoin: CallUiState = callReducer(IDLE, { type: 'rejoin', call, peer });

  test('the call is over (nothing live, or a different call): the ring and the rejoin card come down', () => {
    expect(callReducer(ringing, { type: 'live', callId: null })).toEqual(IDLE);
    expect(callReducer(rejoin, { type: 'live', callId: null })).toEqual(IDLE);
    expect(callReducer(rejoin, { type: 'live', callId: 'other' })).toEqual(IDLE);
  });

  test('the same call is still live: nothing changes', () => {
    expect(callReducer(ringing, { type: 'live', callId: 'call1' })).toBe(ringing);
    expect(callReducer(rejoin, { type: 'live', callId: 'call1' })).toBe(rejoin);
  });

  test('a call this phone is actually in is never dropped by this check', () => {
    const inCall: CallUiState = { ...ringing, phase: 'connected' };
    expect(callReducer(inCall, { type: 'live', callId: null })).toBe(inCall);
    expect(callReducer(IDLE, { type: 'live', callId: null })).toBe(IDLE);
  });
});

// Bug: the message box sent while the chat was still loading (or had failed to
// load). The "sending" bubble had no list to go in, so a failed send vanished
// along with the already-cleared draft.
describe('the message box waits for the chat to load', () => {
  test('not loaded yet: Send stays off (the words stay in the box), and no voice recording', () => {
    expect(sendButton(false, 'hello', 0, true)).toBe('disabled');
    expect(sendButton(false, '', 1, true)).toBe('disabled');
    expect(sendButton(false, '', 0, true)).toBe('disabled');
  });

  test('loaded: the usual rules', () => {
    expect(sendButton(true, 'hello', 0, true)).toBe('send');
    expect(sendButton(true, '', 1, true)).toBe('send');
    expect(sendButton(true, '', 0, true)).toBe('mic');
    expect(sendButton(true, '', 0, false)).toBe('disabled');
    expect(sendButton(true, '   ', 0, true)).toBe('disabled');
    expect(sendButton(true, 'x'.repeat(MAX_TEXT + 1), 0, true)).toBe('disabled');
  });
});
