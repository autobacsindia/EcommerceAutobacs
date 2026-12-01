import { pushTarget } from '../src/push/routes';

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
