import { pushChannel, pushTarget, shouldDropOld } from '../src/push/routes';

const C = 'a'.repeat(24);
const R = 'b'.repeat(24);

test('a chat notification opens that chat (and its thread)', () => {
  expect(pushTarget({ type: 'chat', channelId: C })).toEqual({ pathname: '/chat/[id]', params: { id: C } });
  expect(pushTarget({ type: 'chat', channelId: C, threadRoot: R })).toEqual({ pathname: '/chat/[id]', params: { id: C, thread: R } });
});

test('anything else goes nowhere', () => {
  expect(pushTarget(null)).toBeNull();
  expect(pushTarget({ type: 'other', channelId: C })).toBeNull();
  expect(pushTarget({ type: 'chat', channelId: '../../admin' })).toBeNull();
  expect(pushTarget({ type: 'chat', channelId: C, threadRoot: 'x' })).toEqual({ pathname: '/chat/[id]', params: { id: C } });
});

test('a notification naming a message opens the chat at that message', () => {
  const M = 'c'.repeat(24);
  expect(pushTarget({ type: 'chat', channelId: C, messageId: M })).toEqual({ pathname: '/chat/[id]', params: { id: C, msg: M } });
  // A thread reply opens its thread; a junk id is dropped, not followed.
  expect(pushTarget({ type: 'chat', channelId: C, threadRoot: R, messageId: M })).toEqual({ pathname: '/chat/[id]', params: { id: C, thread: R } });
  expect(pushTarget({ type: 'chat', channelId: C, messageId: '<script>' })).toEqual({ pathname: '/chat/[id]', params: { id: C } });
});

test('pushChannel names the chat of a chat notification only', () => {
  expect(pushChannel({ type: 'chat', channelId: C })).toBe(C);
  expect(pushChannel({ type: 'call', channelId: C })).toBeNull();
  expect(pushChannel({ type: 'chat', channelId: 'nope' })).toBeNull();
});

test('a changed push token drops the old one; the same or no old token keeps it', () => {
  expect(shouldDropOld('ExponentPushToken[old]', 'ExponentPushToken[new]')).toBe(true);
  expect(shouldDropOld('ExponentPushToken[same]', 'ExponentPushToken[same]')).toBe(false);
  expect(shouldDropOld(null, 'ExponentPushToken[new]')).toBe(false);
});
